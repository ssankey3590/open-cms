// In-app notifications (docs/design.md §2 "Notifications"): what the bell in the top bar
// lists. The server makes them after a change commits; each kind can be turned off in
// user.preferences.notifications. The text is made here so the app, the API and Claude
// all say the same.

export const NOTIFICATION_TYPES = [
  'review_requested',   // an entry you may approve was submitted for review
  'approved',           // your entry was approved
  'returned_to_draft',  // your entry was returned to draft
  'schedule_failed',    // a scheduled action you set up failed
  'release_failed',     // a release you scheduled couldn't go out
  'added_to_project',
  'added_to_team',
  'mentioned',          // someone mentioned you in a comment on an entry
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export type NotificationSettings = Record<NotificationType, boolean>;

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  review_requested: true,
  approved: true,
  returned_to_draft: true,
  schedule_failed: true,
  release_failed: true,
  added_to_project: true,
  added_to_team: true,
  mentioned: true,
};

// Settings' toggles.
export const NOTIFICATION_LABELS: Record<NotificationType, string> = {
  review_requested: 'An entry I may approve is submitted for review',
  approved: 'My entry is approved',
  returned_to_draft: 'My entry is returned to draft',
  schedule_failed: 'Scheduled publishing I set up fails',
  release_failed: 'A release I scheduled can’t go out',
  added_to_project: 'I’m added to a project',
  added_to_team: 'I’m added to a team',
  mentioned: 'Someone mentions me in a comment',
};

// Notifications about entries link to them; the others to the project or team.
export const ENTRY_NOTIFICATION_TYPES: readonly NotificationType[] = ['review_requested', 'approved', 'returned_to_draft', 'schedule_failed', 'mentioned'];

// The newest ones the bell lists, and how often the app asks for the unread count.
export const NOTIFICATIONS_LIST_MAX = 50;
export const NOTIFICATION_POLL_MS = 60_000;

export interface NotificationTextInput {
  type: NotificationType;
  count: number;            // entries; more than 1 for a bulk action
  title: string;            // the (first) entry's title, or the project's or team's name
  actor: string | null;     // who did it; null when nobody did (or they're gone)
  action?: 'publish' | 'unpublish' | undefined;   // schedule_failed
  detail?: string | undefined;                    // schedule_failed, release_failed: why
  stage?: string | undefined;                     // review_requested: a project's own stage it was sent to
}

export function notificationText(n: NotificationTextInput): string {
  const who = n.actor ?? 'Someone';
  const one = n.count <= 1;
  switch (n.type) {
    case 'review_requested':
      if (n.stage) return one ? `${who} sent “${n.title}” to ${n.stage}` : `${who} sent ${n.count} entries to ${n.stage}`;
      return one ? `${who} submitted “${n.title}” for review` : `${who} submitted ${n.count} entries for review`;
    case 'approved':
      return one ? `${who} approved “${n.title}”` : `${who} approved ${n.count} of your entries`;
    case 'returned_to_draft':
      return one ? `${who} returned “${n.title}” to draft` : `${who} returned ${n.count} of your entries to draft`;
    case 'schedule_failed':
      return `Scheduled ${n.action === 'unpublish' ? 'unpublishing' : 'publishing'} of “${n.title}” failed${n.detail ? `: ${n.detail}` : ''}`;
    case 'release_failed':
      return `The release “${n.title}” didn’t go out${n.detail ? `: ${n.detail}` : ''}`;
    case 'added_to_project':
      return `${who} added you to the project “${n.title}”`;
    case 'added_to_team':
      return `${who} added you to the team “${n.title}”`;
    case 'mentioned':
      return one ? `${who} mentioned you in a comment on “${n.title}”` : `${who} mentioned you in comments on ${n.count} entries`;
  }
}

// ── Outbound notification channels (Slack / Microsoft Teams) ────────────────────────

export const NOTIFICATION_CHANNEL_TYPES = ['slack', 'teams'] as const;
export type NotificationChannelType = (typeof NOTIFICATION_CHANNEL_TYPES)[number];

export const NOTIFICATION_CHANNEL_LABELS: Record<NotificationChannelType, string> = {
  slack: 'Slack',
  teams: 'Microsoft Teams',
};

export const OUTBOUND_NOTIFICATION_EVENTS = [
  'review_requested',
  'approved',
  'returned_to_draft',
  'schedule_failed',
  'release_failed',
  'mentioned',
  'entry.published',
  'entry.unpublished',
] as const;
export type OutboundNotificationEvent = (typeof OUTBOUND_NOTIFICATION_EVENTS)[number];

export const OUTBOUND_EVENT_LABELS: Record<OutboundNotificationEvent, string> = {
  review_requested: 'Entry submitted for review',
  approved: 'Entry approved',
  returned_to_draft: 'Entry returned to draft',
  schedule_failed: 'Scheduled action failed',
  release_failed: 'Scheduled release failed',
  mentioned: 'Comment mention',
  'entry.published': 'Entry published',
  'entry.unpublished': 'Entry unpublished',
};

export interface OutboundChannelConfig {
  name: string;
  type: NotificationChannelType;
  webhookUrl: string;
  events: OutboundNotificationEvent[];
  enabled?: boolean;
}

export const MAX_NOTIFICATION_CHANNELS = 20;

export function outboundChannelProblem(cfg: Partial<OutboundChannelConfig>): string | null {
  const name = typeof cfg.name === 'string' ? cfg.name.trim() : '';
  if (!name) return 'Enter a channel name';
  if (name.length > 100) return 'Channel name can be at most 100 characters';
  if (!cfg.type || !(NOTIFICATION_CHANNEL_TYPES as readonly string[]).includes(cfg.type)) {
    return 'Choose Slack or Microsoft Teams';
  }
  const url = typeof cfg.webhookUrl === 'string' ? cfg.webhookUrl.trim() : '';
  if (!/^https?:\/\/[^\s<>"']+$/i.test(url)) return 'Enter a valid http:// or https:// webhook URL';
  if (!Array.isArray(cfg.events) || cfg.events.length === 0) return 'Choose at least one event';
  if (cfg.events.some(e => !(OUTBOUND_NOTIFICATION_EVENTS as readonly string[]).includes(e))) {
    return 'Unknown notification event';
  }
  return null;
}
