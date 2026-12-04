import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { PASSWORD_RULES, isStrongPassword } from '@opencms/shared';
import { collections } from '../db/mongo';
import { HttpError, badRequest } from '../http/errors';
import { parseBody } from '../http/validate';
import { requireAuth } from '../middleware/auth';
import { TOKEN_COOKIE, cookieOptions, signToken } from '../services/authTokens';
import { currentUserDto } from '../services/dto';

const router = Router();

const loginBody = z.object({
  email: z.string().trim().toLowerCase().min(1),
  password: z.string().min(1),
});

// POST /api/auth/login
router.post('/login', async (req: Request, res: Response) => {
  const { email, password } = parseBody(loginBody, req.body);

  const user = await collections().users.findOne({ email });
  // Same message for unknown email and wrong password, so emails can't be probed.
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new HttpError(401, 'Invalid credentials');
  }
  if (!user.isActive) {
    throw new HttpError(403, 'This account has been deactivated. Contact an administrator.');
  }

  res.cookie(TOKEN_COOKIE, signToken(user._id), cookieOptions());
  res.json({ user: currentUserDto(user) });
});

// POST /api/auth/logout
router.post('/logout', (_req: Request, res: Response) => {
  res.clearCookie(TOKEN_COOKIE);
  res.json({ message: 'Logged out' });
});

// GET /api/auth/me
router.get('/me', requireAuth, (req: Request, res: Response) => {
  const u = req.user!;
  res.json({ user: currentUserDto({ _id: u.id, email: u.email, name: u.name, orgRole: u.orgRole, preferences: u.preferences }) });
});

const passwordBody = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string(),
});

// PATCH /api/auth/password — change own password
router.patch('/password', requireAuth, async (req: Request, res: Response) => {
  const { currentPassword, newPassword } = parseBody(passwordBody, req.body);
  const { users } = collections();

  const user = await users.findOne({ _id: req.user!.id });
  if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new HttpError(401, 'Current password is incorrect');
  }
  if (!isStrongPassword(newPassword)) throw badRequest(PASSWORD_RULES);

  await users.updateOne(
    { _id: user._id },
    { $set: { passwordHash: await bcrypt.hash(newPassword, 12), updatedAt: new Date() } },
  );
  res.json({ message: 'Password updated successfully' });
});

export default router;