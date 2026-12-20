import { ObjectId, type Db } from 'mongodb';
import { BUILT_IN_SECTIONS, DEFAULT_ENVIRONMENTS, DEFAULT_LOCALE, collectReferences, resolveSchema, type FieldDef } from '@opencms/shared';
import { collections } from './mongo';
import { forProject } from './projectScope';
import { rebuildProjectSearch } from '../services/search';

// Mongo has no schema migrations, but indexes (and later collection validators)
// still need to be versioned. Append new migrations; never edit an applied one.
// The container runs these on startup (dist/migrate.js) before the API starts.
interface Migration {
  id: string;
  up(db: Db): Promise<void>;
}

const MIGRATIONS: Migration[] = [
  {
    id: '001-org-team-project-indexes',
    async up(db) {
      const c = collections(db);
      await c.users.createIndex({ email: 1 }, { unique: true });
      await c.teams.createIndex({ slug: 1 }, { unique: true });
      await c.teamMembers.createIndex({ teamId: 1, userId: 1 }, { unique: true });
      await c.teamMembers.createIndex({ userId: 1 });
      await c.projects.createIndex({ teamId: 1, slug: 1 }, { unique: true });
      // Project-scoped collections lead every index with projectId.
      await c.projectMembers.createIndex({ projectId: 1, userId: 1 }, { unique: true });
      await c.projectMembers.createIndex({ projectId: 1, role: 1 });
      await c.projectMembers.createIndex({ userId: 1 });
      await c.auditLog.createIndex({ projectId: 1, createdAt: -1 });
      await c.auditLog.createIndex({ teamId: 1, createdAt: -1 });
    },
  },
  {
    id: '002-content-type-indexes',
    async up(db) {
      const c = collections(db);
      await c.contentTypes.createIndex({ projectId: 1, uid: 1 }, { unique: true });
      await c.globalFields.createIndex({ projectId: 1, uid: 1 }, { unique: true });
      await c.contentTypeVersions.createIndex({ projectId: 1, contentTypeUid: 1, version: -1 }, { unique: true });
    },
  },
  {
    id: '003-entry-indexes',
    async up(db) {
      const c = collections(db);
      await c.entries.createIndex({ projectId: 1, contentTypeUid: 1, updatedAt: -1 });
      await c.entries.createIndex({ projectId: 1, updatedAt: -1 });
      await c.entries.createIndex({ projectId: 1, workflowStage: 1, updatedAt: -1 });
      await c.entryVersions.createIndex({ projectId: 1, entryId: 1, version: -1 }, { unique: true });
    },
  },
  {
    id: '004-documents',
    async up(db) {
      const c = collections(db);
      await c.documentTemplates.createIndex({ projectId: 1, contentTypeUid: 1, name: 1 }, { unique: true });
      await c.exports.createIndex({ projectId: 1, entryId: 1, createdAt: -1 });
      await c.jobs.createIndex({ status: 1, runAt: 1 });
    },
  },
  {
    id: '005-delivery',
    async up(db) {
      const c = collections(db);
      await c.environments.createIndex({ projectId: 1, uid: 1 }, { unique: true });
      await c.publishedEntries.createIndex({ projectId: 1, environment: 1, entryId: 1 }, { unique: true });
      await c.publishedEntries.createIndex({ projectId: 1, environment: 1, contentTypeUid: 1, publishedAt: -1 });
      await c.publishedEntries.createIndex({ projectId: 1, entryId: 1 });
      // Tokens are looked up by hash alone: the token is what identifies the project.
      await c.deliveryTokens.createIndex({ hash: 1 }, { unique: true });
      await c.deliveryTokens.createIndex({ projectId: 1, environment: 1 });
      await c.webhooks.createIndex({ projectId: 1 });
      await c.webhookDeliveries.createIndex({ projectId: 1, webhookId: 1, createdAt: -1 });
      // Projects created before environments existed get the defaults.
      const now = new Date();
      for (const p of await c.projects.find({}, { projection: { _id: 1 } }).toArray()) {
        for (const env of DEFAULT_ENVIRONMENTS) {
          await c.environments.updateOne(
            { projectId: p._id, uid: env.uid },
            { $setOnInsert: { _id: new ObjectId(), projectId: p._id, uid: env.uid, name: env.name, createdAt: now } },
            { upsert: true },
          );
        }
      }
    },
  },
  {
    id: '006-assets',
    async up(db) {
      const c = collections(db);
      await c.assets.createIndex({ projectId: 1, createdAt: -1 });
      await c.assets.createIndex({ projectId: 1, kind: 1, createdAt: -1 });
      await c.entries.createIndex({ projectId: 1, assetIds: 1 });
      await c.publishedEntries.createIndex({ projectId: 1, assetIds: 1 });
    },
  },
  {
    id: '007-locales',
    async up(db) {
      // Every project starts with English as its (only, default) locale.
      await collections(db).projects.updateMany(
        { defaultLocale: { $exists: false } },
        { $set: { locales: [DEFAULT_LOCALE], defaultLocale: DEFAULT_LOCALE.code } },
      );
    },
  },
  {
    id: '008-team-library',
    async up(db) {
      await collections(db).teamBlueprints.createIndex({ teamId: 1, kind: 1, uid: 1 }, { unique: true });
    },
  },
  {
    id: '009-personal-tokens',
    async up(db) {
      const c = collections(db);
      await c.personalTokens.createIndex({ hash: 1 }, { unique: true });
      await c.personalTokens.createIndex({ userId: 1, createdAt: -1 });
    },
  },
  {
    id: '010-diagram-renders',
    async up(db) {
      await collections(db).diagramRenders.createIndex({ projectId: 1, hash: 1 }, { unique: true });
    },
  },
  {
    id: '011-team-sections',
    async up(db) {
      const c = collections(db);
      await c.teamSections.createIndex({ teamId: 1, uid: 1 }, { unique: true });
      // Existing teams get the sections new teams start with (services/sections.ts).
      const now = new Date();
      for (const team of await c.teams.find({}, { projection: { createdBy: 1 } }).toArray()) {
        for (const [i, s] of BUILT_IN_SECTIONS.entries()) {
          await c.teamSections.updateOne(
            { teamId: team._id, uid: s.uid },
            { $setOnInsert: { _id: new ObjectId(), ...s, version: 1, createdBy: team.createdBy, updatedBy: team.createdBy, createdAt: new Date(now.getTime() + i), updatedAt: now } },
            { upsert: true },
          );
        }
      }
    },
  },
  {
    id: '012-login-failures',
    async up(db) {
      const { loginFailures } = collections(db);
      // Gone after the throttle's 15-minute window (services/loginThrottle.ts).
      await loginFailures.createIndex({ at: 1 }, { expireAfterSeconds: 15 * 60 });
      await loginFailures.createIndex({ email: 1, at: -1 });
      await loginFailures.createIndex({ ip: 1, at: -1 });
    },
  },
  {
    id: '013-sessions',
    async up(db) {
      const { sessions } = collections(db);
      // Gone once they expire (services/sessions.ts); listed per person, newest first.
      await sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      await sessions.createIndex({ userId: 1, createdAt: -1 });
    },
  },
  {
    id: '014-entry-trash',
    async up(db) {
      const { entries } = collections(db);
      // The Trash (services/trash.ts), newest first; only trashed entries are in it.
      await entries.createIndex({ projectId: 1, deletedAt: -1 }, { partialFilterExpression: { deletedAt: { $exists: true } } });
    },
  },
  {
    id: '015-scheduled-actions',
    async up(db) {
      const { scheduledActions } = collections(db);
      // The Scheduled list: upcoming soonest first, recent newest first; an entry's own.
      await scheduledActions.createIndex({ projectId: 1, status: 1, at: 1 });
      await scheduledActions.createIndex({ projectId: 1, finishedAt: -1 });
      await scheduledActions.createIndex({ projectId: 1, entryId: 1, status: 1 });
    },
  },
  {
    id: '016-unique-fields',
    async up(db) {
      const { entries } = collections(db);
      // Unique fields (shared/uniqueFields.ts): no two live entries of a content type reserve the
      // same key. Only entries with keys are indexed: an empty list would clash with every other.
      await entries.createIndex(
        { projectId: 1, contentTypeUid: 1, uniqueKeys: 1 },
        { unique: true, partialFilterExpression: { uniqueKeys: { $exists: true } }, name: 'unique_fields' },
      );
    },
  },
  {
    id: '017-data-retention',
    async up(db) {
      const c = collections(db);
      // What the daily clean-up looks for (services/retention.ts): old finished records.
      await c.jobs.createIndex({ status: 1, updatedAt: 1 });
      await c.webhookDeliveries.createIndex({ createdAt: 1 });
      await c.scheduledActions.createIndex({ finishedAt: 1 }, { partialFilterExpression: { finishedAt: { $exists: true } } });
      await c.exports.createIndex({ createdAt: 1 }, { partialFilterExpression: { objectKey: { $exists: true } } });
      await c.auditLog.createIndex({ createdAt: 1 });
      await c.entryVersions.createIndex({ updatedAt: 1 });
      // The first clean-up, now; each run queues the next (MAINTENANCE_JOB).
      const now = new Date();
      if (!(await c.jobs.countDocuments({ type: 'maintenance', status: 'queued' }))) {
        await c.jobs.insertOne({ _id: new ObjectId(), type: 'maintenance', payload: {}, status: 'queued', attempts: 0, maxAttempts: 3, runAt: now, createdAt: now, updatedAt: now });
      }
    },
  },
  {
    id: '018-notifications',
    async up(db) {
      const c = collections(db);
      // The bell's list (newest first) and unread count (services/notifications.ts), and
      // the daily clean-up of old ones.
      await c.notifications.createIndex({ userId: 1, createdAt: -1 });
      await c.notifications.createIndex({ userId: 1, readAt: 1 });
      await c.notifications.createIndex({ createdAt: 1 });
    },
  },
  {
    id: '019-entry-search',
    async up(db) {
      // Full-text search (services/search.ts): the texts of existing entries' text fields,
      // which saves store from now on.
      for (const { _id } of await collections(db).projects.find({}, { projection: { _id: 1 } }).toArray()) {
        await rebuildProjectSearch(forProject(_id));
      }
    },
  },
  {
    id: '020-asset-folders',
    async up(db) {
      const c = collections(db);
      // Folder names are unique per project whatever their case (routes/assetFolders.ts),
      // and the Assets tab lists one folder's files, newest first.
      await c.assetFolders.createIndex({ projectId: 1, nameKey: 1 }, { unique: true });
      await c.assets.createIndex({ projectId: 1, folderId: 1, createdAt: -1 });
    },
  },
  {
    id: '021-entry-comments',
    async up(db) {
      const c = collections(db);
      // An entry's comments in order (services/comments.ts), and deleting them with it.
      await c.entryComments.createIndex({ projectId: 1, entryId: 1, createdAt: 1 });
    },
  },
  {
    id: '022-entry-presence',
    async up(db) {
      const c = collections(db);
      // One record per open editor tab (services/presence.ts), gone once it's no longer heard from.
      await c.entryPresence.createIndex({ projectId: 1, entryId: 1, userId: 1, tab: 1 }, { unique: true });
      await c.entryPresence.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    },
  },
  {
    id: '023-reusable-blocks',
    async up(db) {
      const c = collections(db);
      // A project's reusable blocks by uid, and each one's versions (routes/reusableBlocks.ts).
      await c.reusableBlocks.createIndex({ projectId: 1, uid: 1 }, { unique: true });
      await c.reusableBlockVersions.createIndex({ projectId: 1, blockUid: 1, version: 1 }, { unique: true });
    },
  },
  {
    id: '024-releases',
    async up(db) {
      const c = collections(db);
      // A project's releases, newest first (services/releases.ts), and the ones holding an entry.
      await c.releases.createIndex({ projectId: 1, createdAt: -1 });
      await c.releases.createIndex({ projectId: 1, 'items.entryId': 1 });
    },
  },
  {
    id: '025-block-groups',
    async up(db) {
      const c = collections(db);
      // A project's block groups by uid, and each one's versions (routes/blockGroups.ts).
      await c.blockGroups.createIndex({ projectId: 1, uid: 1 }, { unique: true });
      await c.blockGroupVersions.createIndex({ projectId: 1, groupUid: 1, version: 1 }, { unique: true });
    },
  },
  {
    id: '026-entry-references',
    async up(db) {
      const c = collections(db);
      // Incoming references ("Where used", services/entryReferences.ts): indexed lookup of entries referencing a given entry.
      await c.entries.createIndex({ projectId: 1, referencedIds: 1 });
      for (const { _id } of await c.projects.find({}, { projection: { _id: 1 } }).toArray()) {
        const repos = forProject(_id);
        const [cts, gfs] = await Promise.all([repos.contentTypes.find({}).toArray(), repos.globalFields.find({}).toArray()]);
        const globals = Object.fromEntries(gfs.map(g => [g.uid, { title: g.title, schema: g.schema }]));
        const schemas = new Map<string, FieldDef[]>(cts.map(ct => [ct.uid, resolveSchema(ct.schema, globals)]));
        for (const entry of await repos.entries.find({}).toArray()) {
          const schema = schemas.get(entry.contentTypeUid);
          if (!schema) continue;
          const ids = new Set<string>();
          for (const r of collectReferences(schema, entry.fields)) ids.add(r.id);
          for (const t of Object.values(entry.translations ?? {})) {
            for (const r of collectReferences(schema, t)) ids.add(r.id);
          }
          await repos.entries.updateOne({ _id: entry._id }, { $set: { referencedIds: [...ids].map(id => new ObjectId(id)) } });
        }
      }
    },
  },
  {
    id: '027-taxonomies',
    async up(db) {
      const c = collections(db);
      // A project's taxonomies by uid (routes/taxonomies.ts).
      await c.taxonomies.createIndex({ projectId: 1, uid: 1 }, { unique: true });
    },
  },
  {
    id: '028-governance-indexes',
    async up(db) {
      const c = collections(db);
      // Filtered project & org audit log queries (services/auditQuery.ts).
      await c.auditLog.createIndex({ projectId: 1, action: 1, createdAt: -1 });
      await c.auditLog.createIndex({ projectId: 1, actorId: 1, createdAt: -1 });
      await c.auditLog.createIndex({ projectId: 1, 'target.type': 1, createdAt: -1 });
      await c.auditLog.createIndex({ createdAt: -1, _id: -1 });
      await c.auditLog.createIndex({ action: 1, createdAt: -1 });
      // Entries list sorting by createdAt and title (routes/entries.ts).
      await c.entries.createIndex({ projectId: 1, createdAt: -1 });
      await c.entries.createIndex({ projectId: 1, title: 1 });
    },
  },
  {
    id: '029-enterprise-identity',
    async up(db) {
      const c = collections(db);
      // Enterprise SSO / OIDC providers and short-lived PKCE/state records (services/sso.ts).
      await c.ssoProviders.createIndex({ slug: 1 }, { unique: true });
      await c.ssoStates.createIndex({ state: 1 }, { unique: true });
      await c.ssoStates.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    },
  },
  {
    id: '030-dam-upgrades',
    async up(db) {
      const c = collections(db);
      // Asset Trash and tag filtering indexes (services/assetTrash.ts, routes/assets.ts).
      await c.assets.createIndex({ projectId: 1, deletedAt: 1 });
      await c.assets.createIndex({ projectId: 1, tags: 1 });
      // Nested asset folders: backfill parentId: null on existing root folders and switch
      // uniqueness from (projectId, nameKey) to (projectId, parentId, nameKey).
      await c.assetFolders.updateMany({ parentId: { $exists: false } }, { $set: { parentId: null } });
      await c.assetFolders.dropIndex('projectId_1_nameKey_1').catch(() => undefined);
      await c.assetFolders.createIndex({ projectId: 1, parentId: 1, nameKey: 1 }, { unique: true });
    },
  },
  {
    id: '031-outbound-notifications',
    async up(db) {
      const c = collections(db);
      // Self-service password reset tokens (routes/auth.ts): lookup by hash, expire automatically.
      await c.passwordResetTokens.createIndex({ hash: 1 }, { unique: true });
      await c.passwordResetTokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      // Project-scoped Slack / Teams notification channels (routes/notificationChannels.ts).
      await c.notificationChannels.createIndex({ projectId: 1, createdAt: -1 });
    },
  },
  {
    id: '032-delivery-dx',
    async up(db) {
      const c = collections(db);
      // Sync / Delta API (services/sync.ts): incremental change log & paginated initial sync.
      await c.syncEvents.createIndex({ projectId: 1, environment: 1, at: 1, _id: 1 });
      await c.publishedEntries.createIndex({ projectId: 1, environment: 1, publishedAt: 1, _id: 1 });
    },
  },
];

// Not safe to run from two processes at once; the stack runs a single app container.
export async function runMigrations(db: Db, log: (msg: string) => void = console.log): Promise<string[]> {
  const { migrations } = collections(db);
  const applied = new Set((await migrations.find().toArray()).map(m => m._id));
  const ran: string[] = [];

  for (const m of MIGRATIONS) {
    if (applied.has(m.id)) continue;
    log(`[migrate] applying ${m.id}`);
    await m.up(db);
    await migrations.insertOne({ _id: m.id, appliedAt: new Date() });
    ran.push(m.id);
  }

  if (ran.length === 0) log('[migrate] up to date');
  return ran;
}