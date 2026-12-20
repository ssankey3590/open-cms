import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { buildOtpauthUri, COLOR_SCHEMES, ENTRY_PAGE_SIZES, ENTRY_VIEWS, MAX_PERSONAL_TOKENS, NOTIFICATION_TYPES } from '@opencms/shared';
import { collections } from '../db/mongo';
import type { PersonalTokenDoc } from '../db/schema';
import { badRequest, forbidden, HttpError, notFound } from '../http/errors';
import { parseBody, parseId } from '../http/validate';
import { requireAuth } from '../middleware/auth';
import { recordAudit, target } from '../services/audit';
import { preferencesDto } from '../services/dto';
import { TOKEN_COOKIE } from '../services/authTokens';
import { consumeRecoveryCode, generateRecoveryCodes, generateTotpSecret, verifyTotp } from '../services/mfa';
import { newPersonalToken, personalTokenDto } from '../services/personalTokens';
import { decryptSecret, encryptSecret } from '../services/secretBox';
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

// GET /api/account/mfa — current user's MFA enrollment status
router.get('/mfa', async (req: Request, res: Response) => {
  const user = await collections().users.findOne({ _id: req.user!.id });
  if (!user) throw notFound('User not found');
  res.json({
    enabled: user.mfa?.enabled === true,
    enabledAt: user.mfa?.enabledAt ?? null,
    recoveryCodesRemaining: user.mfa?.enabled ? (user.mfa.recoveryCodeHashes?.length ?? 0) : 0,
  });
});

// POST /api/account/mfa/setup — starts pending TOTP enrollment (session only)
router.post('/mfa/setup', async (req: Request, res: Response) => {
  if (req.authVia !== 'session') throw forbidden('Set up two-factor authentication while signed in to the app');
  const user = await collections().users.findOne({ _id: req.user!.id });
  if (!user) throw notFound('User not found');
  if (user.mfa?.enabled) throw badRequest('Two-factor authentication is already enabled');

  const secret = generateTotpSecret();
  await collections().users.updateOne(
    { _id: user._id },
    { $set: { 'mfa.enabled': false, 'mfa.pendingSecretEncrypted': encryptSecret(secret), 'mfa.pendingCreatedAt': new Date(), updatedAt: new Date() } },
  );
  res.json({
    secret,
    otpauthUri: buildOtpauthUri({ issuer: 'OpenCMS', accountName: user.email, secret }),
  });
});

const confirmMfaBody = z.object({ code: z.string().trim().min(1).max(32) });

// POST /api/account/mfa/confirm — verifies TOTP code, enables MFA, returns recovery codes once
router.post('/mfa/confirm', async (req: Request, res: Response) => {
  if (req.authVia !== 'session') throw forbidden('Confirm two-factor authentication while signed in to the app');
  const { code } = parseBody(confirmMfaBody, req.body);
  const user = await collections().users.findOne({ _id: req.user!.id });
  if (!user) throw notFound('User not found');
  if (user.mfa?.enabled) throw badRequest('Two-factor authentication is already enabled');
  if (!user.mfa?.pendingSecretEncrypted) throw badRequest('Start two-factor setup first');

  const secret = decryptSecret(user.mfa.pendingSecretEncrypted);
  if (!verifyTotp(secret, code)) {
    throw badRequest('Verification code is invalid. Check your authenticator app and try again.');
  }

  const { plain, hashes } = generateRecoveryCodes();
  const now = new Date();
  await collections().users.updateOne(
    { _id: user._id },
    {
      $set: {
        mfa: { enabled: true, secretEncrypted: user.mfa.pendingSecretEncrypted, recoveryCodeHashes: hashes, enabledAt: now },
        updatedAt: now,
      },
    },
  );
  await recordAudit({ actorId: user._id, action: 'user.mfa_enabled', target: target('user', user._id) });
  res.json({ enabled: true, recoveryCodes: plain });
});

const passwordAndCodeBody = z.object({
  password: z.string().min(1),
  code: z.string().trim().min(1).max(32),
});

// POST /api/account/mfa/recovery-codes — regenerates 8 recovery codes (requires password + TOTP code)
router.post('/mfa/recovery-codes', async (req: Request, res: Response) => {
  if (req.authVia !== 'session') throw forbidden('Manage two-factor authentication while signed in to the app');
  const { password, code } = parseBody(passwordAndCodeBody, req.body);
  const user = await collections().users.findOne({ _id: req.user!.id });
  if (!user) throw notFound('User not found');
  if (!user.mfa?.enabled || !user.mfa.secretEncrypted) throw badRequest('Two-factor authentication is not enabled');
  if (!(await bcrypt.compare(password, user.passwordHash))) throw new HttpError(401, 'Password is incorrect');
  if (!verifyTotp(decryptSecret(user.mfa.secretEncrypted), code)) throw new HttpError(401, 'Invalid verification code');

  const { plain, hashes } = generateRecoveryCodes();
  await collections().users.updateOne(
    { _id: user._id },
    { $set: { 'mfa.recoveryCodeHashes': hashes, updatedAt: new Date() } },
  );
  res.json({ recoveryCodes: plain });
});

// DELETE /api/account/mfa — disables MFA (requires password + TOTP or recovery code)
router.delete('/mfa', async (req: Request, res: Response) => {
  if (req.authVia !== 'session') throw forbidden('Manage two-factor authentication while signed in to the app');
  const { password, code } = parseBody(passwordAndCodeBody, req.body);
  const user = await collections().users.findOne({ _id: req.user!.id });
  if (!user) throw notFound('User not found');
  if (!user.mfa?.enabled || !user.mfa.secretEncrypted) throw badRequest('Two-factor authentication is not enabled');
  if (!(await bcrypt.compare(password, user.passwordHash))) throw new HttpError(401, 'Password is incorrect');

  const secret = decryptSecret(user.mfa.secretEncrypted);
  const ok = verifyTotp(secret, code) || consumeRecoveryCode(user.mfa.recoveryCodeHashes ?? [], code).matched;
  if (!ok) throw new HttpError(401, 'Invalid verification code');

  await collections().users.updateOne(
    { _id: user._id },
    { $unset: { mfa: '' }, $set: { updatedAt: new Date() } },
  );
  await recordAudit({ actorId: user._id, action: 'user.mfa_disabled', target: target('user', user._id) });
  res.json({ enabled: false });
});

export default router;
