// Document shapes for the system collections. Request bodies are validated with
// Zod at the route edge, so these types describe what is already in the database.
import type { ObjectId } from 'mongodb';
import type {
  AssetKind, BlockDef, CustomRole, CustomStage, FocalPoint, IdCounters, NotificationChannelType, NotificationSettings, NotificationType, OutboundNotificationEvent, DocxTag, FieldDef, FieldMove, FormLayout, Locale, MemberRole, OrgRole, OutputFormat, PageSettings, RetentionKind, RetentionSettings, RoleOverrides, SearchPart, SsoPreset, TaxonomyTerm, TeamRole, TemplateBlock,
  TemplateTheme, Translations, UserPreferences, WebhookEvent, WorkflowStage,
} from '@opencms/shared';

export interface UserMfa {
  enabled: boolean;
  secretEncrypted?: string;
  recoveryCodeHashes?: string[];
  enabledAt?: Date;
  pendingSecretEncrypted?: string;
  pendingCreatedAt?: Date;
}

export interface UserSsoIdentity {
  providerId: ObjectId;
  subject: string;
  linkedAt: Date;
}

export interface UserDoc {
  _id: ObjectId;
  email: string;          // stored lowercased
  name: string;
  passwordHash: string;
  orgRole: OrgRole;
  isActive: boolean;
  // Set by an org admin giving a temporary password (adding the account or resetting it);
  // until the person picks their own, only /auth/me, changing it and signing out work.
  mustChangePassword?: boolean;
  // Missing ones are DEFAULT_PREFERENCES (notifications kind by kind).
  preferences?: Partial<Omit<UserPreferences, 'notifications'>> & { notifications?: Partial<NotificationSettings> };
  // TOTP multi-factor authentication (services/mfa.ts).
  mfa?: UserMfa;
  // Linked external OIDC identities (services/sso.ts).
  ssoIdentities?: UserSsoIdentity[];
  createdAt: Date;
  updatedAt: Date;
}

// Org-level OIDC / SSO identity provider configuration (services/sso.ts).
export interface SsoProviderDoc {
  _id: ObjectId;
  name: string;
  slug: string;                   // unique URL segment for /api/auth/sso/:slug/*
  preset: SsoPreset;
  issuer: string;
  clientId: string;
  clientSecretEncrypted?: string; // encrypted via secretBox; never returned in API responses
  scopes: string;
  enabled: boolean;
  autoProvision: boolean;
  defaultOrgRole: OrgRole;
  groupClaim?: string;
  groupTeamMap: { group: string; teamId: ObjectId; teamRole: TeamRole }[];
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  userinfoEndpoint?: string;
  createdBy: ObjectId;
  updatedBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// Short-lived OIDC PKCE + state + nonce record (TTL index on expiresAt).
export interface SsoStateDoc {
  _id: ObjectId;
  state: string;
  providerId: ObjectId;
  nonce: string;
  codeVerifier: string;
  returnTo?: string;
  expiresAt: Date;
}

export interface TeamDoc {
  _id: ObjectId;
  name: string;
  slug: string;           // unique across the organization
  description: string;
  // Bumped by every change to the team's owners, so concurrent ones conflict (routes/teams.ts).
  membershipVersion?: number;
  createdBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface TeamMemberDoc {
  _id: ObjectId;
  teamId: ObjectId;
  userId: ObjectId;
  teamRole: TeamRole;
  createdAt: Date;
}

export interface ProjectDoc {
  _id: ObjectId;
  teamId: ObjectId;
  name: string;
  slug: string;           // unique within the team; immutable (delivery URLs will use it)
  description: string;
  roleOverrides: RoleOverrides;
  customRoles?: CustomRole[];   // named roles added by Project Owners (see permissions.ts)
  permissionsVersion: number;   // bumped on every role-permission change
  membershipVersion: number;    // bumped by owner changes so concurrent ones conflict (see members.ts)
  locales?: Locale[];           // see services/locales.ts (projectLocales) for projects without
  defaultLocale?: string;       // fixed once set: entries' `fields` are in this locale
  // Review stages of its own between In review and Approved, in order (shared/workflow.ts);
  // absent: none. workflowVersion is bumped on every change of them (stale → 409), and moving
  // an entry into one writes lastStageMoveAt in its transaction, so the two conflict.
  workflowStages?: CustomStage[];
  workflowVersion?: number;
  lastStageMoveAt?: Date;
  createdBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// Project-scoped: always read and written through forProject() (db/projectScope.ts).
export interface ProjectMemberDoc {
  _id: ObjectId;
  projectId: ObjectId;
  userId: ObjectId;
  role: MemberRole;             // a default role, or `custom:<uid>` (one of project.customRoles)
  addedBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// Project-scoped. `uid` is the API identifier (unique per project, immutable).
export interface ContentTypeDoc {
  _id: ObjectId;
  projectId: ObjectId;
  uid: string;
  title: string;
  description: string;
  titleField: string;      // top-level required text field used as the entry's display name
  urlPattern?: string;     // optional preview/site URL pattern, e.g. /articles/{{slug}}
  singleton?: boolean;     // true: at most one live entry (e.g. Site Settings, Homepage)
  singletonVersion?: number; // bumped in singleton create/restore transactions so concurrent creates conflict
  schema: FieldDef[];      // may reference global fields by uid
  formLayout?: FormLayout; // entry form steps; missing (Phase 1 documents) = single page
  version: number;         // bumped on every save, including global field changes it inherits
  createdBy: ObjectId;
  updatedBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface GlobalFieldDoc {
  _id: ObjectId;
  projectId: ObjectId;
  uid: string;
  title: string;
  description: string;
  schema: FieldDef[];      // can't reference other global fields
  version: number;
  createdBy: ObjectId;
  updatedBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// Project-scoped vocabulary of hierarchical terms (shared/taxonomies.ts).
export interface TaxonomyDoc {
  _id: ObjectId;
  projectId: ObjectId;
  uid: string;
  name: string;
  description: string;
  terms: TaxonomyTerm[];
  version: number;
  createdBy: ObjectId;
  updatedBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// A block type defined once for the project (shared/reusableBlocks.ts). Its fields are
// its latest version's; every version is kept in reusable_block_versions.
export interface ReusableBlockDoc {
  _id: ObjectId;
  projectId: ObjectId;
  uid: string;
  title: string;
  description: string;
  titleField?: string;     // the field that labels each block of it
  fields: FieldDef[];      // no blocks, global fields, translatable or unique fields
  version: number;
  createdBy: ObjectId;
  updatedBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// One per version of a reusable block: what content types using that version hold, and
// the fields that save moved (chains from its fields), whose values move along when a
// content type is updated past it.
export interface ReusableBlockVersionDoc {
  _id: ObjectId;
  projectId: ObjectId;
  blockUid: string;
  version: number;
  title: string;
  titleField?: string;
  fields: FieldDef[];
  moves: FieldMove[];
  createdBy: ObjectId;
  createdAt: Date;
}

// A set of block options saved once for the project (shared/blockGroups.ts), offered by
// the modular blocks fields that use it. `contentType`: the content type that owns it
// (only its fields may use it); absent: any content type of the project. Its blocks are
// its latest version's; every version is kept in block_group_versions.
export interface BlockGroupDoc {
  _id: ObjectId;
  projectId: ObjectId;
  uid: string;
  title: string;
  description: string;
  contentType?: string;
  blocks: BlockDef[];
  version: number;
  createdBy: ObjectId;
  updatedBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// One per version of a block group: the options fields using that version hold, and the
// fields that save moved (chains from its options: [blockUid, field…]), whose values move
// along when a field is updated past it.
export interface BlockGroupVersionDoc {
  _id: ObjectId;
  projectId: ObjectId;
  groupUid: string;
  version: number;
  title: string;
  blocks: BlockDef[];
  moves: FieldMove[];
  createdBy: ObjectId;
  createdAt: Date;
}

// One per content type version, with global fields resolved, so the exact schema
// an entry was saved under can always be recovered.
export interface ContentTypeVersionDoc {
  _id: ObjectId;
  projectId: ObjectId;
  contentTypeUid: string;
  version: number;
  title: string;
  titleField: string;
  schema: FieldDef[];
  resolvedSchema: FieldDef[];
  formLayout?: FormLayout;
  reason: 'created' | 'updated' | 'global_field_updated' | 'sections_updated' | 'reusable_block_updated' | 'block_group_updated';
  createdBy: ObjectId;
  createdAt: Date;
}

// Project-scoped. `fields` holds the values keyed by field uid. Values for fields
// that were later removed from the content type stay here, hidden (docs/design.md §4).
export interface EntryDoc {
  _id: ObjectId;
  projectId: ObjectId;
  contentTypeUid: string;
  contentTypeVersion: number;   // the content type version it was last saved under
  title: string;                // copy of the title field, for lists and search
  fields: Record<string, unknown>;      // in the project's default locale
  translations?: Translations;          // other locales' translatable fields (only what's translated)
  assetIds?: ObjectId[];        // assets its fields (and translations) use (for "where is this asset used?")
  referencedIds?: ObjectId[];   // entries its reference fields (and translations) link to (for "where is this entry used?")
  version: number;              // bumped on every save and workflow change; stale → 409
  workflowStage: WorkflowStage;
  createdBy: ObjectId;
  updatedBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
  // In the Trash (services/trash.ts): left out of everything but the Trash, purged
  // TRASH_RETENTION_DAYS later unless restored.
  deletedAt?: Date;
  deletedBy?: ObjectId;
  // What its unique fields' values reserve ("<uid>:<normalized>", shared/uniqueFields.ts), under
  // a unique index; absent when there are none (an empty list would clash in the index). In
  // the Trash they move to trashedUniqueKeys, so they're free until it's restored.
  uniqueKeys?: string[];
  trashedUniqueKeys?: string[];
  // The texts of its text fields and translations, a part per value (shared/search.ts): what
  // the entries list's search looks in besides the title. Absent when there are none.
  search?: SearchPart[];
  // The highest number each list with an Auto ID has given out, by the list's path (shared/autoIds.ts),
  // so Keep IDs never gives a removed item's number out again.
  idCounters?: IdCounters;
}

// History. Autosaves by the same person in quick succession are merged into one
// snapshot (see services/entries.ts), so `version` is the last version it covers.
export interface EntryVersionDoc {
  _id: ObjectId;
  projectId: ObjectId;
  entryId: ObjectId;
  version: number;
  contentTypeVersion: number;
  title: string;
  fields: Record<string, unknown>;
  translations?: Translations;
  workflowStage: WorkflowStage;
  // moved: a content type save moved fields, and their values; restored_from_trash: back from the Trash, as a draft;
  // ids_assigned: a content type save numbered (or rewrote) its lists' Auto IDs; ids_recounted: Recount IDs on request
  reason: 'created' | 'updated' | 'restored' | 'workflow' | 'moved' | 'restored_from_trash' | 'ids_assigned' | 'ids_recounted' | 'duplicated';
  restoredFrom?: number;
  duplicatedFrom?: ObjectId;
  transition?: { from: WorkflowStage; to: WorkflowStage };
  comment?: string;
  createdBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;              // last save merged into this snapshot
}

// Project-scoped. A layout for exporting entries of one content type. A content type
// without any can still be exported with the template generated from its schema.
export interface DocumentTemplateDoc {
  _id: ObjectId;
  projectId: ObjectId;
  contentTypeUid: string;
  name: string;
  // 'docx': an uploaded Word file with {{placeholders}}, kept in the file store;
  // 'markdown': an uploaded .md with the same placeholders, its text kept here (at most
  // MARKDOWN_LIMITS.maxBytes). Layout, theme and page are unused by both. Absent: a block
  // template designed in the editor.
  kind?: 'docx' | 'markdown';
  docx?: { objectKey: string; filename: string; size: number; tags: DocxTag[] };
  markdown?: { text: string; filename: string; size: number; tags: DocxTag[] };
  layout: TemplateBlock[];
  theme: TemplateTheme;
  page: PageSettings;
  version: number;              // bumped on every save; stale → 409
  createdBy: ObjectId;
  updatedBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// Project-scoped. One requested PDF / Word file; rendered by the job worker.
export interface ExportDoc {
  _id: ObjectId;
  projectId: ObjectId;
  entryId: ObjectId;
  entryTitle: string;
  entryVersion?: number;        // the version rendered, set when it runs
  templateId: ObjectId | null;  // null: the generated default template
  templateName: string;
  format: OutputFormat;
  // Set for renders requested through the Delivery API: the published snapshot in this
  // environment is rendered (never the draft), on behalf of this token.
  environment?: string;
  tokenId?: ObjectId;
  locale?: string;              // render the entry in this locale (default: the project's default)
  // expired: the daily clean-up removed its file (services/retention.ts); export again
  status: 'queued' | 'running' | 'done' | 'failed' | 'expired';
  error?: string;
  objectKey?: string;           // in the file store, once done; gone once expired
  filename?: string;
  size?: number;
  createdBy: ObjectId;
  createdAt: Date;
  completedAt?: Date;
  expiredAt?: Date;
}

// System: background work (exports now, webhooks later). See services/jobs.ts.
export interface JobDoc {
  _id: ObjectId;
  type: string;
  payload: Record<string, unknown>;
  status: 'queued' | 'running' | 'done' | 'failed';
  attempts: number;
  maxAttempts: number;
  runAt: Date;
  lockedUntil?: Date;           // a running job whose lock expired is picked up again
  lastError?: string;
  createdAt: Date;
  updatedAt: Date;
}

// Project-scoped. Where entries can be published (development, staging, production …).
export interface EnvironmentDoc {
  _id: ObjectId;
  projectId: ObjectId;
  uid: string;                  // in delivery URLs; immutable
  name: string;
  baseUrl?: string;             // optional site URL for "Open on site" and Frontend preview
  createdAt: Date;
}

// Project-scoped. The published copy of an entry in one environment. The Delivery
// API reads only this collection, so it can never return a draft.
export interface PublishedEntryDoc {
  _id: ObjectId;
  projectId: ObjectId;
  environment: string;
  entryId: ObjectId;
  contentTypeUid: string;
  contentTypeVersion: number;
  entryVersion: number;
  title: string;
  fields: Record<string, unknown>;   // validated against the schema; hidden fields left out
  translations?: Translations;       // published together with the entry
  // Per-locale publishing: when set, only these locales are live in this environment.
  // Omitted/undefined = all project locales are live (backwards compatible).
  publishedLocales?: string[];
  assetIds?: ObjectId[];
  search?: SearchPart[];             // full-text search parts for Delivery API ?q=
  publishedBy: ObjectId;
  publishedAt: Date;
}

// Project-scoped. Append-only change log of published/unpublished entries (and assets)
// used by GET /v1/delivery/sync to return incremental upserts and deletion tombstones.
export interface SyncEventDoc {
  _id: ObjectId;
  projectId: ObjectId;
  environment: string;
  kind: 'entry' | 'asset';
  action: 'upsert' | 'delete';
  itemId: ObjectId;
  contentTypeUid?: string;
  at: Date;
}

// Project-scoped. Publishing or unpublishing an entry at a time chosen in advance
// (services/scheduling.ts). A `scheduled_action` job runs it at `at`, as `scheduledBy`, after
// checking again that it may; otherwise it's `failed` with a readable `error`.
export interface ScheduledActionDoc {
  _id: ObjectId;
  projectId: ObjectId;
  entryId: ObjectId;
  contentTypeUid: string;
  title: string;                // the entry's title when scheduled (kept if it's deleted)
  action: 'publish' | 'unpublish';
  environment: string;
  at: Date;
  status: 'scheduled' | 'done' | 'failed' | 'cancelled';
  error?: string;               // failed: why it wasn't done; cancelled by the Trash: why
  scheduledBy: ObjectId;
  createdAt: Date;
  finishedAt?: Date;            // done, failed or cancelled
  cancelledBy?: ObjectId;
}

// Project-scoped. A content release (docs/design.md §8 "Content releases"): entries
// published or unpublished together to one environment. `version` goes up with every change,
// so a run whose checks were made on an older one conflicts instead of writing.
export interface ReleaseItem {
  entryId: ObjectId;
  contentTypeUid: string;
  title: string;                // the entry's title when added (kept if it's deleted)
  action: 'publish' | 'unpublish';
  addedBy: ObjectId;
  addedAt: Date;
}

export interface ReleaseFailure {
  at: Date;
  message: string;
  problems: { entryId: ObjectId; title: string; code: string; message: string }[];
}

export interface ReleaseDoc {
  _id: ObjectId;
  projectId: ObjectId;
  name: string;
  description: string;
  environment: string;
  items: ReleaseItem[];
  status: 'open' | 'scheduled' | 'released';
  at?: Date;                    // scheduled: when it goes out
  scheduledBy?: ObjectId;
  failure?: ReleaseFailure;     // the last attempt's, until one succeeds
  version: number;
  createdBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
  releasedAt?: Date;
  releasedBy?: ObjectId;
}

// Project-scoped. A comment on an entry (docs/design.md §4 "Comments"). A thread's first
// comment has threadId = its own _id and carries the thread's field and resolved state;
// replies point at it. Deleted with their entry when it's deleted for good.
export interface EntryCommentDoc {
  _id: ObjectId;
  projectId: ObjectId;
  entryId: ObjectId;
  threadId: ObjectId;
  field?: string;               // first comment: the top-level field uid it's about
  body: string;                 // '' once deleted
  mentions: ObjectId[];         // project members mentioned in body
  createdBy: ObjectId;
  createdAt: Date;
  editedAt?: Date;
  deletedAt?: Date;             // a first comment deleted while its thread had replies
  resolvedAt?: Date;            // first comment: the thread is resolved
  resolvedBy?: ObjectId;
}

// Project-scoped. One open entry editor (a browser tab) of one person: the editor's
// heartbeat (PUT …/presence) moves seenAt and expiresAt on; the TTL index drops it
// once it's no longer heard from, and reads skip ones past expiresAt before that
// (docs/design.md §4 "Edit presence").
export interface EntryPresenceDoc {
  _id: ObjectId;
  projectId: ObjectId;
  entryId: ObjectId;
  userId: ObjectId;
  tab: string;
  state: 'viewing' | 'editing';
  since: Date;
  seenAt: Date;
  expiresAt: Date;
}

// Project-scoped. Read access to one environment's published content. Only a hash of
// the token is stored; the token itself is shown once, when created.
export interface DeliveryTokenDoc {
  _id: ObjectId;
  projectId: ObjectId;
  environment: string;
  name: string;
  preview?: boolean;            // true: gpt_ token for /v1/preview drafts; false/absent: gdt_ for /v1/delivery
  hash: string;                 // sha256, hex
  display: string;              // the first characters, to tell tokens apart
  createdBy: ObjectId;
  createdAt: Date;
  lastUsedAt?: Date;
  expiresAt?: Date;
}

// Project-scoped. Where to POST events. The secret signs each payload (HMAC-SHA256), so
// it has to be kept as is.
export interface WebhookDoc {
  _id: ObjectId;
  projectId: ObjectId;
  name: string;
  url: string;
  events: WebhookEvent[];
  environments: string[];       // publish/release events only from these; empty = all
  contentTypes?: string[];      // entry.* events only for these content types; empty/omitted = all
  headers?: Record<string, string>; // custom HTTP headers sent on every delivery
  secret: string;
  enabled: boolean;
  createdBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// Project-scoped. One attempt to deliver one event.
export interface WebhookDeliveryDoc {
  _id: ObjectId;
  projectId: ObjectId;
  webhookId: ObjectId;
  event: WebhookEvent | 'ping';
  payload: Record<string, unknown>;
  status: 'pending' | 'succeeded' | 'failed';
  attempts: number;
  responseStatus?: number;
  error?: string;
  durationMs?: number;
  createdAt: Date;
  lastAttemptAt?: Date;
}

// Project-scoped. An uploaded file; the bytes are in the file store under
// projects/<project>/assets/<id>/v<version>/… (original, and cached image transforms).
export interface AssetDoc {
  _id: ObjectId;
  projectId: ObjectId;
  filename: string;
  title: string;
  alt: string;                  // text alternative for images
  contentType: string;          // one of ASSET_TYPES, checked against the content
  kind: AssetKind;
  size: number;
  width?: number;               // images
  height?: number;
  focalPoint?: FocalPoint;      // normalized 0..1 hotspot for fit=cover cropping (images)
  tags?: string[];              // lowercased tags for filtering
  copyright?: string;
  credit?: string;
  version: number;              // bumped when the file is replaced or trashed; part of its URLs
  variants: string[];           // transforms cached for this version
  folderId?: ObjectId | null;   // its asset folder; none (or null) = "No folder"
  deletedAt?: Date;             // in the Asset Trash; purged TRASH_RETENTION_DAYS later
  deletedBy?: ObjectId;
  createdBy: ObjectId;
  updatedBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// Project-scoped. A folder in the asset library (nested up to FOLDER_MAX_DEPTH, shared/assetFolders.ts).
// nameKey (folderNameKey) is unique per (projectId, parentId); version is bumped by every change that
// depends on the folder existing (uploads into it, moves into it), so deleting it
// write-conflicts with them instead of leaving files in a deleted folder.
export interface AssetFolderDoc {
  _id: ObjectId;
  projectId: ObjectId;
  parentId?: ObjectId | null;   // null = root folder
  name: string;
  nameKey: string;
  version: number;
  createdBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// Project-scoped. A diagram field's XML rendered to a PNG (by draw.io's export page),
// once per distinct diagram: `hash` is the XML's sha256, which diagram values carry as
// their `id`. The PNG is in the file store at projects/<project>/diagrams/<hash>.png.
export interface DiagramRenderDoc {
  _id: ObjectId;
  projectId: ObjectId;
  hash: string;
  width: number;                // CSS pixels; the PNG is 2× (less for very big diagrams)
  height: number;
  objectKey: string;
  size: number;                 // bytes
  createdAt: Date;
}

// Team-level (not project-scoped). A content type or global field saved to the team's
// library, to be copied into the team's projects (docs/design.md §2: copies, not links).
export interface TeamBlueprintDoc {
  _id: ObjectId;
  teamId: ObjectId;
  kind: 'content_type' | 'global_field';
  uid: string;
  title: string;
  description: string;
  schema: FieldDef[];
  // Content types only: what's copied along with them.
  titleField?: string;
  singleton?: boolean;
  formLayout?: FormLayout;
  templates?: { name: string; layout: TemplateBlock[]; theme: TemplateTheme; page: PageSettings }[];
  globalFields?: { uid: string; title: string; description: string; schema: FieldDef[] }[];
  version: number;              // bumped each time it's saved again or imported over
  sourceProjectId?: ObjectId;   // where it was last saved from (not set when imported)
  // Set when it came from a library file (another installation); cleared when saved here.
  importedFrom?: { team: string | null; project: string | null; at: Date };
  createdBy: ObjectId;
  updatedBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

// Team-level (not project-scoped). A section of the team's library: a block type that
// flexible content types in all the team's projects use (a library blocks field). The
// server copies the team's sections into those fields whenever they change
// (services/sections.ts), so the schemas always hold the current ones.
export interface TeamSectionDoc {
  _id: ObjectId;
  teamId: ObjectId;
  uid: string;
  title: string;
  description: string;
  titleField?: string;
  fields: FieldDef[];
  version: number;
  createdBy: ObjectId;
  updatedBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuditDoc {
  _id: ObjectId;
  projectId?: ObjectId;
  teamId?: ObjectId;
  actorId: ObjectId;
  action: string;         // e.g. 'member.added', 'role.permissions_changed'
  target?: { type: string; id: ObjectId | string };
  details?: Record<string, unknown>;
  createdAt: Date;
}

// Org-level. A personal access token: acts as its owner on the management API.
export interface PersonalTokenDoc {
  _id: ObjectId;
  userId: ObjectId;
  name: string;
  hash: string;                 // sha256 of the token; the token itself is never stored
  display: string;              // its first characters, e.g. "gpat_AbCdEfG"
  createdAt: Date;
  lastUsedAt?: Date;
  expiresAt?: Date;
}

// Org-level. One wrong password (or unknown email) at sign-in, kept for the throttle's
// window (services/loginThrottle.ts); a TTL index removes it afterwards.
export interface LoginFailureDoc {
  _id: ObjectId;
  email: string;                // as typed, normalized (trimmed, lowercased); may match no account
  ip: string;                   // req.ip (see TRUST_PROXY)
  at: Date;
}

// Org-level. One signed-in browser (services/sessions.ts): the sign-in cookie's token names
// it, and requireAuth refuses the cookie once it's gone. A TTL index removes it at expiresAt.
export interface SessionDoc {
  _id: ObjectId;
  userId: ObjectId;
  createdAt: Date;
  lastSeenAt: Date;             // updated at most about once a minute
  expiresAt: Date;
  userAgent: string;            // as the browser sent it at sign-in
  ip: string;                   // req.ip (see TRUST_PROXY)
}

// Org-level, a single document (_id 'org'): settings for the whole organization.
export interface OrgSettingsDoc {
  _id: 'org';
  retention?: Partial<RetentionSettings>;   // missing ones are RETENTION_DEFAULTS
  retentionUpdatedAt?: Date;
  retentionUpdatedBy?: ObjectId;
  // The daily clean-up's last run, and how many records of each kind it removed.
  maintenance?: { lastRunAt: Date; removed: Record<RetentionKind, number> };
}

export interface MigrationDoc {
  _id: string;
  appliedAt: Date;
}
// What the bell lists (services/notifications.ts). Org-level: one person's, about a project
// (entries, membership) or a team. A bulk action makes one per person, listing its entries.
export interface NotificationDoc {
  _id: ObjectId;
  userId: ObjectId;              // who it's for
  type: NotificationType;
  projectId?: ObjectId;
  teamId?: ObjectId;             // added_to_team
  entryIds: ObjectId[];
  count: number;                 // entryIds.length, or 1
  title: string;                 // the first entry's title, or the project's or team's name
  actorId?: ObjectId;            // who did it (none for a failed scheduled action)
  action?: 'publish' | 'unpublish';   // schedule_failed
  detail?: string;               // schedule_failed, release_failed: why
  stage?: string;                // review_requested: the name of the project's own stage it went to
  releaseId?: ObjectId;          // release_failed
  createdAt: Date;
  readAt?: Date;
}

// Org-level. Single-use time-limited token for self-service password reset (routes/auth.ts).
// Only the sha256 hash is stored; TTL index deletes expired tokens automatically.
export interface PasswordResetTokenDoc {
  _id: ObjectId;
  userId: ObjectId;
  hash: string;
  expiresAt: Date;
  usedAt?: Date;
  createdAt: Date;
}

// Project-scoped. Outbound Slack or Microsoft Teams incoming webhook channel (routes/notificationChannels.ts).
export interface NotificationChannelDoc {
  _id: ObjectId;
  projectId: ObjectId;
  name: string;
  type: NotificationChannelType;
  webhookUrl: string;
  events: OutboundNotificationEvent[];
  enabled: boolean;
  createdBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}
