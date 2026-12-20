// In-app notifications (docs/design.md §2 "Notifications"). Services make them after their
// change commits, through a Notifier: single actions send theirs straight away, a bulk action
// passes one Notifier to every entry and sends once at the end, so each person gets one
// notification counting the entries. Nobody is told about what they did themselves, people
// who turned a kind off (user.preferences.notifications) or deactivated accounts get none,
// and reading re-checks access, so a project someone left never shows its titles.
import { ObjectId, type Filter } from 'mongodb';
import {
  ENTRY_NOTIFICATION_TYPES, OUTBOUND_NOTIFICATION_EVENTS, notificationText, permissionsForContentType, roleContentTypes, rolePermissions, stageLabel, workflowTransitions,
  type CustomStage, type OutboundNotificationEvent, type WorkflowStage,
} from '@opencms/shared';
import { collections } from '../db/mongo';
import type { EntryDoc, NotificationDoc } from '../db/schema';
import { projectAccessFor, teamRoleFor } from './access';
import { isEmailConfigured, sendEmail } from './email';
import { dispatchNotificationChannels } from './outboundNotifications';

export type NotificationDraft = Omit<NotificationDoc, '_id' | 'count' | 'createdAt' | 'readAt'>;

export class Notifier {
  private drafts = new Map<string, NotificationDraft>();

  // Notifications of one kind for one person about one project (or team) become one.
  add(draft: NotificationDraft): void {
    const key = [draft.userId, draft.type, draft.projectId ?? draft.teamId, draft.stage ?? ''].map(String).join(':');
    const held = this.drafts.get(key);
    if (held) held.entryIds.push(...draft.entryIds);
    else this.drafts.set(key, { ...draft, entryIds: [...draft.entryIds] });
  }

  // Never fails the change that made them: a problem here is logged.
  async flush(): Promise<void> {
    const drafts = [...this.drafts.values()];
    this.drafts.clear();
    if (!drafts.length) return;
    try {
      const { users, notifications, projects } = collections();
      const ids = [...new Map(drafts.map(d => [d.userId.toHexString(), d.userId])).values()];
      const people = await users.find({ _id: { $in: ids }, isActive: true }, { projection: { email: 1, name: 1, preferences: 1 } }).toArray();
      const byId = new Map(people.map(u => [u._id.toHexString(), u]));
      const now = new Date();
      const docs: NotificationDoc[] = drafts
        .filter(d => {
          const person = byId.get(d.userId.toHexString());
          if (!person) return false;
          const wanted = person.preferences?.notifications ?? {};
          return wanted[d.type] !== false;
        })
        .map(d => ({ _id: new ObjectId(), ...d, count: Math.max(1, d.entryIds.length), createdAt: now }));
      if (docs.length) await notifications.insertMany(docs);

      // Resolve actor names once for email & outbound channel payloads
      const actorIds = [...new Map(drafts.flatMap(d => (d.actorId ? [[d.actorId.toHexString(), d.actorId]] : []))).values()];
      const actors = actorIds.length ? await users.find({ _id: { $in: actorIds } }, { projection: { name: 1 } }).toArray() : [];
      const actorNames = new Map(actors.map(a => [a._id.toHexString(), a.name]));

      // Optional SMTP email delivery for users who have not opted out
      if (isEmailConfigured() && docs.length) {
        for (const doc of docs) {
          const recipient = byId.get(doc.userId.toHexString());
          if (!recipient || recipient.preferences?.emailNotifications === false) continue;
          const text = notificationText({
            type: doc.type,
            count: doc.count,
            title: doc.title,
            actor: doc.actorId ? actorNames.get(doc.actorId.toHexString()) ?? null : null,
            action: doc.action,
            detail: doc.detail,
            stage: doc.stage,
          });
          await sendEmail({
            to: recipient.email,
            subject: `[OpenCMS] ${doc.title}`,
            text,
          }).catch(err => console.error('[notifications] email failed:', err));
        }
      }

      // Outbound Slack / Teams channels: deduplicate per project + event type + title
      const channelSeen = new Set<string>();
      for (const d of drafts) {
        if (!d.projectId) continue;
        if (!(OUTBOUND_NOTIFICATION_EVENTS as readonly string[]).includes(d.type)) continue;
        const ck = `${d.projectId.toHexString()}:${d.type}:${d.title}:${d.stage ?? ''}`;
        if (channelSeen.has(ck)) continue;
        channelSeen.add(ck);
        const text = notificationText({
          type: d.type,
          count: Math.max(1, d.entryIds.length),
          title: d.title,
          actor: d.actorId ? actorNames.get(d.actorId.toHexString()) ?? null : null,
          action: d.action,
          detail: d.detail,
          stage: d.stage,
        });
        const proj = await projects.findOne({ _id: d.projectId }, { projection: { name: 1 } });
        await dispatchNotificationChannels(d.projectId, d.type as OutboundNotificationEvent, d.title, text, proj?.name);
      }
    } catch (err) {
      console.error('[notifications]', err);
    }
  }
}

export async function notify(draft: NotificationDraft): Promise<void> {
  const notifier = new Notifier();
  notifier.add(draft);
  await notifier.flush();
}

// After an entry moved from one stage to another: submitted for review, or sent to one of the
// project's own stages, tells everyone who may move it on from there (role and content type
// restrictions included); approved or back to draft tells its author.
export async function notifyWorkflow(
  notifier: Notifier, entry: EntryDoc, from: WorkflowStage, to: WorkflowStage, actorId: ObjectId, stages: readonly CustomStage[] = [],
): Promise<void> {
  const base = { projectId: entry.projectId, entryIds: [entry._id], title: entry.title, actorId };
  try {
    if (to === 'in_review' || to.startsWith('stage:')) {
      const { projects, projectMembers } = collections();
      const project = await projects.findOne({ _id: entry.projectId });
      if (!project) return;
      const onward = workflowTransitions(stages).find(t => t.from === to && t.to !== 'draft');
      if (!onward) return;
      const stage = to === 'in_review' ? undefined : stageLabel(to, stages);
      for (const m of await projectMembers.find({ projectId: entry.projectId }).toArray()) {
        if (m.userId.equals(actorId)) continue;
        const scope = roleContentTypes(m.role, project);
        const perms = permissionsForContentType(rolePermissions(m.role, project), scope, entry.contentTypeUid);
        const role = scope && !scope.includes(entry.contentTypeUid) ? null : m.role;
        if (onward.allowed(perms, m.userId.equals(entry.createdBy), role)) {
          notifier.add({ ...base, userId: m.userId, type: 'review_requested', ...(stage && { stage }) });
        }
      }
    } else if ((to === 'approved' || (to === 'draft' && from !== 'draft')) && !entry.createdBy.equals(actorId)) {
      notifier.add({ ...base, userId: entry.createdBy, type: to === 'approved' ? 'approved' : 'returned_to_draft' });
    }
  } catch (err) {
    console.error('[notifications]', err);
  }
}

type Reader = { id: ObjectId; orgRole: string };

// Kinds about a project's content: reading them needs entries.read there.
const aboutContent = (n: NotificationDoc) => ENTRY_NOTIFICATION_TYPES.includes(n.type) || n.type === 'release_failed';

// May the reader still see what the notification is about?
async function canSee(reader: Reader, n: NotificationDoc): Promise<boolean> {
  const { projects, teams } = collections();
  if (n.projectId) {
    const project = await projects.findOne({ _id: n.projectId });
    const access = project && await projectAccessFor(reader, project);
    if (!access) return false;
    return !aboutContent(n) || access.permissions.has('entries.read');
  }
  if (n.teamId) return !!(await teams.findOne({ _id: n.teamId }, { projection: { _id: 1 } })) && (await teamRoleFor(reader, n.teamId)) !== null;
  return true;
}

// The reader's notifications matching filter, newest first, leaving out any they may no
// longer see.
export async function visibleNotifications(reader: Reader, filter: Filter<NotificationDoc>, limit: number): Promise<NotificationDoc[]> {
  const docs = await collections().notifications.find({ ...filter, userId: reader.id }).sort({ createdAt: -1, _id: -1 }).limit(limit).toArray();
  const seen = new Map<string, boolean>();
  const visible: NotificationDoc[] = [];
  for (const n of docs) {
    const key = `${n.projectId ?? n.teamId ?? ''}:${aboutContent(n)}`;
    if (!seen.has(key)) seen.set(key, await canSee(reader, n));
    if (seen.get(key)) visible.push(n);
  }
  return visible;
}

export async function notificationDtos(docs: NotificationDoc[]) {
  const actorIds = docs.flatMap(n => (n.actorId ? [n.actorId] : []));
  const people = actorIds.length ? await collections().users.find({ _id: { $in: actorIds } }, { projection: { name: 1 } }).toArray() : [];
  const names = new Map(people.map(u => [u._id.toHexString(), u.name]));
  return docs.map(n => {
    const actorName = n.actorId ? names.get(n.actorId.toHexString()) ?? null : null;
    return {
      id: n._id.toHexString(),
      type: n.type,
      text: notificationText({ type: n.type, count: n.count, title: n.title, actor: actorName, action: n.action, detail: n.detail, stage: n.stage }),
      title: n.title,
      count: n.count,
      read: !!n.readAt,
      createdAt: n.createdAt,
      actor: n.actorId && actorName !== null ? { id: n.actorId.toHexString(), name: actorName } : null,
      projectId: n.projectId?.toHexString() ?? null,
      teamId: n.teamId?.toHexString() ?? null,
      // A single entry links to it; a bulk action's to the entries list.
      entryId: n.entryIds.length === 1 ? n.entryIds[0]!.toHexString() : null,
      entryIds: n.entryIds.map(id => id.toHexString()),
      releaseId: n.releaseId?.toHexString() ?? null,
    };
  });
}
