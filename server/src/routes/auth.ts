import { createHash, randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { MemoryStore, ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { CSRF_COOKIE, PASSWORD_RULES, isStrongPassword } from '@opencms/shared';
import { collections } from '../db/mongo';
import { checkCsrfToken, setCsrfCookie } from '../http/csrf';
import { HttpError, badRequest } from '../http/errors';
import { parseBody } from '../http/validate';
import { requireAuthAllowingPasswordChange } from '../middleware/auth';
import { recordAudit, target } from '../services/audit';
import { TOKEN_COOKIE, cookieOptions, signToken, verifyToken } from '../services/authTokens';
import { currentUserDto } from '../services/dto';
import { isEmailConfigured, sendPasswordResetEmail } from '../services/email';
import { clearSignInFailures, recordSignInFailure, signInWait, unlockSignIn, waitMessage } from '../services/loginThrottle';
import { createSession, endSessions } from '../services/sessions';

const router = Router();

const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
const hashResetToken = (token: string) => createHash('sha256').update(token).digest('hex');

const forgotPasswordStore = new MemoryStore();
const forgotPasswordLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: () => Number(process.env.PASSWORD_RESET_RATE_LIMIT) || 20,
  standardHeaders: false,
  legacyHeaders: true,
  store: forgotPasswordStore,
  keyGenerator: req => `pwreset:${ipKeyGenerator(req.ip ?? 'unknown')}`,
  handler: (_req, res) => {
    res.status(429).json({ error: 'Too many password reset requests. Try again later.', details: { code: 'rate_limited' } });
  },
});

export async function resetForgotPasswordRateLimits(): Promise<void> {
  await forgotPasswordStore.resetAll();
}

const loginBody = z.object({
  email: z.string().trim().toLowerCase().min(1),
  password: z.string().min(1),
});

// POST /api/auth/login
router.post('/login', async (req: Request, res: Response) => {
  const { email, password } = parseBody(loginBody, req.body);
  const ip = req.ip ?? '';

  // Too many wrong passwords lately: refused without checking this one, and not counted
  // (services/loginThrottle.ts). Unknown emails are paused the same way.
  const wait = await signInWait(email, ip);
  if (wait) {
    res.set('Retry-After', String(wait));
    throw new HttpError(429, waitMessage(wait), { code: 'too_many_attempts', retryAfter: wait });
  }

  const user = await collections().users.findOne({ email });
  // Same message for unknown email and wrong password, so emails can't be probed.
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    await recordSignInFailure(email, ip);
    throw new HttpError(401, 'Invalid credentials');
  }
  if (!user.isActive) {
    throw new HttpError(403, 'This account has been deactivated. Contact an administrator.');
  }

  await clearSignInFailures(email, ip);
  const session = await createSession(user._id, { userAgent: req.get('user-agent'), ip });
  res.cookie(TOKEN_COOKIE, signToken(user._id, session._id), cookieOptions());
  setCsrfCookie(res, session._id);
  res.json({ user: currentUserDto(user) });
});

// POST /api/auth/logout — ends this session (services/sessions.ts) and clears the cookies.
// Needs the session's CSRF token, so another site can't sign you out (http/csrf.ts).
router.post('/logout', async (req: Request, res: Response) => {
  const claims = verifyToken(req.cookies?.[TOKEN_COOKIE] ?? '');
  if (claims && ObjectId.isValid(claims.sessionId) && ObjectId.isValid(claims.userId)) {
    checkCsrfToken(req, claims.sessionId);
    await collections().sessions.deleteOne({ _id: new ObjectId(claims.sessionId), userId: new ObjectId(claims.userId) });
  }
  res.clearCookie(TOKEN_COOKIE);
  res.clearCookie(CSRF_COOKIE);
  res.json({ message: 'Logged out' });
});

// GET /api/auth/me — the app asks on every load, which also (re)sets the CSRF cookie of a
// session signed in before there was one.
router.get('/me', requireAuthAllowingPasswordChange, (req: Request, res: Response) => {
  if (req.sessionId) setCsrfCookie(res, req.sessionId);
  const u = req.user!;
  res.json({ user: currentUserDto({ _id: u.id, email: u.email, name: u.name, orgRole: u.orgRole, mustChangePassword: u.mustChangePassword, preferences: u.preferences }) });
});

const passwordBody = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string(),
});

// PATCH /api/auth/password — change own password. Ends your other sessions (all of them
// through a personal access token, which has none of its own). Replacing a temporary
// password from an org admin clears mustChangePassword; the new one has to differ from it.
router.patch('/password', requireAuthAllowingPasswordChange, async (req: Request, res: Response) => {
  const { currentPassword, newPassword } = parseBody(passwordBody, req.body);
  const { users } = collections();

  const user = await users.findOne({ _id: req.user!.id });
  if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new HttpError(401, 'Current password is incorrect');
  }
  if (!isStrongPassword(newPassword)) throw badRequest(PASSWORD_RULES);
  if (user.mustChangePassword && newPassword === currentPassword) {
    throw badRequest('Choose a password of your own, not the temporary one.');
  }

  await users.updateOne(
    { _id: user._id },
    { $set: { passwordHash: await bcrypt.hash(newPassword, 12), updatedAt: new Date() }, $unset: { mustChangePassword: '' } },
  );
  const endedSessions = await endSessions(user._id, req.sessionId);
  res.json({ message: 'Password updated successfully', endedSessions });
});

const forgotPasswordBody = z.object({
  email: z.string().trim().toLowerCase().email(),
});

// POST /api/auth/forgot-password — sends a time-limited single-use reset link if SMTP is
// configured and the email belongs to an active account. Always answers 200 { ok: true }
// so callers cannot enumerate valid user emails.
router.post('/forgot-password', forgotPasswordLimit, async (req: Request, res: Response) => {
  const { email } = parseBody(forgotPasswordBody, req.body);
  if (isEmailConfigured()) {
    const user = await collections().users.findOne({ email, isActive: true });
    if (user) {
      const rawToken = randomBytes(32).toString('base64url');
      const now = new Date();
      const tokens = collections().passwordResetTokens;
      await tokens.deleteMany({ userId: user._id, usedAt: { $exists: false } });
      await tokens.insertOne({
        _id: new ObjectId(),
        userId: user._id,
        hash: hashResetToken(rawToken),
        expiresAt: new Date(now.getTime() + RESET_TOKEN_TTL_MS),
        createdAt: now,
      });
      await sendPasswordResetEmail(user.email, user.name, rawToken).catch(err => {
        console.error('[email] password reset failed:', err);
      });
    }
  }
  res.json({ ok: true });
});

const resetPasswordBody = z.object({
  token: z.string().trim().min(1).max(200),
  password: z.string(),
});

// POST /api/auth/reset-password — redeems a valid reset token, sets the new password,
// ends all active sessions, clears any sign-in lock, and audits the self-reset.
router.post('/reset-password', async (req: Request, res: Response) => {
  const { token, password } = parseBody(resetPasswordBody, req.body);
  if (!isStrongPassword(password)) throw badRequest(PASSWORD_RULES);

  const now = new Date();
  const record = await collections().passwordResetTokens.findOneAndUpdate(
    { hash: hashResetToken(token), usedAt: { $exists: false }, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
    { returnDocument: 'before' },
  );
  if (!record) {
    throw badRequest('This password reset link is invalid or has expired.', { code: 'invalid_reset_token' });
  }

  const user = await collections().users.findOne({ _id: record.userId, isActive: true });
  if (!user) {
    throw badRequest('This password reset link is invalid or has expired.', { code: 'invalid_reset_token' });
  }

  await collections().users.updateOne(
    { _id: user._id },
    { $set: { passwordHash: await bcrypt.hash(password, 12), updatedAt: now }, $unset: { mustChangePassword: '' } },
  );
  await endSessions(user._id);
  await unlockSignIn(user.email);
  await recordAudit({ actorId: user._id, action: 'user.password_reset_self', target: target('user', user._id) });
  res.json({ message: 'Password updated successfully' });
});

export default router;