import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { NOTIFICATIONS_LIST_MAX } from '@opencms/shared';
import { collections } from '../db/mongo';
import { badRequest } from '../http/errors';
import { objectIdString, parseBody } from '../http/validate';
import { requireAuth } from '../middleware/auth';
import { notificationDtos, visibleNotifications } from '../services/notifications';

// Mounted at /api/notifications: the signed-in person's own notifications
// (services/notifications.ts).
const router = Router();
router.use(requireAuth);

const unread = { readAt: { $exists: false } };
// More unread ones than this still count as this many.
const COUNT_MAX = 999;

// GET /api/notifications[?unread=true] — the newest ones, newest first
router.get('/', async (req: Request, res: Response) => {
  const docs = await visibleNotifications(req.user!, req.query.unread === 'true' ? unread : {}, NOTIFICATIONS_LIST_MAX);
  res.json(await notificationDtos(docs));
});

// GET /api/notifications/count — how many are unread, for the bell's badge
router.get('/count', async (req: Request, res: Response) => {
  res.json({ unread: (await visibleNotifications(req.user!, unread, COUNT_MAX)).length });
});

const readBody = z.object({
  ids: z.array(objectIdString).max(NOTIFICATIONS_LIST_MAX).optional(),
  all: z.literal(true).optional(),
}).strict();

// POST /api/notifications/read { ids } | { all: true } — marks your own as read
router.post('/read', async (req: Request, res: Response) => {
  const body = parseBody(readBody, req.body);
  if (!body.all && !body.ids?.length) throw badRequest('Give the ids of the notifications to mark as read, or all: true');
  const result = await collections().notifications.updateMany(
    { userId: req.user!.id, ...unread, ...(body.all ? {} : { _id: { $in: body.ids! } }) },
    { $set: { readAt: new Date() } },
  );
  res.json({ marked: result.modifiedCount });
});

export default router;
