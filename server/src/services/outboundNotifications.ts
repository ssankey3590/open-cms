// Outbound notification channels for Slack (Block Kit) and Microsoft Teams (MessageCard).
// Reuses the webhook SSRF protection (webhookUrlProblem / safePostJson) and background job queue.
import { ObjectId } from 'mongodb';
import type { NotificationChannelType, OutboundNotificationEvent } from '@opencms/shared';
import { forProject } from '../db/projectScope';
import type { NotificationChannelDoc } from '../db/schema';
import { enqueueJob, registerJob } from './jobs';
import { safePostJson, type SendResult } from './webhooks';

const MAX_ATTEMPTS = 3;

export function formatSlackPayload(title: string, text: string, meta?: { project?: string; event?: string }): Record<string, unknown> {
  const contextParts = [meta?.project && `Project: ${meta.project}`, meta?.event && `Event: ${meta.event}`].filter(Boolean);
  return {
    text: `${title}: ${text}`,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: title.slice(0, 150), emoji: true } },
      { type: 'section', text: { type: 'mrkdwn', text: text.slice(0, 3000) } },
      ...(contextParts.length
        ? [{ type: 'context', elements: [{ type: 'mrkdwn', text: contextParts.join(' · ') }] }]
        : []),
    ],
  };
}

export function formatTeamsPayload(title: string, text: string, meta?: { project?: string; event?: string }): Record<string, unknown> {
  const facts = [
    ...(meta?.project ? [{ name: 'Project', value: meta.project }] : []),
    ...(meta?.event ? [{ name: 'Event', value: meta.event }] : []),
  ];
  return {
    '@type': 'MessageCard',
    '@context': 'http://schema.org/extensions',
    themeColor: '1976D2',
    summary: title.slice(0, 150),
    title: title.slice(0, 150),
    text: text.slice(0, 3000),
    ...(facts.length ? { sections: [{ facts }] } : {}),
  };
}

export function formatChannelPayload(
  type: NotificationChannelType,
  title: string,
  text: string,
  meta?: { project?: string; event?: string },
): Record<string, unknown> {
  return type === 'slack' ? formatSlackPayload(title, text, meta) : formatTeamsPayload(title, text, meta);
}

export function notificationChannelDto(doc: NotificationChannelDoc) {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    type: doc.type,
    webhookUrl: doc.webhookUrl,
    events: doc.events,
    enabled: doc.enabled,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

// Queues outbound Slack/Teams deliveries for every enabled channel in the project subscribed to `event`.
export async function dispatchNotificationChannels(
  projectId: ObjectId,
  event: OutboundNotificationEvent,
  title: string,
  text: string,
  projectName?: string,
): Promise<void> {
  try {
    const channels = await forProject(projectId).notificationChannels.find({ enabled: true, events: event }).toArray();
    for (const channel of channels) {
      await enqueueJob(
        'notification_channel',
        {
          projectId: projectId.toHexString(),
          channelId: channel._id.toHexString(),
          event,
          title,
          text,
          ...(projectName && { projectName }),
        },
        undefined,
        MAX_ATTEMPTS,
      );
    }
  } catch (err) {
    console.error('[notification-channels]', err);
  }
}

export async function sendChannelTest(
  projectId: ObjectId,
  channelId: ObjectId,
  projectName: string,
): Promise<{ ok: boolean } & SendResult> {
  const channel = await forProject(projectId).notificationChannels.findOne({ _id: channelId });
  if (!channel) return { ok: false, error: 'Notification channel not found', durationMs: 0 };
  const payload = formatChannelPayload(
    channel.type,
    'OpenCMS test notification',
    `This is a test notification for channel “${channel.name}”.`,
    { project: projectName, event: 'test' },
  );
  const result = await safePostJson(channel.webhookUrl, JSON.stringify(payload), { 'User-Agent': 'OpenCMS-Notifications' });
  const ok = result.status !== undefined && result.status >= 200 && result.status < 300;
  return { ok, ...result };
}

registerJob('notification_channel', {
  run: async payload => {
    const projectId = new ObjectId(String(payload.projectId));
    const channelId = new ObjectId(String(payload.channelId));
    const channel = await forProject(projectId).notificationChannels.findOne({ _id: channelId });
    if (!channel || !channel.enabled) return;
    const body = JSON.stringify(
      formatChannelPayload(
        channel.type,
        String(payload.title ?? 'OpenCMS notification'),
        String(payload.text ?? ''),
        {
          project: typeof payload.projectName === 'string' ? payload.projectName : undefined,
          event: typeof payload.event === 'string' ? payload.event : undefined,
        },
      ),
    );
    const result = await safePostJson(channel.webhookUrl, body, { 'User-Agent': 'OpenCMS-Notifications' });
    const ok = result.status !== undefined && result.status >= 200 && result.status < 300;
    if (!ok) throw new Error(result.error ?? `HTTP ${result.status}`);
  },
});
