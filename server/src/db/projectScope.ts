import type {
  AggregateOptions,
  ClientSession,
  Collection,
  CountDocumentsOptions,
  Document,
  Filter,
  FindOptions,
  ObjectId,
  OptionalUnlessRequiredId,
  UpdateFilter,
  UpdateOptions,
} from 'mongodb';
import { collections, getDb } from './mongo';
import type {
  AssetDoc, AssetFolderDoc,
  DiagramRenderDoc,
  AuditDoc, ContentTypeDoc, EntryCommentDoc, EntryPresenceDoc, ContentTypeVersionDoc, DeliveryTokenDoc, DocumentTemplateDoc, EntryDoc, EntryVersionDoc, EnvironmentDoc, ExportDoc,
  GlobalFieldDoc, NotificationChannelDoc, ProjectMemberDoc, ReusableBlockDoc, ReusableBlockVersionDoc, BlockGroupDoc, BlockGroupVersionDoc, TaxonomyDoc, PublishedEntryDoc, ReleaseDoc, ScheduledActionDoc, SyncEventDoc, WebhookDeliveryDoc, WebhookDoc,
} from './schema';

type Scoped = { _id: ObjectId; projectId: ObjectId };
type Session = { session?: ClientSession };

// Wraps a collection so every read and write is pinned to one project. projectId
// is set last, so a filter or document can't override it, and route code never
// writes `projectId` itself. This is the isolation boundary between projects:
// project-scoped data must only be reached through forProject().
export function scopedCollection<T extends Scoped>(coll: Collection<T>, projectId: ObjectId) {
  const scope = (filter: Filter<T> = {}): Filter<T> => ({ ...filter, projectId }) as Filter<T>;

  return {
    find: (filter?: Filter<T>, options?: FindOptions) => coll.find(scope(filter), options),
    findOne: (filter?: Filter<T>, options?: FindOptions) => coll.findOne(scope(filter), options),
    countDocuments: (filter?: Filter<T>, options?: CountDocumentsOptions) => coll.countDocuments(scope(filter), options),
    insertOne: (doc: Omit<T, 'projectId' | '_id'> & Partial<Pick<T, '_id'>>, options?: Session) =>
      coll.insertOne({ ...doc, projectId } as OptionalUnlessRequiredId<T>, options),
    updateOne: (filter: Filter<T>, update: UpdateFilter<T> | Document[], options?: UpdateOptions) =>
      coll.updateOne(scope(filter), update, options),
    updateMany: (filter: Filter<T>, update: UpdateFilter<T>, options?: UpdateOptions) =>
      coll.updateMany(scope(filter), update, options),
    deleteOne: (filter: Filter<T>, options?: Session) => coll.deleteOne(scope(filter), options),
    deleteMany: (filter?: Filter<T>, options?: Session) => coll.deleteMany(scope(filter), options),
    // The project match is prepended, so later stages only ever see this project's documents.
    aggregate: <R extends Document = Document>(pipeline: Document[], options?: AggregateOptions) =>
      coll.aggregate<R>([{ $match: { projectId } }, ...pipeline], options),
  };
}

export function forProject(projectId: ObjectId) {
  const c = collections(getDb());
  return {
    projectId,
    members: scopedCollection<ProjectMemberDoc>(c.projectMembers, projectId),
    contentTypes: scopedCollection<ContentTypeDoc>(c.contentTypes, projectId),
    globalFields: scopedCollection<GlobalFieldDoc>(c.globalFields, projectId),
    reusableBlocks: scopedCollection<ReusableBlockDoc>(c.reusableBlocks, projectId),
    reusableBlockVersions: scopedCollection<ReusableBlockVersionDoc>(c.reusableBlockVersions, projectId),
    blockGroups: scopedCollection<BlockGroupDoc>(c.blockGroups, projectId),
    blockGroupVersions: scopedCollection<BlockGroupVersionDoc>(c.blockGroupVersions, projectId),
    taxonomies: scopedCollection<TaxonomyDoc>(c.taxonomies, projectId),
    contentTypeVersions: scopedCollection<ContentTypeVersionDoc>(c.contentTypeVersions, projectId),
    entries: scopedCollection<EntryDoc>(c.entries, projectId),
    entryVersions: scopedCollection<EntryVersionDoc>(c.entryVersions, projectId),
    comments: scopedCollection<EntryCommentDoc>(c.entryComments, projectId),
    presence: scopedCollection<EntryPresenceDoc>(c.entryPresence, projectId),
    templates: scopedCollection<DocumentTemplateDoc>(c.documentTemplates, projectId),
    exports: scopedCollection<ExportDoc>(c.exports, projectId),
    environments: scopedCollection<EnvironmentDoc>(c.environments, projectId),
    published: scopedCollection<PublishedEntryDoc>(c.publishedEntries, projectId),
    syncEvents: scopedCollection<SyncEventDoc>(c.syncEvents, projectId),
    scheduled: scopedCollection<ScheduledActionDoc>(c.scheduledActions, projectId),
    releases: scopedCollection<ReleaseDoc>(c.releases, projectId),
    tokens: scopedCollection<DeliveryTokenDoc>(c.deliveryTokens, projectId),
    webhooks: scopedCollection<WebhookDoc>(c.webhooks, projectId),
    webhookDeliveries: scopedCollection<WebhookDeliveryDoc>(c.webhookDeliveries, projectId),
    notificationChannels: scopedCollection<NotificationChannelDoc>(c.notificationChannels, projectId),
    assets: scopedCollection<AssetDoc>(c.assets, projectId),
    assetFolders: scopedCollection<AssetFolderDoc>(c.assetFolders, projectId),
    diagramRenders: scopedCollection<DiagramRenderDoc>(c.diagramRenders, projectId),
    audit: scopedCollection<AuditDoc & Scoped>(c.auditLog as unknown as Collection<AuditDoc & Scoped>, projectId),
  };
}

export type ProjectRepos = ReturnType<typeof forProject>;