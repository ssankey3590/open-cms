import { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { COLOR_SCHEMES, ENTRY_PAGE_SIZES, ENTRY_VIEWS, MAX_PERSONAL_TOKENS, NOTIFICATION_TYPES } from '@opencms/shared';
import { collections } from '../db/mongo';
import type { PersonalTokenDoc } from '../db/schema';
import { badRequest, forbidden, notFound } from '../http/errors';
import { parseBody, parseId } from '../http/validate';
import { requireAuth } from '../middleware/auth';
import { recordAudit, target } from '../services/audit';
import { preferencesDto } from '../services/dto';
import { TOKEN_COOKIE } from '../services/authTokens';
import { newPersonalToken, personalTokenDto } from '../services/personalTokens';
import { endSessions, sessionDto } from '../services/sessions';

// Mounted at /api/account: the signed-in person's own settings.
const router = Router();
router.use(requireAuth);

const preferencesBody = z.object({
  colorScheme: z.enum(COLOR_SCHEMES).optional(),
  entryView: z.enum(ENTRY_VIEWS).optional(),
  entryPageSize: z.literal(ENTRY_PAGE_SIZES).optional(),
  // Some kinds on or off; the others stay as they are.
  notifications: z.object(Object.fromEntries(NOTIFICATION_TYPES.map(t => [t, z.boolean().optional()]))).strict().optional(),
  emailNotifications: z.boolean().optional(),
}).strict();

// PATCH /api/account/preferences — changes some of your settings; returns all of them
router.patch('/preferences', async (req: Request, res: Response) => {
  const body = parseBody(preferencesBody, req.body);
  const { notifications, ...rest } = body;
  const set = Object.fromEntries([
    ...Object.entries(rest).map(([k, v]) => [`preferences.${k}`, v]),
    ...Object.entries(notifications ?? {}).map(([k, v]) => [`preferences.notifications.${k}`, v]),
  ]);
  const user = await collections().users.findOneAndUpdate(
    { _id: req.user!.id },
    { $set: { ...set, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!user) throw notFound('User not found');
  res.json(preferencesDto(user.preferences));
});

// GET /api/account/sessions — where you're signed in, newest first; `current` marks the
// session making this request (none through a personal access token).
router.get('/sessions', async (req: Request, res: Response) => {
  const list = await collections().sessions.find({ userId: req.user!.id, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1, _id: -1 }).toArray();
  res.json(list.map(s => sessionDto(s, req.sessionId)));
});

// DELETE /api/account/sessions?others=true — signs you out everywhere else: every session
// but this one (through a personal access token, every session). Returns how many ended.
router.delete('/sessions', async (req: Request, res: Response) => {
  if (req.query.others !== 'true') throw badRequest('Add ?others=true to end all your other sessions');
  res.json({ ended: await endSessions(req.user!.id, req.sessionId) });
});

// DELETE /api/account/sessions/:id — ends one of your sessions (this one signs you out)
router.delete('/sessions/:id', async (req: Request<{ id: string }>, res: Response) => {
  const doc = await collections().sessions.findOneAndDelete({ _id: parseId(req.params.id), userId: req.user!.id });
  if (!doc) throw notFound('Session not found');
  if (req.sessionId?.equals(doc._id)) res.clearCookie(TOKEN_COOKIE);
  res.status(204).send();
});

// GET /api/account/tokens — your personal access tokens (never the tokens themselves)
router.get('/tokens', async (req: Request, res: Response) => {
  const list = await collections().personalTokens.find({ userId: req.user!.id }).sort({ createdAt: -1 }).toArray();
  res.json(list.map(personalTokenDto));
});

const createBody = z.object({
  name: z.string().trim().min(1).max(100),
  expiresInDays: z.number().int().min(1).max(365).nullable().default(null),   // null: doesn't expire
});

// POST /api/account/tokens — a new token, returned once. Only from a signed-in session:
// a token can't make more tokens, so a leaked one can't keep itself alive.
router.post('/tokens', async (req: Request, res: Response) => {
  if (req.authVia !== 'session') throw forbidden('Create personal access tokens while signed in to the app');
  const body = parseBody(createBody, req.body);
  const { personalTokens } = collections();
  if (await personalTokens.countDocuments({ userId: req.user!.id }) >= MAX_PERSONAL_TOKENS) {
    throw badRequest(`You can have at most ${MAX_PERSONAL_TOKENS} tokens. Revoke one you no longer use first.`);
  }
  const { token, hash, display } = newPersonalToken();
  const now = new Date();
  const doc: PersonalTokenDoc = {
    _id: new ObjectId(), userId: req.user!.id, name: body.name, hash, display, createdAt: now,
    ...(body.expiresInDays && { expiresAt: new Date(now.getTime() + body.expiresInDays * 86_400_000) }),
  };
  await personalTokens.insertOne(doc);
  await recordAudit({ actorId: req.user!.id, action: 'personal_token.created', target: target('personal_token', doc._id), details: { name: doc.name } });
  res.status(201).json({ ...personalTokenDto(doc), token });
});

// DELETE /api/account/tokens/:id — revokes one of your tokens at once
router.delete('/tokens/:id', async (req: Request<{ id: string }>, res: Response) => {
  const doc = await collections().personalTokens.findOneAndDelete({ _id: parseId(req.params.id), userId: req.user!.id });
  if (!doc) throw notFound('Token not found');
  await recordAudit({ actorId: req.user!.id, action: 'personal_token.revoked', target: target('personal_token', doc._id), details: { name: doc.name } });
  res.status(204).send();
});

export default router;
