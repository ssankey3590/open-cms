import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { ORG_ROLES, PASSWORD_RULES, TEAM_ROLES, isStrongPassword } from '@opencms/shared';
import { collections } from '../db/mongo';
import { badRequest, conflict, forbidden, notFound } from '../http/errors';
import { parseBody, parseId } from '../http/validate';
import { requireAuth, requireOrgAdmin } from '../middleware/auth';
import type { UserDoc } from '../db/schema';
import { recordAudit, target } from '../services/audit';
import { adminUserDto, userDto } from '../services/dto';
import { signInLocks, unlockSignIn } from '../services/loginThrottle';
import { endSessions } from '../services/sessions';

const router = Router();

router.use(requireAuth);

// Org admins, and team admins and owners: the people who add others to teams.
async function requireTeamManager(req: Request) {
  if (req.user!.orgRole === 'org_admin') return;
  const adminRoles = TEAM_ROLES.filter(r => r !== 'member');
  if (!(await collections().teamMembers.countDocuments({ userId: req.user!.id, teamRole: { $in: adminRoles } }, { limit: 1 }))) throw forbidden();
}

// GET /api/users/directory — the organization's active users (name and email), to pick
// people to add to a team from.
router.get('/directory', async (req: Request, res: Response) => {
  await requireTeamManager(req);
  const users = await collections().users.find({ isActive: true }).sort({ name: 1, email: 1 }).toArray();
  res.json(users.map(userDto));
});

// GET /api/users/lookup?email= — find an active user to add to a team.
router.get('/lookup', async (req: Request, res: Response) => {
  await requireTeamManager(req);

  const email = z.string().trim().toLowerCase().min(1).parse(req.query.email);
  const user = await collections().users.findOne({ email, isActive: true });
  if (!user) throw notFound('No active user with that email');
  res.json(userDto(user));
});

router.use(requireOrgAdmin);

// Users as org admins see them, with any sign-in pause.
async function adminUsers(users: UserDoc[]) {
  const locks = await signInLocks(users.map(u => u.email));
  return users.map(u => adminUserDto(u, locks.get(u.email) ?? null));
}

// GET /api/users
router.get('/', async (_req: Request, res: Response) => {
  const users = await collections().users.find().sort({ createdAt: 1 }).toArray();
  res.json(await adminUsers(users));
});

// DELETE /api/users/:userId/sign-in-lock — lets someone sign in again at once after too
// many wrong passwords (services/loginThrottle.ts); returns the user.
router.delete('/:userId/sign-in-lock', async (req: Request<{ userId: string }>, res: Response) => {
  const user = await collections().users.findOne({ _id: parseId(req.params.userId) });
  if (!user) throw notFound('User not found');
  await unlockSignIn(user.email);
  await recordAudit({ actorId: req.user!.id, action: 'user.sign_in_unlocked', target: target('user', user._id) });
  res.json(adminUserDto(user));
});

// DELETE /api/users/:userId/sessions — signs someone out everywhere (services/sessions.ts);
// their personal access tokens keep working. Returns how many sessions ended.
router.delete('/:userId/sessions', async (req: Request<{ userId: string }>, res: Response) => {
  const user = await collections().users.findOne({ _id: parseId(req.params.userId) });
  if (!user) throw notFound('User not found');
  const ended = await endSessions(user._id);
  await recordAudit({ actorId: req.user!.id, action: 'user.signed_out_everywhere', target: target('user', user._id), details: { sessions: ended } });
  res.json({ ended });
});

// DELETE /api/users/:userId/mfa — org admin resets two-factor authentication for a locked-out user.
router.delete('/:userId/mfa', async (req: Request<{ userId: string }>, res: Response) => {
  const id = parseId(req.params.userId);
  const updated = await collections().users.findOneAndUpdate(
    { _id: id },
    { $unset: { mfa: '' }, $set: { updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!updated) throw notFound('User not found');
  await recordAudit({ actorId: req.user!.id, action: 'user.mfa_reset', target: target('user', id) });
  res.json((await adminUsers([updated]))[0]);
});

const resetBody = z.object({ password: z.string() });

// POST /api/users/:userId/password — gives someone a temporary password (not yourself:
// change your own under Settings). They must choose their own on next sign-in; it ends
// their sessions and any sign-in pause, and is audited (without the password).
router.post('/:userId/password', async (req: Request<{ userId: string }>, res: Response) => {
  const id = parseId(req.params.userId);
  const { password } = parseBody(resetBody, req.body);
  if (!(await collections().users.findOne({ _id: id }))) throw notFound('User not found');
  if (id.equals(req.user!.id)) throw badRequest('You cannot reset your own password. Change it under Settings.');
  if (!isStrongPassword(password)) throw badRequest(PASSWORD_RULES);

  const updated = await collections().users.findOneAndUpdate(
    { _id: id },
    { $set: { passwordHash: await bcrypt.hash(password, 12), mustChangePassword: true, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!updated) throw notFound('User not found');
  const endedSessions = await endSessions(id);
  await unlockSignIn(updated.email);
  await recordAudit({ actorId: req.user!.id, action: 'user.password_reset', target: target('user', id), details: { sessions: endedSessions } });
  res.json({ ...adminUserDto(updated), endedSessions });
});

const createBody = z.object({
  email: z.email().trim().toLowerCase(),
  name: z.string().trim().min(1).max(120),
  password: z.string(),
  orgRole: z.enum(ORG_ROLES).default('member'),
});

// POST /api/users
router.post('/', async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  if (!isStrongPassword(body.password)) throw badRequest(PASSWORD_RULES);

  const { users } = collections();
  if (await users.findOne({ email: body.email })) throw conflict('Email already in use');

  const now = new Date();
  const doc = {
    _id: new ObjectId(),
    email: body.email,
    name: body.name,
    passwordHash: await bcrypt.hash(body.password, 12),
    orgRole: body.orgRole,
    isActive: true,
    mustChangePassword: true,   // the password is a temporary one the admin passes on
    createdAt: now,
    updatedAt: now,
  };
  await users.insertOne(doc);
  res.status(201).json(adminUserDto(doc));
});

const updateBody = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  orgRole: z.enum(ORG_ROLES).optional(),
  isActive: z.boolean().optional(),
});

// PATCH /api/users/:userId — rename, change org role, (de)activate.
// Users are deactivated rather than deleted so audit history keeps its actors.
router.patch('/:userId', async (req: Request<{ userId: string }>, res: Response) => {
  const id = parseId(req.params.userId);
  const body = parseBody(updateBody, req.body);

  if (id.equals(req.user!.id) && (body.orgRole !== undefined || body.isActive !== undefined)) {
    throw badRequest('You cannot change your own role or deactivate yourself.');
  }

  const updated = await collections().users.findOneAndUpdate(
    { _id: id },
    { $set: { ...body, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!updated) throw notFound('User not found');
  if (body.isActive === false) await endSessions(id);
  res.json((await adminUsers([updated]))[0]);
});

export default router;