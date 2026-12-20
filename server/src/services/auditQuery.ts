// Filtering, cursor pagination, and CSV/JSON export for both project and organization audit logs.
import { ObjectId, type Filter } from 'mongodb';
import { z } from 'zod';
import {
  AUDIT_EXPORT_FORMATS,
  AUDIT_EXPORT_MAX,
  AUDIT_PAGE_DEFAULT,
  AUDIT_PAGE_LIMIT_MAX,
  auditToCsv,
  safeFilename,
  type AuditExportFormat,
  type AuditExportRow,
} from '@opencms/shared';
import { collections } from '../db/mongo';
import type { AuditDoc } from '../db/schema';
import { objectIdString } from '../http/validate';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(AUDIT_PAGE_LIMIT_MAX).default(AUDIT_PAGE_DEFAULT),
  before: z.coerce.date().optional(),
  action: z.string().trim().min(1).max(100).optional(),
  actorId: objectIdString.optional(),
  targetType: z.string().trim().min(1).max(60).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

export type AuditQueryInput = z.infer<typeof auditQuerySchema>;

export const auditExportQuerySchema = auditQuerySchema.extend({
  format: z.enum(AUDIT_EXPORT_FORMATS).default('csv'),
});

export interface AuditItemDto {
  id: string;
  action: string;
  actor: { id: string; name: string; email: string } | null;
  target?: { type: string; id: string };
  details: Record<string, unknown>;
  createdAt: Date;
  scope?: 'org' | 'team' | 'project';
  project?: { id: string; name: string } | null;
  team?: { id: string; name: string } | null;
}

// Builds a Mongo filter from user-supplied audit filters. All regexes are escaped literals.
export async function buildAuditFilter(
  baseFilter: Filter<AuditDoc>,
  query: Omit<AuditQueryInput, 'limit'>,
  opts: { includeBefore?: boolean } = { includeBefore: true },
): Promise<Filter<AuditDoc>> {
  const and: Filter<AuditDoc>[] = [baseFilter];

  if (query.action) {
    const cleaned = query.action.endsWith('.*') ? query.action.slice(0, -2) : query.action;
    if (query.action.includes('.') && !query.action.endsWith('.*')) {
      and.push({ action: query.action });
    } else {
      and.push({ action: { $regex: `^${escapeRegex(cleaned)}(\\.|$)` } });
    }
  }

  if (query.actorId) {
    and.push({ actorId: query.actorId });
  }

  if (query.targetType) {
    and.push({ 'target.type': query.targetType });
  }

  const createdAt: Record<string, Date> = {};
  if (query.from) createdAt.$gte = query.from;
  if (query.to) createdAt.$lte = query.to;
  if (opts.includeBefore && query.before) createdAt.$lt = query.before;
  if (Object.keys(createdAt).length) {
    and.push({ createdAt });
  }

  if (query.q) {
    const rx = { $regex: escapeRegex(query.q), $options: 'i' };
    const matchingActors = await collections().users
      .find({ $or: [{ name: rx }, { email: rx }] }, { projection: { _id: 1 } })
      .limit(200)
      .toArray();
    const or: Filter<AuditDoc>[] = [
      { action: rx },
      { 'target.type': rx },
      { 'target.id': rx },
      { 'details.title': rx },
      { 'details.name': rx },
      { 'details.filename': rx },
      { 'details.description': rx },
    ];
    if (matchingActors.length) {
      or.push({ actorId: { $in: matchingActors.map(u => u._id) } });
    }
    and.push({ $or: or });
  }

  return and.length === 1 ? and[0]! : { $and: and };
}

async function hydrateAuditDocs(docs: AuditDoc[], includeContext: boolean): Promise<AuditItemDto[]> {
  if (docs.length === 0) return [];
  const actorIds = [...new Set(docs.map(d => d.actorId.toHexString()))].map(id => new ObjectId(id));
  const actors = await collections().users.find({ _id: { $in: actorIds } }, { projection: { name: 1, email: 1 } }).toArray();
  const actorById = new Map(actors.map(u => [u._id.toHexString(), u]));

  let projectById = new Map<string, { id: string; name: string }>();
  let teamById = new Map<string, { id: string; name: string }>();
  if (includeContext) {
    const projectIds = [...new Set(docs.map(d => d.projectId?.toHexString()).filter((v): v is string => !!v))].map(id => new ObjectId(id));
    const teamIds = [...new Set(docs.map(d => d.teamId?.toHexString()).filter((v): v is string => !!v))].map(id => new ObjectId(id));
    const [projects, teams] = await Promise.all([
      projectIds.length ? collections().projects.find({ _id: { $in: projectIds } }, { projection: { name: 1, teamId: 1 } }).toArray() : [],
      teamIds.length ? collections().teams.find({ _id: { $in: teamIds } }, { projection: { name: 1 } }).toArray() : [],
    ]);
    projectById = new Map(projects.map(p => [p._id.toHexString(), { id: p._id.toHexString(), name: p.name }]));
    teamById = new Map(teams.map(t => [t._id.toHexString(), { id: t._id.toHexString(), name: t.name }]));
  }

  return docs.map(d => {
    const actor = actorById.get(d.actorId.toHexString());
    const base: AuditItemDto = {
      id: d._id.toHexString(),
      action: d.action,
      actor: actor ? { id: actor._id.toHexString(), name: actor.name, email: actor.email } : null,
      ...(d.target && { target: { type: d.target.type, id: typeof d.target.id === 'string' ? d.target.id : d.target.id.toHexString() } }),
      details: d.details ?? {},
      createdAt: d.createdAt,
    };
    if (includeContext) {
      base.scope = d.projectId ? 'project' : d.teamId ? 'team' : 'org';
      base.project = d.projectId ? (projectById.get(d.projectId.toHexString()) ?? { id: d.projectId.toHexString(), name: '(Deleted project)' }) : null;
      base.team = d.teamId ? (teamById.get(d.teamId.toHexString()) ?? { id: d.teamId.toHexString(), name: '(Deleted team)' }) : null;
    }
    return base;
  });
}

export async function queryAuditLog(
  baseFilter: Filter<AuditDoc>,
  query: AuditQueryInput,
  opts: { includeContext?: boolean } = {},
): Promise<{ items: AuditItemDto[]; hasMore: boolean; nextBefore: string | null }> {
  const filter = await buildAuditFilter(baseFilter, query, { includeBefore: true });
  const docs = await collections().auditLog
    .find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(query.limit + 1)
    .toArray();
  const hasMore = docs.length > query.limit;
  const page = hasMore ? docs.slice(0, query.limit) : docs;
  const items = await hydrateAuditDocs(page, !!opts.includeContext);
  const nextBefore = hasMore && page.length ? page[page.length - 1]!.createdAt.toISOString() : null;
  return { items, hasMore, nextBefore };
}

export async function exportAuditLog(
  baseFilter: Filter<AuditDoc>,
  query: Omit<AuditQueryInput, 'limit' | 'before'>,
  format: AuditExportFormat,
  filenameBase: string,
  opts: { includeContext?: boolean } = {},
): Promise<{ filename: string; contentType: string; count: number; body: string }> {
  const filter = await buildAuditFilter(baseFilter, query, { includeBefore: false });
  const docs = await collections().auditLog
    .find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(AUDIT_EXPORT_MAX)
    .toArray();
  const items = await hydrateAuditDocs(docs, !!opts.includeContext);

  if (format === 'json') {
    return {
      filename: safeFilename(filenameBase, 'json', 'audit-log'),
      contentType: 'application/json;charset=utf-8',
      count: items.length,
      body: JSON.stringify({ exportedAt: new Date().toISOString(), count: items.length, items }, null, 2),
    };
  }

  const rows: AuditExportRow[] = items.map(i => ({
    createdAt: i.createdAt.toISOString(),
    scope: i.scope,
    teamName: i.team?.name ?? '',
    projectName: i.project?.name ?? '',
    action: i.action,
    actorName: i.actor?.name ?? '',
    actorEmail: i.actor?.email ?? '',
    targetType: i.target?.type ?? '',
    targetId: i.target?.id ?? '',
    details: i.details,
  }));

  return {
    filename: safeFilename(filenameBase, 'csv', 'audit-log'),
    contentType: 'text/csv;charset=utf-8',
    count: items.length,
    body: auditToCsv(rows, { includeScope: !!opts.includeContext }),
  };
}
