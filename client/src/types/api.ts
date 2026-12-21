// Response shapes from the API (see server/src/services/dto.ts and the routes).
import type {
  AssetKind, BlockDef, IncomingReferenceItem, NotificationChannelType, NotificationType, OutboundNotificationEvent, PublishCheckItem, PublishCheckSummary, ReleaseAction, ReleaseItemState, ReleaseProblem, ReleaseStatus,
  DocumentTemplateDef, EntryValues, FieldDef, FormLayout, LayoutIssue, MemberRole, OrgRole, OutputFormat, Permission, SchemaChange, SchemaIssue, SsoGroupMapping, SsoPreset, TemplateKind,
  CustomStage, IdCounters, Locale, LocaleStatusSummary, ScheduleAction, ScheduledStatus, SearchPart, TaxonomyMap, TaxonomyTerm, TeamRole, TemplateIssue, Translations, UserPreferences, VersionChange, WebhookEvent, WorkflowStage,
} from '@opencms/shared';

export interface User {
  id: string;
  email: string;
  name: string;
  orgRole: OrgRole;
}

// The signed-in person (from /auth/me and /auth/login), with their own settings.
export interface CurrentUser extends User {
  // Signed in with a temporary password from an org admin: must choose a new one first.
  mustChangePassword: boolean;
  mfaEnabled: boolean;
  preferences: UserPreferences;
}

export interface MfaStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesRemaining: number;
}

export interface MfaSetupResponse {
  secret: string;
  otpauthUri: string;
}

export interface PublicSsoProvider {
  id: string;
  name: string;
  slug: string;
  preset: SsoPreset;
}

export interface SsoProvider extends PublicSsoProvider {
  issuer: string;
  clientId: string;
  hasClientSecret: boolean;
  scopes: string;
  enabled: boolean;
  autoProvision: boolean;
  defaultOrgRole: OrgRole;
  groupClaim: string;
  groupTeamMap: SsoGroupMapping[];
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  createdAt: string;
  updatedAt: string;
}

// A diagram's rendered picture (POST /diagrams, and entries' `diagrams`). The URL is
// signed, so a cookieless preview frame can load it.
export interface DiagramImage {
  url: string;
  width: number;
  height: number;
}

export interface AdminUser extends User {
  isActive: boolean;
  // Holds a temporary password from an org admin they haven't replaced yet.
  mustChangePassword: boolean;
  mfaEnabled: boolean;
  createdAt: string;
  // Sign-in paused after too many wrong passwords, until then; null if it isn't.
  signInLockedUntil: string | null;
}

export interface Team {
  id: string;
  name: string;
  slug: string;
  description: string;
  myRole?: TeamRole;
}

// GET /projects/:id/deletion: what deleting the project would delete.
export interface ProjectDeletionSummary {
  project: Project;
  members: number;
  contentTypes: number;
  globalFields: number;
  entries: number;
  templates: number;
  assets: number;
  environments: number;
}

// GET /teams/:id/deletion: what deleting the team would delete.
export interface TeamDeletionSummary {
  team: Team;
  projects: { id: string; name: string }[];
  members: number;
  contentTypes: number;
  globalFields: number;
  entries: number;
  templates: number;
  assets: number;
  sections: number;
  libraryItems: number;
}

export interface TeamMember {
  user: User;
  teamRole: TeamRole;
  joinedAt: string;
}

export interface Project {
  id: string;
  teamId: string;
  name: string;
  slug: string;
  description: string;
  myRole: MemberRole | null;
  myRoleName: string | null;
  team?: Team;
  locales: Locale[];
  defaultLocale: string;
}

// GET /account/tokens (the token itself only comes back once, when created)
// A browser you're signed in on (GET /account/sessions).
export interface Session {
  id: string;
  device: string;
  userAgent: string;
  ip: string;
  current: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface PersonalToken {
  id: string;
  name: string;
  display: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

export interface ProjectMember {
  user: User;
  role: MemberRole;
  roleName: string;
  addedAt: string;
}

export interface ProjectAccess {
  role: MemberRole | null;
  roleName: string | null;
  isTeamAdmin: boolean;
  isTeamOwner?: boolean;
  isOrgAdmin?: boolean;
  permissions: Permission[];
  contentTypes: string[] | null;   // entry permissions apply only to these; null: all
}

// A default role, or a custom one (custom: true, no defaults).
export interface RoleInfo {
  role: MemberRole;
  name: string;
  custom: boolean;
  customizable: boolean;
  members: number;
  defaults: Permission[] | null;
  effective: Permission[];
  contentTypes: string[] | null;
}

export interface RolesResponse {
  permissionsVersion: number;
  maxCustomRoles: number;
  roles: RoleInfo[];
}

export interface AuditEntry {
  id: string;
  action: string;
  actor: { id: string; name: string; email: string } | null;
  target?: { type: string; id: string };
  details: Record<string, unknown>;
  createdAt: string;
  scope?: 'org' | 'team' | 'project';
  project?: { id: string; name: string } | null;
  team?: { id: string; name: string } | null;
}

export interface OrgAuditResponse {
  items: AuditEntry[];
  hasMore: boolean;
  nextBefore: string | null;
}

export interface ProjectOverview {
  counts: {
    contentTypes: number;
    assets: number;
    environments: number;
    members: number;
  };
  entries: {
    total: number;
    trashed: number;
    byStage: { stage: WorkflowStage; name: string; count: number }[];
  } | null;
  waitingForReview: {
    count: number;
    items: {
      id: string;
      title: string;
      contentType: { uid: string; title: string };
      workflowStage: WorkflowStage;
      stageName: string;
      updatedAt: string;
      updatedBy: Person;
    }[];
  } | null;
  stalePublished: {
    count: number;
    items: {
      id: string;
      title: string;
      contentType: { uid: string; title: string };
      version: number;
      staleEnvironments: string[];
      updatedAt: string;
    }[];
  } | null;
  scheduled: {
    count: number;
    items: {
      id: string;
      entryId: string;
      title: string;
      action: ScheduleAction;
      environment: string;
      at: string;
    }[];
  } | null;
  releases: {
    count: number;
    items: {
      id: string;
      name: string;
      environment: string;
      status: ReleaseStatus;
      itemCount: number;
      at?: string;
    }[];
  } | null;
  recentActivity: AuditEntry[] | null;
}

export interface SchemaSummary {
  uid: string;
  title: string;
  description: string;
  fieldCount: number;
  entryCount?: number;   // content types only
  titleField?: string;   // content types only
  urlPattern?: string | null;   // content types only
  singleton?: boolean;   // content types only
  singletonEntryId?: string | null;   // content types only (when singleton)
  version: number;
  updatedAt: string;
}

export interface ContentType {
  uid: string;
  title: string;
  description: string;
  titleField: string;
  urlPattern: string | null;
  singleton?: boolean;
  schema: FieldDef[];
  formLayout: FormLayout;
  version: number;
  updatedAt: string;
}

export interface GlobalField {
  uid: string;
  title: string;
  description: string;
  schema: FieldDef[];
  version: number;
  updatedAt: string;
  usedBy: { uid: string; title: string }[];
}

export interface Taxonomy {
  uid: string;
  name: string;
  description: string;
  terms: TaxonomyTerm[];
  termCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  usedBy?: {
    contentTypes: { uid: string; title: string }[];
    globalFields: { uid: string; title: string }[];
    reusableBlocks: { uid: string; title: string }[];
  };
}

// A block type defined once for the project (shared/reusableBlocks.ts). usedBy: from
// GET /reusable-blocks/:uid, the content types using it and the version each place has.
export interface ReusableBlock {
  uid: string;
  title: string;
  description: string;
  titleField: string | null;
  fields: FieldDef[];
  fieldCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  usedBy?: ReusableBlockUser[];
}

export interface ReusableBlockUser {
  uid: string;
  title: string;
  version: number;
  uses: { label: string; version: number; chain: string[] }[];
}

// GET /reusable-blocks/:uid/updates: what the latest version would change in each content
// type using an older one (problem: why it can't be updated).
export interface ReusableBlockUpdates {
  uid: string;
  version: number;
  contentTypes: (ReusableBlockUser & { changes: SchemaChange[]; entryCount: number; problem?: string })[];
}

// A set of block options saved once for the project (shared/blockGroups.ts), for every
// content type or only one's (contentType). usedBy and versions: from GET /block-groups/:uid.
export interface BlockGroup {
  uid: string;
  title: string;
  description: string;
  contentType: string | null;
  blocks: BlockDef[];
  blockCount?: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  usedBy?: BlockGroupUser[];
  versions?: { version: number; blocks: string[]; createdAt: string }[];
}

// A content type whose blocks fields use a group: each field, its version and its own options.
export interface BlockGroupUser {
  uid: string;
  title: string;
  version: number;
  uses: { label: string; chain: string[]; version: number; localBlocks: string[] }[];
}

// GET /block-groups/:uid/updates: per content type, its fields on an older version and what
// the latest would change in it (problem: why it can't be updated).
export interface BlockGroupUpdates {
  uid: string;
  version: number;
  contentTypes: { uid: string; title: string; version: number; fields: { label: string; chain: string[]; version: number }[]; changes: SchemaChange[]; entryCount: number; problem?: string }[];
}

export interface SchemaVersion {
  version: number;
  reason: 'created' | 'updated' | 'global_field_updated' | 'sections_updated' | 'reusable_block_updated' | 'block_group_updated';
  createdBy: string | null;
  createdAt: string;
}

// error.details for 400 invalid_schema and 409 breaking_changes
export interface InvalidSchemaDetails { code: 'invalid_schema'; issues: SchemaIssue[] }
export interface BreakingChangesDetails {
  code: 'breaking_changes';
  changes: SchemaChange[];
  usedBy?: { uid: string; title: string }[];   // global fields, reusable block updates
  entryCount?: number;                         // content types
  templateFields?: TemplateFieldUse[];         // removed fields the content types' templates print
}
// A removed field that block templates print (the confirmation of saves that remove fields).
export interface TemplateFieldUse {
  contentType?: { uid: string; title: string };   // saves that change several content types
  field: string[];
  path: string;
  entriesWithValue: number;
  templates: { id: string; name: string }[];
}
export interface InvalidFormLayoutDetails { code: 'invalid_form_layout'; issues: LayoutIssue[] }

export interface Person { id: string; name: string | null }

export interface EntryActions {
  canEdit: boolean;
  canDelete: boolean;
  canDuplicate: boolean;
  transitions: { to: WorkflowStage; label: string; requiresValid: boolean }[];
  canExport: boolean;
  canPublish: boolean;
  canUnpublish: boolean;
  canUploadAssets: boolean;
  canCreateSections: boolean;   // team admins: new sections from the Add page dialog
  canManageContentTypes: boolean;   // e.g. a fixed content type from a flexible entry
}

export interface Entry {
  id: string;
  title: string;
  fields: EntryValues;
  version: number;
  workflowStage: WorkflowStage;
  stageName: string;
  contentTypeVersion: number;
  hiddenFields: string[];
  // The highest number each list with Auto IDs has given out, by the list's dotted path
  // (autoIds.ts); `{}` when the content type has none.
  idCounters: IdCounters;
  referenced: Record<string, { title: string; contentTypeUid: string }>;   // entries its references link to, by id
  assets: Record<string, Asset>;   // assets its fields use, by id
  diagrams: Record<string, DiagramImage>;   // its diagrams' pictures, by render id
  taxonomies?: TaxonomyMap;        // project taxonomies for term pickers & document view
  translations: Translations;      // other locales' translated fields
  locales: Locale[];
  defaultLocale: string;
  publishedLocales?: Record<string, string[]>;
  translationStatus?: LocaleStatusSummary[];
  // The current content type, global fields resolved.
  contentType: { uid: string; title: string; titleField: string; urlPattern: string | null; singleton?: boolean; version: number; schema: FieldDef[]; formLayout: FormLayout };
  createdBy: Person;
  updatedBy: Person;
  createdAt: string;
  updatedAt: string;
  published: PublishedIn[];
  actions: EntryActions;
}

// Where an entry is live, and which of its versions (and which locales when partial).
export interface PublishedIn { environment: string; version: number; publishedAt: string; locales?: string[] }

export interface EntrySummary {
  id: string;
  title: string;
  contentType: { uid: string; title: string };
  workflowStage: WorkflowStage;
  stageName: string;
  version: number;
  createdBy: Person;
  updatedBy: Person;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  publishedIn: string[];
  publishedLocales?: Record<string, string[]>;
  translationStatus?: LocaleStatusSummary[];
  staleIn: string[];
  hasUnpublishedChanges: boolean;
  match?: SearchPart;           // with a search: the field it was found in (not the title) and the words around it
}

export interface EntryList { items: EntrySummary[]; total: number }

export interface DuplicateEntryResponse extends Entry {
  clearedUniqueFields: string[];
  droppedReferences: number;
}

export interface IncomingReferencesResponse {
  total: number;
  items: IncomingReferenceItem[];
}

export interface PublishCheckResponse {
  environment: string;
  items: PublishCheckItem[];
  summary: PublishCheckSummary;
}

export interface PublishEntryResponse extends Entry {
  publishedReferences?: { id: string; title: string; version: number }[];
}

// GET /projects/:id/workflow: the project's own stages, and every stage in order.
export interface WorkflowStageInfo extends CustomStage { enterNames: string[]; leaveNames: string[]; entries: number }
export interface WorkflowPage {
  version: number;
  maxStages: number;
  canManage: boolean;
  stages: WorkflowStageInfo[];
  workflow: { stage: WorkflowStage; name: string; entries: number }[];
}

// GET /projects/:id/trash
export interface TrashItem {
  id: string;
  title: string;
  contentType: { uid: string; title: string };
  workflowStage: WorkflowStage;
  deletedBy: Person;
  deletedAt: string;
  purgeAt: string;
  canRestore: boolean;
  canDeleteForever: boolean;
}
export interface TrashList { items: TrashItem[]; total: number; retentionDays: number; canEmpty: boolean }

export interface ScheduledAction {
  id: string;
  action: ScheduleAction;
  environment: string;
  at: string;
  status: ScheduledStatus;
  error?: string;               // failed: why it wasn't done; cancelled by the Trash: why
  entry: { id: string; title: string; contentType: { uid: string; title: string } };
  scheduledBy: Person;
  createdAt: string;
  finishedAt?: string;
  cancelledBy?: Person;
  canCancel: boolean;
}
export interface ScheduledList { upcoming: ScheduledAction[]; recent: ScheduledAction[] }

export interface EntryVersion {
  version: number;
  reason: 'created' | 'updated' | 'restored' | 'workflow' | 'moved' | 'restored_from_trash' | 'ids_recounted' | 'ids_assigned' | 'duplicated';
  title: string;
  workflowStage: WorkflowStage;
  restoredFrom?: number;
  duplicatedFrom?: string;
  transition?: { from: WorkflowStage; to: WorkflowStage };
  comment?: string;
  createdBy: Person;
  createdAt: string;
  updatedAt: string;
}

export interface EntryVersionDetail extends EntryVersion { fields: EntryValues; contentTypeVersion: number }

// GET /entries/:id/versions/compare: `to` is another version, or the entry as it is now.
export interface VersionComparison {
  from: EntryVersion;
  to: (EntryVersion & { current?: undefined }) | { version: number; title: string; workflowStage: WorkflowStage; updatedAt: string; current: true };
  changes: VersionChange[];
}

// error.details for 400 invalid_entry
export interface InvalidEntryDetails { code: 'invalid_entry'; errors: Record<string, string> }

export interface TemplateSummary { id: string; name: string; kind: TemplateKind; contentTypeUid: string; version: number; updatedAt: string }

// A saved template, or the generated default (id null, version 0).
export interface DocumentTemplate extends DocumentTemplateDef {
  id: string | null;
  name: string;
  kind?: TemplateKind;   // absent on the generated default
  contentTypeUid: string;
  version: number;
  warnings: TemplateIssue[];
  file?: { filename: string; size: number };   // Word and Markdown templates
  placeholders?: number;
}

// error.details for 400 invalid_docx / invalid_markdown (an upload that isn't a usable Word or Markdown template)
export interface InvalidDocxDetails { code: 'invalid_docx' | 'invalid_markdown'; errors: string[] }

// error.details for 400 invalid_template
export interface InvalidTemplateDetails { code: 'invalid_template'; errors: TemplateIssue[] }

export interface DocumentExport {
  id: string;
  format: OutputFormat;
  status: 'queued' | 'running' | 'done' | 'failed' | 'expired';   // expired: the clean-up removed its file
  templateName: string;
  entryTitle: string;
  entryVersion?: number;
  filename?: string;
  size?: number;
  error?: string;
  createdBy: Person;
  createdAt: string;
  completedAt?: string;
  expiredAt?: string;
}

export interface BlueprintSummary {
  id: string;
  source: 'built_in' | 'team';
  kind: 'content_type' | 'global_field';
  uid: string;
  title: string;
  description: string;
  version: number | null;   // team library items
}

// A section of a team's library: a page type of flexible documents (GET /teams/:id/sections).
export interface TeamSection {
  uid: string;
  title: string;
  description: string;
  titleField: string | null;
  fields: FieldDef[];
  version: number;
  createdAt: string;
  updatedAt: string;
  // Team admins only: the content types that use the sections.
  usedBy?: { projectId: string; projectName: string; uid: string; title: string }[] | null;
}

export interface LibraryItem {
  id: string;
  kind: 'content_type' | 'global_field';
  uid: string;
  title: string;
  description: string;
  version: number;
  fieldCount: number;
  templateCount: number;
  globalFieldCount: number;
  sourceProject: string | null;
  importedFrom: { team: string | null; at: string } | null;   // from a library file
  updatedBy: string | null;
  updatedAt: string;
}

// POST /teams/:id/library/import/preview: what importing a library file would do
export interface LibraryImportRow {
  key: string;                       // kind:uid
  kind: 'content_type' | 'global_field' | 'section';
  uid: string;
  title: string;
  fileVersion: number;
  sourceProject: string | null;
  status: 'new' | 'changed' | 'same';
  current?: { title: string; version: number };
}
export interface LibraryImportPreview { team: string | null; exportedAt: string | null; items: LibraryImportRow[] }
// error.details for 400 invalid_library_file
export interface InvalidLibraryFileDetails { code: 'invalid_library_file'; errors: { item: string; message: string }[] }

export interface Environment { uid: string; name: string; baseUrl: string | null; publishedCount: number; createdAt: string }

export interface DeliveryToken {
  id: string;
  name: string;
  environment: string;
  preview: boolean;         // true: gpt_ preview token for /v1/preview drafts
  display: string;          // the first characters, e.g. "gdt_AbCdEfGh…" or "gpt_…"
  createdBy: Person;
  createdAt: string;
  lastUsedAt?: string;
  expiresAt?: string;
  token?: string;           // only in the response that creates it
}

export interface Webhook {
  id: string;
  name: string;
  url: string;
  events: WebhookEvent[];
  environments: string[];
  contentTypes: string[];
  headers: Record<string, string>;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  secret?: string;          // only when created or rotated
}

export interface WebhookDelivery {
  id: string;
  event: WebhookEvent | 'ping';
  status: 'pending' | 'succeeded' | 'failed';
  attempts: number;
  responseStatus?: number;
  error?: string;
  durationMs?: number;
  createdAt: string;
  lastAttemptAt?: string;
}

export interface NotificationChannel {
  id: string;
  name: string;
  type: NotificationChannelType;
  webhookUrl: string;
  events: OutboundNotificationEvent[];
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Asset {
  id: string;
  filename: string;
  title: string;
  alt: string;
  contentType: string;
  kind: AssetKind;
  size: number;
  width?: number;
  height?: number;
  focalPoint: { x: number; y: number } | null;
  tags: string[];
  copyright: string;
  credit: string;
  version: number;
  folderId: string | null;  // its asset folder, or null: in no folder
  fileUrl: string;      // the API's file URL (logged-in users); add ?w=&h=&fit=&format= to resize
  publicUrl: string;    // signed URL anyone can load (what websites get)
  createdAt: string;
  updatedAt: string;
}

export interface AssetDetail extends Asset { usedBy: { id: string; title: string }[]; publishedUses: number }

export interface AssetList { items: Asset[]; total: number }

export interface AssetTrashItem {
  id: string;
  filename: string;
  title: string;
  contentType: string;
  kind: AssetKind;
  size: number;
  width?: number;
  height?: number;
  deletedBy: Person;
  deletedAt: string;
  purgeAt: string;
  canRestore: boolean;
  canDeleteForever: boolean;
}

export interface AssetTrashList {
  items: AssetTrashItem[];
  total: number;
  retentionDays: number;
  canEmpty: boolean;
}

export interface AssetFolder {
  id: string;
  parentId: string | null;
  name: string;
  assets: number;
  createdAt: string;
  updatedAt: string;
}

export interface AssetFolderList { items: AssetFolder[]; total: number; unfiled: number }

// GET /api/notifications (server/src/services/notifications.ts notificationDtos)
export interface AppNotification {
  id: string;
  type: NotificationType;
  text: string;
  title: string;
  count: number;
  read: boolean;
  createdAt: string;
  actor: { id: string; name: string } | null;
  projectId: string | null;
  teamId: string | null;
  entryId: string | null;   // one entry; null for a bulk action's
  entryIds: string[];
  releaseId: string | null;  // the release of a release_failed notification; null for other kinds
}

// An entry in a release: what happens to it when the release goes out, and how it is now.
export interface ReleaseItem {
  entry: { id: string; title: string; contentType: { uid: string; title: string } };
  action: ReleaseAction;
  state: ReleaseItemState;
  addedBy: Person;
  addedAt: string;
}

// GET /projects/:id/releases and the release routes (server's release DTO). A release goes
// out all at once: `failure` keeps why the last attempt stopped.
export interface Release {
  id: string;
  name: string;
  description: string;
  environment: string;
  status: ReleaseStatus;
  at: string | null;            // scheduled: when it goes out
  summary: string;              // e.g. "2 to publish, 1 to unpublish"
  items: ReleaseItem[];
  createdBy: Person;
  createdAt: string;
  updatedAt: string;
  scheduledBy: Person | null;
  releasedBy: Person | null;
  releasedAt: string | null;
  failure: { at: string; message: string; problems: ReleaseProblem[] } | null;
  canEdit: boolean;
  canRun: boolean;
}
export interface ReleaseList { releases: Release[] }

// error.details for 409 release_problems (nothing was released: these entries stopped it)
export interface ReleaseProblemsDetails { code: 'release_problems'; problems: ReleaseProblem[] }

// GET /api/projects/:id/entries/:entryId/comments (server/src/services/comments.ts)
export interface EntryComment {
  id: string;
  body: string;
  author: { id: string; name: string | null };
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  mentions: { id: string; name: string | null }[];
  mine: boolean;
}

export interface CommentThread {
  id: string;
  field: string | null;
  fieldName: string | null;
  resolved: boolean;
  resolvedAt: string | null;
  resolvedBy: { id: string; name: string | null } | null;
  comments: EntryComment[];
}

export interface CommentList {
  threads: CommentThread[];
  open: number;
  total: number;
}
