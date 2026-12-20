// Live Project Overview dashboard data (GET /api/projects/:projectId/overview).
// Computes actionable counts and top items while strictly respecting caller permissions
// and per-content-type role scoping.
import type { ObjectId } from 'mongodb';
import {
  allowedTransitions,
  stageLabel,
  staleEnvironments,
  type WorkflowStage,
} from '@opencms/shared';
import { forProject } from '../db/projectScope';
import { entryPermissions, stageRole, type ProjectAccess } from './access';
import { queryAuditLog } from './auditQuery';
import { notTrashed, person, userNames } from './entries';
import { publishedStatus } from './publishing';

const TOP_ITEMS_LIMIT = 8;
const UPCOMING_LIMIT = 5;
const RECENT_AUDIT_LIMIT = 5;

export async function projectOverview(projectId: ObjectId, access: ProjectAccess, userId: ObjectId) {
  const repos = forProject(projectId);
  const canReadEntries = access.permissions.has('entries.read');
  const canReadAudit = access.permissions.has('audit.read');

  const [contentTypes, assetCount, environmentCount, memberCount, recentActivity] = await Promise.all([
    repos.contentTypes.find({}, { projection: { uid: 1, title: 1 } }).toArray(),
    repos.assets.countDocuments(notTrashed),
    repos.environments.countDocuments({}),
    repos.members.countDocuments({}),
    canReadAudit
      ? queryAuditLog({ projectId }, { limit: RECENT_AUDIT_LIMIT }).then(r => r.items)
      : Promise.resolve(null),
  ]);

  const counts = {
    contentTypes: contentTypes.length,
    assets: assetCount,
    environments: environmentCount,
    members: memberCount,
  };

  if (!canReadEntries) {
    return {
      counts,
      entries: null,
      waitingForReview: null,
      stalePublished: null,
      scheduled: null,
      releases: null,
      recentActivity,
    };
  }

  const ctTitles = new Map(contentTypes.map(ct => [ct.uid, ct.title]));
  const stages = access.stages;
  const reviewStages: WorkflowStage[] = ['in_review', ...stages.map(s => s.key)];

  const [
    stageAgg,
    trashedCount,
    reviewCandidates,
    publishedDocs,
    upcomingScheduled,
    upcomingScheduledCount,
    openReleases,
    openReleasesCount,
  ] = await Promise.all([
    repos.entries.aggregate<{ _id: string; count: number }>([
      { $match: notTrashed },
      { $group: { _id: '$workflowStage', count: { $sum: 1 } } },
    ]).toArray(),
    repos.entries.countDocuments({ deletedAt: { $exists: true } }),
    repos.entries.find(
      { ...notTrashed, workflowStage: { $in: reviewStages } },
      { projection: { title: 1, contentTypeUid: 1, workflowStage: 1, createdBy: 1, updatedBy: 1, updatedAt: 1 } },
    ).sort({ updatedAt: -1, _id: -1 }).toArray(),
    repos.published.find({}, { projection: { entryId: 1, entryVersion: 1, environment: 1 } }).toArray(),
    repos.scheduled.find({ status: 'scheduled' }).sort({ at: 1, _id: 1 }).limit(UPCOMING_LIMIT).toArray(),
    repos.scheduled.countDocuments({ status: 'scheduled' }),
    repos.releases.find({ status: { $in: ['open', 'scheduled'] } }).sort({ updatedAt: -1, _id: -1 }).limit(UPCOMING_LIMIT).toArray(),
    repos.releases.countDocuments({ status: { $in: ['open', 'scheduled'] } }),
  ]);

  const stageCounts = new Map(stageAgg.map(s => [s._id, s.count]));
  const orderedStages: WorkflowStage[] = ['draft', 'in_review', ...stages.map(s => s.key), 'approved'];
  const byStage = orderedStages.map(stage => ({
    stage,
    name: stageLabel(stage, stages),
    count: stageCounts.get(stage) ?? 0,
  }));
  const totalEntries = byStage.reduce((sum, s) => sum + s.count, 0);

  // Entries waiting for *this* caller's review: entries in a review stage that the caller can
  // approve or advance forward (respecting content-type restrictions and custom stage leave roles).
  const actionableReview = reviewCandidates.filter(e => {
    const perms = entryPermissions(access, e.contentTypeUid);
    const isOwn = e.createdBy.equals(userId);
    const transitions = allowedTransitions(e.workflowStage, perms, isOwn, {
      stages,
      role: stageRole(access, e.contentTypeUid),
    });
    return transitions.some(t => t.to !== 'draft');
  });
  const topReview = actionableReview.slice(0, TOP_ITEMS_LIMIT);
  const reviewUserIds = topReview.map(e => e.updatedBy);

  // Stale published entries: live entries where entry.version > published.entryVersion in >=1 env.
  const minPublishedByEntry = new Map<string, number>();
  const publishedEntryIds: ObjectId[] = [];
  for (const p of publishedDocs) {
    const hex = p.entryId.toHexString();
    const prev = minPublishedByEntry.get(hex);
    if (prev === undefined) {
      minPublishedByEntry.set(hex, p.entryVersion);
      publishedEntryIds.push(p.entryId);
    } else if (p.entryVersion < prev) {
      minPublishedByEntry.set(hex, p.entryVersion);
    }
  }

  let staleCount = 0;
  let staleItems: {
    id: string;
    title: string;
    contentType: { uid: string; title: string };
    version: number;
    staleEnvironments: string[];
    updatedAt: Date;
  }[] = [];

  if (publishedEntryIds.length > 0) {
    const livePublished = await repos.entries.find(
      { _id: { $in: publishedEntryIds }, ...notTrashed },
      { projection: { title: 1, contentTypeUid: 1, version: 1, updatedAt: 1 } },
    ).sort({ updatedAt: -1, _id: -1 }).toArray();
    const staleAll = livePublished.filter(e => e.version > (minPublishedByEntry.get(e._id.toHexString()) ?? Infinity));
    staleCount = staleAll.length;
    const topStale = staleAll.slice(0, TOP_ITEMS_LIMIT);
    const pubMap = topStale.length ? await publishedStatus(repos, topStale.map(e => e._id)) : new Map();
    staleItems = topStale.map(e => ({
      id: e._id.toHexString(),
      title: e.title,
      contentType: { uid: e.contentTypeUid, title: ctTitles.get(e.contentTypeUid) ?? e.contentTypeUid },
      version: e.version,
      staleEnvironments: staleEnvironments(e.version, pubMap.get(e._id.toHexString()) ?? []),
      updatedAt: e.updatedAt,
    }));
  }

  const names = reviewUserIds.length ? await userNames(reviewUserIds) : new Map<string, string>();

  return {
    counts,
    entries: {
      total: totalEntries,
      trashed: trashedCount,
      byStage,
    },
    waitingForReview: {
      count: actionableReview.length,
      items: topReview.map(e => ({
        id: e._id.toHexString(),
        title: e.title,
        contentType: { uid: e.contentTypeUid, title: ctTitles.get(e.contentTypeUid) ?? e.contentTypeUid },
        workflowStage: e.workflowStage,
        stageName: stageLabel(e.workflowStage, stages),
        updatedAt: e.updatedAt,
        updatedBy: person(e.updatedBy, names),
      })),
    },
    stalePublished: {
      count: staleCount,
      items: staleItems,
    },
    scheduled: {
      count: upcomingScheduledCount,
      items: upcomingScheduled.map(s => ({
        id: s._id.toHexString(),
        entryId: s.entryId.toHexString(),
        title: s.title,
        action: s.action,
        environment: s.environment,
        at: s.at,
      })),
    },
    releases: {
      count: openReleasesCount,
      items: openReleases.map(r => ({
        id: r._id.toHexString(),
        name: r.name,
        environment: r.environment,
        status: r.status,
        itemCount: r.items.length,
        ...(r.at && { at: r.at }),
      })),
    },
    recentActivity,
  };
}
