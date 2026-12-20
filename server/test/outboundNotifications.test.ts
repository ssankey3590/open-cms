import http from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { collections } from '../src/db/mongo';
import { forProject } from '../src/db/projectScope';
import { setEmailTransport, type EmailMessage } from '../src/services/email';
import { runDueJobs } from '../src/services/jobs';
import { notify } from '../src/services/notifications';
import { api, cookieFor, createProject, createTeam, createUser, PASSWORD } from './helpers';

describe('outbound notifications, SMTP password reset, rich text embeds & showWhen', () => {
  const sentEmails: EmailMessage[] = [];
  let webhookServer: http.Server;
  let webhookPort = 0;
  const receivedHooks: { path: string; body: Record<string, unknown> }[] = [];

  beforeAll(async () => {
    process.env.WEBHOOK_ALLOW_PRIVATE_URLS = 'true';
    webhookServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        try {
          receivedHooks.push({ path: req.url ?? '/', body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
        } catch {
          receivedHooks.push({ path: req.url ?? '/', body: {} });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>(resolve => webhookServer.listen(0, '127.0.0.1', () => {
      webhookPort = (webhookServer.address() as { port: number }).port;
      resolve();
    }));
  });

  afterEach(() => {
    sentEmails.length = 0;
    receivedHooks.length = 0;
    setEmailTransport(null);
    process.env.WEBHOOK_ALLOW_PRIVATE_URLS = 'true';
  });

  afterAll(async () => {
    await new Promise<void>(resolve => webhookServer.close(() => resolve()));
  });

  it('supports self-service password reset without enumerating users and ends existing sessions', async () => {
    setEmailTransport(async msg => { sentEmails.push(msg); });
    const user = await createUser({ email: 'alice@example.com', name: 'Alice' });
    const oldCookie = await cookieFor(user);

    // Unknown email still returns 200 { ok: true } and sends no email
    const unknownRes = await api().post('/api/auth/forgot-password').send({ email: 'nobody@example.com' }).expect(200);
    expect(unknownRes.body).toEqual({ ok: true });
    expect(sentEmails).toHaveLength(0);

    // Known email returns 200 { ok: true } and sends a reset link containing a token
    await api().post('/api/auth/forgot-password').send({ email: 'alice@example.com' }).expect(200);
    expect(sentEmails).toHaveLength(1);
    const match = sentEmails[0]!.text.match(/token=([A-Za-z0-9_-]+)/);
    expect(match).not.toBeNull();
    const token = match![1]!;

    // Weak password is rejected
    await api().post('/api/auth/reset-password').send({ token, password: 'short' }).expect(400);

    // Valid reset updates password, ends old sessions, and audits
    const newPassword = 'New-Strong-Password-9!';
    await api().post('/api/auth/reset-password').send({ token, password: newPassword }).expect(200);

    // Old session is revoked
    await api().get('/api/auth/me').set('Cookie', oldCookie).expect(401);

    // Reusing the same token fails
    await api().post('/api/auth/reset-password').send({ token, password: 'Another-Strong-Password-8!' }).expect(400);

    // Logging in with the new password works
    await api().post('/api/auth/login').send({ email: 'alice@example.com', password: newPassword }).expect(200);
    await api().post('/api/auth/login').send({ email: 'alice@example.com', password: PASSWORD }).expect(401);

    const audit = await collections().auditLog.findOne({ action: 'user.password_reset_self', actorId: user._id });
    expect(audit).not.toBeNull();
  });

  it('sends optional email notifications on Notifier flush unless user opted out', async () => {
    setEmailTransport(async msg => { sentEmails.push(msg); });
    const recipient = await createUser({ email: 'bob@example.com', name: 'Bob' });
    const actor = await createUser({ email: 'carol@example.com', name: 'Carol' });
    const team = await createTeam([[recipient, 'member'], [actor, 'team_owner']]);
    const project = await createProject(team._id, [[recipient, 'editor'], [actor, 'owner']]);

    await notify({
      userId: recipient._id,
      type: 'added_to_project',
      projectId: project._id,
      entryIds: [],
      title: project.name,
      actorId: actor._id,
    });
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]!.to).toBe('bob@example.com');

    // Opt out of email notifications
    sentEmails.length = 0;
    const cookie = await cookieFor(recipient);
    await api().patch('/api/account/preferences').set('Cookie', cookie).send({ emailNotifications: false }).expect(200);

    await notify({
      userId: recipient._id,
      type: 'added_to_project',
      projectId: project._id,
      entryIds: [],
      title: project.name,
      actorId: actor._id,
    });
    expect(sentEmails).toHaveLength(0);
  });

  it('manages Slack & Teams notification channels with SSRF checks, test send, and job delivery', async () => {
    const owner = await createUser({ email: 'owner@example.com', name: 'Owner' });
    const team = await createTeam([[owner, 'team_owner']]);
    const project = await createProject(team._id, [[owner, 'owner']]);
    const cookie = await cookieFor(owner);

    // SSRF check rejects private addresses when WEBHOOK_ALLOW_PRIVATE_URLS is not true
    process.env.WEBHOOK_ALLOW_PRIVATE_URLS = 'false';
    await api()
      .post(`/api/projects/${project._id}/notification-channels`)
      .set('Cookie', cookie)
      .send({ name: 'Private Slack', type: 'slack', webhookUrl: `http://127.0.0.1:${webhookPort}/slack`, events: ['review_requested'] })
      .expect(400);
    process.env.WEBHOOK_ALLOW_PRIVATE_URLS = 'true';

    // Create Slack and Teams channels
    const slackRes = await api()
      .post(`/api/projects/${project._id}/notification-channels`)
      .set('Cookie', cookie)
      .send({ name: 'Editorial Slack', type: 'slack', webhookUrl: `http://127.0.0.1:${webhookPort}/slack`, events: ['review_requested', 'entry.published'] })
      .expect(201);
    expect(slackRes.body.type).toBe('slack');
    expect(slackRes.body.enabled).toBe(true);

    const teamsRes = await api()
      .post(`/api/projects/${project._id}/notification-channels`)
      .set('Cookie', cookie)
      .send({ name: 'Ops Teams', type: 'teams', webhookUrl: `http://127.0.0.1:${webhookPort}/teams`, events: ['review_requested'] })
      .expect(201);

    // List channels
    const listRes = await api().get(`/api/projects/${project._id}/notification-channels`).set('Cookie', cookie).expect(200);
    expect(listRes.body).toHaveLength(2);

    // Test Slack channel
    const testRes = await api()
      .post(`/api/projects/${project._id}/notification-channels/${slackRes.body.id}/test`)
      .set('Cookie', cookie)
      .expect(200);
    expect(testRes.body.ok).toBe(true);
    expect(receivedHooks).toHaveLength(1);
    expect(receivedHooks[0]!.path).toBe('/slack');
    expect(Array.isArray(receivedHooks[0]!.body.blocks)).toBe(true);

    // Trigger notification and run background jobs
    receivedHooks.length = 0;
    const editor = await createUser({ email: 'editor@example.com', name: 'Editor' });
    await notify({
      userId: owner._id,
      type: 'review_requested',
      projectId: project._id,
      entryIds: [],
      title: 'Launch Post',
      actorId: editor._id,
    });
    await runDueJobs();
    expect(receivedHooks).toHaveLength(2);
    expect(receivedHooks.some(h => h.path === '/slack' && Array.isArray(h.body.blocks))).toBe(true);
    expect(receivedHooks.some(h => h.path === '/teams' && h.body['@type'] === 'MessageCard')).toBe(true);

    // Toggle and delete
    await api()
      .patch(`/api/projects/${project._id}/notification-channels/${teamsRes.body.id}`)
      .set('Cookie', cookie)
      .send({ enabled: false })
      .expect(200);
    await api()
      .delete(`/api/projects/${project._id}/notification-channels/${teamsRes.body.id}`)
      .set('Cookie', cookie)
      .expect(204);
    expect(await forProject(project._id).notificationChannels.countDocuments()).toBe(1);
  });

  it('validates embeddedEntry references in rich text and enriches them on delivery, and enforces showWhen conditional required fields', async () => {
    const owner = await createUser({ email: 'rt-owner@example.com', name: 'Owner' });
    const team = await createTeam([[owner, 'team_owner']]);
    const project = await createProject(team._id, [[owner, 'owner']]);
    const cookie = await cookieFor(owner);

    // Create author content type & entry
    await api()
      .post(`/api/projects/${project._id}/content-types`)
      .set('Cookie', cookie)
      .send({
        uid: 'author',
        title: 'Author',
        titleField: 'name',
        schema: [{ uid: 'name', displayName: 'Name', type: 'text', required: true }],
      })
      .expect(201);
    const authorRes = await api()
      .post(`/api/projects/${project._id}/entries`)
      .set('Cookie', cookie)
      .send({ contentType: 'author', fields: { name: 'Grace Hopper' } })
      .expect(201);
    const authorId = authorRes.body.id as string;

    // Create article content type with rich text and showWhen field
    await api()
      .post(`/api/projects/${project._id}/content-types`)
      .set('Cookie', cookie)
      .send({
        uid: 'article',
        title: 'Article',
        titleField: 'title',
        schema: [
          { uid: 'title', displayName: 'Title', type: 'text', required: true },
          { uid: 'kind', displayName: 'Kind', type: 'select', options: { choices: [{ value: 'text', label: 'Text' }, { value: 'video', label: 'Video' }] } },
          { uid: 'video_url', displayName: 'Video URL', type: 'text', required: true, showWhen: { field: 'kind', operator: 'equals', value: 'video' } },
          { uid: 'body', displayName: 'Body', type: 'rich_text' },
        ],
      })
      .expect(201);

    // Missing embeddedEntry target is rejected
    await api()
      .post(`/api/projects/${project._id}/entries`)
      .set('Cookie', cookie)
      .send({
        contentType: 'article',
        fields: {
          title: 'Bad Embed',
          kind: 'text',
          body: { type: 'doc', content: [{ type: 'embeddedEntry', attrs: { entryId: 'f'.repeat(24) } }] },
        },
      })
      .expect(400);

    // Valid embeddedEntry succeeds, and hidden required video_url does not block approval/publish
    const articleRes = await api()
      .post(`/api/projects/${project._id}/entries`)
      .set('Cookie', cookie)
      .send({
        contentType: 'article',
        fields: {
          title: 'Good Embed',
          kind: 'text',
          body: {
            type: 'doc',
            content: [
              { type: 'codeBlock', attrs: { language: 'js' }, content: [{ type: 'text', text: 'console.log(1);' }] },
              { type: 'embeddedEntry', attrs: { entryId: authorId } },
            ],
          },
        },
      })
      .expect(201);
    const articleId = articleRes.body.id as string;

    // Submit & approve & publish (should pass even though video_url is empty because kind !== 'video')
    await api().post(`/api/projects/${project._id}/entries/${articleId}/workflow`).set('Cookie', cookie).send({ to: 'in_review', version: 1 }).expect(200);
    await api().post(`/api/projects/${project._id}/entries/${articleId}/workflow`).set('Cookie', cookie).send({ to: 'approved', version: 2 }).expect(200);
    await api().post(`/api/projects/${project._id}/entries/${articleId}/publish`).set('Cookie', cookie).send({ environments: ['production'], version: 3 }).expect(200);

    // Delivery API enriches embeddedEntry with title and contentTypeUid
    const tokenRes = await api().post(`/api/projects/${project._id}/tokens`).set('Cookie', cookie).send({ name: 'Site', environment: 'production' }).expect(201);
    const delivRes = await api()
      .get(`/v1/delivery/content-types/article/entries/${articleId}`)
      .set('Authorization', `Bearer ${tokenRes.body.token}`)
      .expect(200);
    const embedded = delivRes.body.entry.fields.body.content.find((n: { type: string }) => n.type === 'embeddedEntry');
    expect(embedded.attrs).toMatchObject({ entryId: authorId, title: 'Grace Hopper', contentTypeUid: 'author' });
  });
});
