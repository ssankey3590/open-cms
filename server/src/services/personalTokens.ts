// Personal access tokens: for scripts and assistants (such as Claude) to use the
// management API as a person, without the browser's sign-in cookie. A token acts as
// its owner, with exactly their permissions, which are checked on every request as
// for a signed-in user. Only a hash is stored; the token is shown once.
import { createHash, randomBytes } from 'node:crypto';
import type { ObjectId } from 'mongodb';
import { PERSONAL_TOKEN_PREFIX } from '@opencms/shared';
import { collections } from '../db/mongo';
import type { PersonalTokenDoc } from '../db/schema';

const DISPLAY_LENGTH = 12;
export const hashPersonalToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const isPersonalToken = (token: string) => token.startsWith(PERSONAL_TOKEN_PREFIX);

export function newPersonalToken(): { token: string; hash: string; display: string } {
  const token = `${PERSONAL_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  return { token, hash: hashPersonalToken(token), display: token.slice(0, DISPLAY_LENGTH) };
}

// The owner of a valid token, or null (unknown, revoked or expired).
export async function personalTokenOwner(token: string): Promise<ObjectId | null> {
  const doc = await collections().personalTokens.findOne({ hash: hashPersonalToken(token) });
  if (!doc || (doc.expiresAt && doc.expiresAt < new Date())) return null;
  // Record use at most once a minute, not on every request.
  if (!doc.lastUsedAt || Date.now() - doc.lastUsedAt.getTime() > 60_000) {
    await collections().personalTokens.updateOne({ _id: doc._id }, { $set: { lastUsedAt: new Date() } });
  }
  return doc.userId;
}

export const personalTokenDto = (t: PersonalTokenDoc) => ({
  id: t._id.toHexString(),
  name: t.name,
  display: `${t.display}…`,
  createdAt: t.createdAt,
  lastUsedAt: t.lastUsedAt ?? null,
  expiresAt: t.expiresAt ?? null,
});
