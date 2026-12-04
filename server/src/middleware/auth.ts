import type { NextFunction, Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import { collections } from '../db/mongo';
import { HttpError, forbidden } from '../http/errors';
import { TOKEN_COOKIE, verifyToken } from '../services/authTokens';
import { isPersonalToken, personalTokenOwner } from '../services/personalTokens';

// Loads the user on every request so deactivation and org-role changes take
// effect immediately rather than when the 7-day token expires. Scripts and
// assistants send a personal access token instead of the cookie
// (Authorization: Bearer gpat_…); it acts as its owner, checked the same way.
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const bearer = req.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  let userId: string | null;
  if (bearer) {
    if (!isPersonalToken(bearer)) throw new HttpError(401, 'Send a personal access token: Authorization: Bearer gpat_…');
    userId = (await personalTokenOwner(bearer))?.toHexString() ?? null;
    if (!userId) throw new HttpError(401, 'Unknown, revoked or expired personal access token');
    req.authVia = 'token';
  } else {
    userId = verifyToken(req.cookies?.[TOKEN_COOKIE] ?? '');
    req.authVia = 'session';
  }
  if (!userId || !ObjectId.isValid(userId)) throw new HttpError(401, 'Not authenticated');

  const user = await collections().users.findOne({ _id: new ObjectId(userId) });
  if (!user || !user.isActive) throw new HttpError(401, 'Not authenticated');

  req.user = { id: user._id, email: user.email, name: user.name, orgRole: user.orgRole, preferences: user.preferences };
  next();
}

export function requireOrgAdmin(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.orgRole !== 'org_admin') throw forbidden();
  next();
}
