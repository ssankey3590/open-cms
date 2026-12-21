// Sync / Delta API (GET /v1/delivery/sync): paginated initial sync of published entries
// plus incremental delta sync returning upserted entries and deleted_entry tombstones.
// Tokens are opaque base64url JSON cursors signed with HMAC-SHA256 (keyed by JWT_SECRET)
// and scoped to one project + environment.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ObjectId, type ClientSession } from 'mongodb';
import {
  SYNC_PAGE_LIMIT,
  UID_PATTERN,
  localizedValues,
  resolveSchema,
  type FieldDef,
  type SyncItem,
  type SyncResponse,
} from '@opencms/shared';
import { collections } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { PublishedEntryDoc, SyncEventDoc } from '../db/schema';
import { badRequest, notFound } from '../http/errors';
import { expandAssets } from './assets';
import { jwtSecret } from './authTokens';
import { chainFor } from './locales';
import { deliveryEntry } from './publishing';
import { loadGlobalFieldMap } from './schemas';

const ZERO_OID = '000000000000000000000000';

interface PageCursor {
  k: 'page';
  p: string;          // projectId hex
  e: string;          // environment
  ct?: string;        // optional contentTypeUid filter
  at: string;         // last publishedAt ISO
  id: string;         // last published_entries _id hex
  snapAt: string;     // sync_events watermark captured when initial sync started
  snapId: string;
}

interface DeltaCursor {
  k: 'delta';
  p: string;
  e: string;
  ct?: string;
  at: string;         // last sync_events.at ISO
  id: string;         // last sync_events._id hex
}

type SyncCursor = PageCursor | DeltaCursor;

function signPayload(encoded: string): string {
  return createHmac('sha256', jwtSecret()).update(`sync:${encoded}`).digest('base64url');
}

export function encodeSyncToken(cursor: SyncCursor): string {
  const encoded = Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
  return `${encoded}.${signPayload(encoded)}`;
}

function invalidToken(): never {
  throw badRequest('Invalid or mismatched sync token', { code: 'invalid_sync_token' });
}

export function decodeSyncToken(raw: string, projectId: ObjectId, environment: string): SyncCursor {
  const dot = raw.indexOf('.');
  if (dot <= 0 || dot !== raw.lastIndexOf('.')) invalidToken();
  const encoded = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = signPayload(encoded);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) invalidToken();

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    invalidToken();
  }
  if (!parsed || typeof parsed !== 'object') invalidToken();
  const c = parsed as Partial<SyncCursor>;
  if ((c.k !== 'page' && c.k !== 'delta') || c.p !== projectId.toHexString() || c.e !== environment) invalidToken();
  if (typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at))) invalidToken();
  if (typeof c.id !== 'string' || !ObjectId.isValid(c.id)) invalidToken();
  if (c.ct !== undefined && (typeof c.ct !== 'string' || !UID_PATTERN.test(c.ct))) invalidToken();
  if (c.k === 'page') {
    if (typeof c.snapAt !== 'string' || Number.isNaN(Date.parse(c.snapAt))) invalidToken();
    if (typeof c.snapId !== 'string' || !ObjectId.isValid(c.snapId)) invalidToken();
  }
  return c as SyncCursor;
}

export async function recordSyncEvent(
  repos: ProjectRepos,
  event: Omit<SyncEventDoc, '_id' | 'projectId'>,
  session?: ClientSession,
): Promise<void> {
  await repos.syncEvents.insertOne({ _id: new ObjectId(), ...event }, { session });
}

async function latestWatermark(repos: ProjectRepos, environment: string, ct?: string): Promise<{ at: string; id: string }> {
  const latest = await repos.syncEvents
    .find({ environment, kind: 'entry', ...(ct && { contentTypeUid: ct }) })
    .sort({ at: -1, _id: -1 })
    .limit(1)
    .toArray();
  if (latest[0]) {
    return { at: latest[0].at.toISOString(), id: latest[0]._id.toHexString() };
  }
  return { at: new Date().toISOString(), id: ZERO_OID };
}

async function resolveSchemasByUid(repos: ProjectRepos, uids: string[]): Promise<Map<string, FieldDef[]>> {
  if (uids.length === 0) return new Map();
  const unique = [...new Set(uids)];
  const [cts, globals] = await Promise.all([
    repos.contentTypes.find({ uid: { $in: unique } }).toArray(),
    loadGlobalFieldMap(repos),
  ]);
  return new Map(cts.map(ct => [ct.uid, resolveSchema(ct.schema, globals)]));
}

async function deliverItems(
  repos: ProjectRepos,
  docs: PublishedEntryDoc[],
  chain: string[],
): Promise<Map<string, SyncItem>> {
  const schemas = await resolveSchemasByUid(repos, docs.map(d => d.contentTypeUid));
  const out = docs.map(p => {
    const schema = schemas.get(p.contentTypeUid) ?? [];
    const base = deliveryEntry(p);
    const fields = chain.length > 1
      ? localizedValues(schema, p.fields, p.translations, chain)
      : structuredClone(p.fields);
    return {
      type: 'entry' as const,
      id: base.id,
      contentType: base.contentType,
      title: base.title,
      version: base.version,
      publishedAt: new Date(base.publishedAt).toISOString(),
      locale: chain[0]!,
      fields,
    };
  });
  for (const uid of new Set(out.map(e => e.contentType))) {
    const schema = schemas.get(uid) ?? [];
    await expandAssets(repos, schema, out.filter(e => e.contentType === uid).map(e => e.fields));
  }
  return new Map(out.map(e => [e.id, e]));
}

export interface SyncParams {
  initial?: boolean;
  syncToken?: string;
  nextPageToken?: string;
  contentType?: string;
  limit?: number;
  locale?: string;
}

export async function runSync(
  projectId: ObjectId,
  environment: string,
  params: SyncParams,
): Promise<SyncResponse> {
  const project = await collections().projects.findOne({ _id: projectId });
  if (!project) throw notFound('Project not found');
  const chain = chainFor(project, params.locale ? params.locale.toLowerCase() : undefined);
  const repos = forProject(projectId);
  const limit = Math.min(Math.max(1, params.limit ?? SYNC_PAGE_LIMIT), SYNC_PAGE_LIMIT);

  if (params.contentType && !UID_PATTERN.test(params.contentType)) {
    throw badRequest(`Invalid contentType "${params.contentType}"`, { code: 'invalid_query' });
  }

  // 1. Incremental delta sync (?syncToken=...)
  if (params.syncToken) {
    const cursor = decodeSyncToken(params.syncToken, projectId, environment);
    if (cursor.k !== 'delta') invalidToken();
    const afterAt = new Date(cursor.at);
    const afterId = new ObjectId(cursor.id);
    const ct = cursor.ct;

    const events = await repos.syncEvents
      .find({
        environment,
        kind: 'entry',
        ...(ct && { contentTypeUid: ct }),
        $or: [
          { at: { $gt: afterAt } },
          { at: afterAt, _id: { $gt: afterId } },
        ],
      })
      .sort({ at: 1, _id: 1 })
      .limit(limit + 1)
      .toArray();

    const hasMore = events.length > limit;
    const page = hasMore ? events.slice(0, limit) : events;
    const last = page.at(-1);
    const nextCursor: DeltaCursor = last
      ? { k: 'delta', p: projectId.toHexString(), e: environment, ...(ct && { ct }), at: last.at.toISOString(), id: last._id.toHexString() }
      : cursor;

    // Keep the latest event per entryId within this page, preserving order of last occurrence.
    const latestByEntry = new Map<string, SyncEventDoc>();
    for (const ev of page) {
      const key = ev.itemId.toHexString();
      latestByEntry.delete(key);
      latestByEntry.set(key, ev);
    }

    const upsertIds = [...latestByEntry.values()].filter(e => e.action === 'upsert').map(e => e.itemId);
    const publishedDocs = upsertIds.length
      ? await repos.published.find({ environment, entryId: { $in: upsertIds } }).toArray()
      : [];
    const deliveredById = await deliverItems(repos, publishedDocs, chain);

    const items: SyncItem[] = [];
    for (const ev of latestByEntry.values()) {
      const idHex = ev.itemId.toHexString();
      if (ev.action === 'delete') {
        items.push({
          type: 'deleted_entry',
          id: idHex,
          contentType: ev.contentTypeUid ?? '',
          deletedAt: ev.at.toISOString(),
        });
      } else {
        const entryItem = deliveredById.get(idHex);
        if (entryItem) {
          items.push(entryItem);
        } else {
          items.push({
            type: 'deleted_entry',
            id: idHex,
            contentType: ev.contentTypeUid ?? '',
            deletedAt: ev.at.toISOString(),
          });
        }
      }
    }

    return {
      items,
      hasMore,
      syncToken: encodeSyncToken(nextCursor),
    };
  }

  // 2. Initial sync or continuation page (?initial=true or ?nextPageToken=...)
  let ct = params.contentType;
  let afterFilter: Record<string, unknown> = {};
  let snapAt: string;
  let snapId: string;

  if (params.nextPageToken) {
    const cursor = decodeSyncToken(params.nextPageToken, projectId, environment);
    if (cursor.k !== 'page') invalidToken();
    ct = cursor.ct;
    const afterAt = new Date(cursor.at);
    const afterId = new ObjectId(cursor.id);
    afterFilter = {
      $or: [
        { publishedAt: { $gt: afterAt } },
        { publishedAt: afterAt, _id: { $gt: afterId } },
      ],
    };
    snapAt = cursor.snapAt;
    snapId = cursor.snapId;
  } else if (params.initial) {
    const wm = await latestWatermark(repos, environment, ct);
    snapAt = wm.at;
    snapId = wm.id;
  } else {
    throw badRequest('Pass initial=true, nextPageToken, or syncToken', { code: 'invalid_sync_token' });
  }

  const scope: Record<string, unknown> = { environment, ...(ct && { contentTypeUid: ct }) };
  const query = Object.keys(afterFilter).length ? { $and: [scope, afterFilter] } : scope;
  const docs = await repos.published
    .find(query)
    .sort({ publishedAt: 1, _id: 1 })
    .limit(limit + 1)
    .toArray();

  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;
  const deliveredById = await deliverItems(repos, page, chain);
  const items: SyncItem[] = page.map(d => deliveredById.get(d.entryId.toHexString())!).filter(Boolean);

  const syncToken = encodeSyncToken({
    k: 'delta',
    p: projectId.toHexString(),
    e: environment,
    ...(ct && { ct }),
    at: snapAt,
    id: snapId,
  });

  const last = page.at(-1);
  const nextPageToken = hasMore && last
    ? encodeSyncToken({
      k: 'page',
      p: projectId.toHexString(),
      e: environment,
      ...(ct && { ct }),
      at: last.publishedAt.toISOString(),
      id: last._id.toHexString(),
      snapAt,
      snapId,
    })
    : undefined;

  return {
    items,
    hasMore,
    ...(nextPageToken && { nextPageToken }),
    syncToken,
  };
}
