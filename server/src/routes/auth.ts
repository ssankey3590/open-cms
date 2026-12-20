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
import { consumeRecoveryCode, signMfaChallenge, verifyMfaChallenge, verifyTotp } from '../services/mfa';
import { decryptSecret } from '../services/secretBox';
import { createSession, endSessions } from '../services/sessions';
import { completeSsoLogin, publicSsoProviderDto, startSsoLogin } from '../services/sso';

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

  const user = await collections().users.findOne({ email: { $eq: email } });
  // Same message for unknown email and wrong password, so emails can't be probed.
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    await recordSignInFailure(email, ip);
    throw new HttpError(401, 'Invalid credentials');
  }
  if (!user.isActive) {
    throw new HttpError(403, 'This account has been deactivated. Contact an administrator.');
  }

  // Two-step sign-in when TOTP MFA is enabled on the account.
  if (user.mfa?.enabled && user.mfa.secretEncrypted) {
    res.json({ mfaRequired: true, challengeToken: signMfaChallenge(user._id) });
    return;
  }

  await clearSignInFailures(email, ip);
  const session = await createSession(user._id, { userAgent: req.get('user-agent'), ip });
  res.cookie(TOKEN_COOKIE, signToken(user._id, session._id), cookieOptions());
  setCsrfCookie(res, session._id);
  res.json({ user: currentUserDto(user) });
});

const mfaVerifyBody = z.object({
  challengeToken: z.string().min(1),
  code: z.string().trim().min(1).max(32),
});

// POST /api/auth/mfa/verify — completes two-step sign-in with a TOTP or single-use recovery code.
router.post('/mfa/verify', async (req: Request, res: Response) => {
  const { challengeToken, code } = parseBody(mfaVerifyBody, req.body);
  const userIdStr = verifyMfaChallenge(challengeToken);
  if (!userIdStr || !ObjectId.isValid(userIdStr)) {
    throw new HttpError(401, 'Sign-in verification expired. Please sign in again.', { code: 'mfa_challenge_expired' });
  }

  const user = await collections().users.findOne({ _id: new ObjectId(userIdStr) });
  if (!user || !user.isActive || !user.mfa?.enabled || !user.mfa.secretEncrypted) {
    throw new HttpError(401, 'Sign-in verification expired. Please sign in again.', { code: 'mfa_challenge_expired' });
  }

  const ip = req.ip ?? '';
  const wait = await signInWait(user.email, ip);
  if (wait) {
    res.set('Retry-After', String(wait));
    throw new HttpError(429, waitMessage(wait), { code: 'too_many_attempts', retryAfter: wait });
  }

  const secret = decryptSecret(user.mfa.secretEncrypted);
  let usedRecoveryCode = false;
  let verified = verifyTotp(secret, code);

  if (!verified && user.mfa.recoveryCodeHashes?.length) {
    const consumed = consumeRecoveryCode(user.mfa.recoveryCodeHashes, code);
    if (consumed.matched) {
      verified = true;
      usedRecoveryCode = true;
      await collections().users.updateOne(
        { _id: user._id },
        { $set: { 'mfa.recoveryCodeHashes': consumed.remaining, updatedAt: new Date() } },
      );
    }
  }

  if (!verified) {
    await recordSignInFailure(user.email, ip);
    throw new HttpError(401, 'Invalid verification code', { code: 'invalid_mfa_code' });
  }

  await clearSignInFailures(user.email, ip);
  const session = await createSession(user._id, { userAgent: req.get('user-agent'), ip });
  res.cookie(TOKEN_COOKIE, signToken(user._id, session._id), cookieOptions());
  setCsrfCookie(res, session._id);
  res.json({ user: currentUserDto(user), usedRecoveryCode });
});

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

function ssoCallbackUrl(req: Request, slug: string): string {
  const base = stripTrailingSlashes(process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`);
  return `${base}/api/auth/sso/${encodeURIComponent(slug)}/callback`;
}

// GET /api/auth/sso/providers — enabled OIDC providers for the login page.
router.get('/sso/providers', async (_req: Request, res: Response) => {
  const list = await collections().ssoProviders.find({ enabled: true }).sort({ name: 1 }).toArray();
  res.json(list.map(publicSsoProviderDto));
});

// GET /api/auth/sso/:slug/start — initiates PKCE OIDC authorization redirect.
router.get('/sso/:slug/start', async (req: Request<{ slug: string }>, res: Response) => {
  const returnTo = typeof req.query.returnTo === 'string' ? req.query.returnTo : undefined;
  const authorizeUrl = await startSsoLogin(req.params.slug, ssoCallbackUrl(req, req.params.slug), returnTo);
  res.redirect(302, authorizeUrl);
});

// GET /api/auth/sso/:slug/callback — exchanges code, provisions/links user, sets session cookies.
router.get('/sso/:slug/callback', async (req: Request<{ slug: string }>, res: Response) => {
  const code = typeof req.query.code === 'string' ? req.query.code : undefined;
  const state = typeof req.query.state === 'string' ? req.query.state : undefined;
  const error = typeof req.query.error === 'string' ? req.query.error : undefined;
  try {
    const result = await completeSsoLogin(
      req.params.slug,
      { code, state, error },
      ssoCallbackUrl(req, req.params.slug),
      { userAgent: req.get('user-agent'), ip: req.ip ?? '' },
    );
    res.cookie(TOKEN_COOKIE, signToken(result.user._id, result.sessionId), cookieOptions());
    setCsrfCookie(res, result.sessionId);
    res.redirect(302, result.returnTo);
  } catch (err) {
    if (req.get('accept')?.includes('application/json') && !req.get('accept')?.includes('text/html')) {
      throw err;
    }
    const msg = err instanceof HttpError ? err.message : 'SSO sign-in failed';
    res.redirect(302, `/login?ssoError=${encodeURIComponent(msg)}`);
  }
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
  res.json({ user: currentUserDto({ _id: u.id, email: u.email, name: u.name, orgRole: u.orgRole, mustChangePassword: u.mustChangePassword, mfaEnabled: u.mfaEnabled, preferences: u.preferences }) });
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
    const user = await collections().users.findOne({ email: { $eq: email }, isActive: true });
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