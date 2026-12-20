import { MongoClient, type ClientSession, type Db } from 'mongodb';
import type {
  AssetDoc, AssetFolderDoc,
  DiagramRenderDoc,
  AuditDoc, ContentTypeDoc, EntryCommentDoc, EntryPresenceDoc, ContentTypeVersionDoc, DeliveryTokenDoc, DocumentTemplateDoc, EntryDoc, EntryVersionDoc, EnvironmentDoc, ExportDoc,
  GlobalFieldDoc, JobDoc, ReusableBlockDoc, BlockGroupDoc, BlockGroupVersionDoc, ReusableBlockVersionDoc, TaxonomyDoc, LoginFailureDoc, MigrationDoc, NotificationChannelDoc, NotificationDoc, OrgSettingsDoc, PasswordResetTokenDoc, PublishedEntryDoc, PersonalTokenDoc, ScheduledActionDoc, ReleaseDoc, SessionDoc, SsoProviderDoc, SsoStateDoc, SyncEventDoc, TeamBlueprintDoc, TeamSectionDoc, WebhookDeliveryDoc, WebhookDoc, ProjectDoc, ProjectMemberDoc, TeamDoc, TeamMemberDoc, UserDoc,
} from './schema';

let client: MongoClient | null = null;
let db: Db | null = null;

// Called once at startup (index.ts, migrate.ts, seed.ts) and per test file.
export async function connectDb(uri = process.env.MONGODB_URI, dbName = process.env.MONGODB_DB || 'opencms'): Promise<Db> {
  if (!uri) throw new Error('MONGODB_URI is not set');
  client = new MongoClient(uri);
  await client.connect();
  db = client.db(dbName);
  return db;
}

export async function closeDb(): Promise<void> {
  await client?.close();
  client = null;
  db = null;
}

export function getDb(): Db {
  if (!db) throw new Error('Database not connected; call connectDb() first');
  return db;
}

// Org-level collections. Project-scoped ones are reached through forProject().
export function collections(d: Db = getDb()) {
  return {
    users: d.collection<UserDoc>('users'),
    teams: d.collection<TeamDoc>('teams'),
    teamMembers: d.collection<TeamMemberDoc>('team_members'),
    projects: d.collection<ProjectDoc>('projects'),
    projectMembers: d.collection<ProjectMemberDoc>('project_members'),
    auditLog: d.collection<AuditDoc>('audit_log'),
    contentTypes: d.collection<ContentTypeDoc>('content_types'),
    globalFields: d.collection<GlobalFieldDoc>('global_fields'),
    reusableBlocks: d.collection<ReusableBlockDoc>('reusable_blocks'),
    reusableBlockVersions: d.collection<ReusableBlockVersionDoc>('reusable_block_versions'),
    blockGroups: d.collection<BlockGroupDoc>('block_groups'),
    blockGroupVersions: d.collection<BlockGroupVersionDoc>('block_group_versions'),
    taxonomies: d.collection<TaxonomyDoc>('taxonomies'),
    contentTypeVersions: d.collection<ContentTypeVersionDoc>('content_type_versions'),
    entries: d.collection<EntryDoc>('entries'),
    entryVersions: d.collection<EntryVersionDoc>('entry_versions'),
    documentTemplates: d.collection<DocumentTemplateDoc>('document_templates'),
    exports: d.collection<ExportDoc>('exports'),
    jobs: d.collection<JobDoc>('jobs'),
    environments: d.collection<EnvironmentDoc>('environments'),
    publishedEntries: d.collection<PublishedEntryDoc>('published_entries'),
    syncEvents: d.collection<SyncEventDoc>('sync_events'),
    scheduledActions: d.collection<ScheduledActionDoc>('scheduled_actions'),
    releases: d.collection<ReleaseDoc>('releases'),
    deliveryTokens: d.collection<DeliveryTokenDoc>('delivery_tokens'),
    webhooks: d.collection<WebhookDoc>('webhooks'),
    webhookDeliveries: d.collection<WebhookDeliveryDoc>('webhook_deliveries'),
    assets: d.collection<AssetDoc>('assets'),
    assetFolders: d.collection<AssetFolderDoc>('asset_folders'),
    entryComments: d.collection<EntryCommentDoc>('entry_comments'),
    entryPresence: d.collection<EntryPresenceDoc>('entry_presence'),
    diagramRenders: d.collection<DiagramRenderDoc>('diagram_renders'),
    teamBlueprints: d.collection<TeamBlueprintDoc>('team_blueprints'),
    teamSections: d.collection<TeamSectionDoc>('team_sections'),
    personalTokens: d.collection<PersonalTokenDoc>('personal_tokens'),
    loginFailures: d.collection<LoginFailureDoc>('login_failures'),
    sessions: d.collection<SessionDoc>('sessions'),
    ssoProviders: d.collection<SsoProviderDoc>('sso_providers'),
    ssoStates: d.collection<SsoStateDoc>('sso_states'),
    orgSettings: d.collection<OrgSettingsDoc>('org_settings'),
    notifications: d.collection<NotificationDoc>('notifications'),
    notificationChannels: d.collection<NotificationChannelDoc>('notification_channels'),
    passwordResetTokens: d.collection<PasswordResetTokenDoc>('password_reset_tokens'),
    migrations: d.collection<MigrationDoc>('migrations'),
  };
}

// Runs fn in a transaction, retrying on transient errors and write conflicts.
// Needs a replica set (compose runs a single-node one; tests use MongoMemoryReplSet).
export async function withTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
  if (!client) throw new Error('Database not connected; call connectDb() first');
  return client.withSession(session => session.withTransaction(fn));
}