import { ObjectId } from 'mongodb';
import { describeUserAgent } from '@opencms/shared';
import { collections } from '../db/mongo';
import type { SessionDoc } from '../db/schema';

// Signed-in browsers. Signing in starts a session; the cookie's token names it (sid), and
// requireAuth refuses the cookie once the session has ended (sign-out, "sign out of other
// sessions", a password change, deactivation, an org admin) or expired.
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;   // the cookie's and the token's lifetime too
// lastSeenAt is a hint for the list, so it's written at most this often.
export const LAST_SEEN_INTERVAL_MS = 60 * 1000;

export async function createSession(userId: ObjectId, from: { userAgent?: string; ip?: string } = {}): Promise<SessionDoc> {
  const now = new Date();
  const doc: SessionDoc = {
    _id: new ObjectId(), userId, createdAt: now, lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    // IPv4 addresses arrive IPv4-mapped (::ffff:192.0.2.1); shown as people know them.
    userAgent: (from.userAgent ?? '').slice(0, 500), ip: (from.ip ?? '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, ''),
  };
  await collections().sessions.insertOne(doc);
  return doc;
}

// The session, if it exists, belongs to that user and hasn't expired (the TTL index removes
// expired ones only about once a minute). Marks it seen.
export async function activeSession(sessionId: string, userId: ObjectId): Promise<SessionDoc | null> {
  if (!ObjectId.isValid(sessionId)) return null;
  const now = new Date();
  const session = await collections().sessions.findOne({ _id: new ObjectId(sessionId), userId, expiresAt: { $gt: now } });
  if (!session) return null;
  if (now.getTime() - session.lastSeenAt.getTime() >= LAST_SEEN_INTERVAL_MS) {
    await collections().sessions.updateOne({ _id: session._id }, { $set: { lastSeenAt: now } });
  }
  return session;
}

// Ends someone's sessions (all, or all but one); returns how many ended.
export async function endSessions(userId: ObjectId, except?: ObjectId): Promise<number> {
  const res = await collections().sessions.deleteMany({ userId, ...(except && { _id: { $ne: except } }) });
  return res.deletedCount;
}

export function sessionDto(s: SessionDoc, currentId?: ObjectId) {
  return {
    id: s._id.toHexString(),
    device: describeUserAgent(s.userAgent).label,
    userAgent: s.userAgent,
    ip: s.ip,
    current: currentId ? s._id.equals(currentId) : false,
    createdAt: s.createdAt.toISOString(),
    lastSeenAt: s.lastSeenAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
  };
}
