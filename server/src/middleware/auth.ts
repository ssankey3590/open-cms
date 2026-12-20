import type { NextFunction, Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import { collections } from '../db/mongo';
import { checkCsrfToken } from '../http/csrf';
import { HttpError, forbidden } from '../http/errors';
import { TOKEN_COOKIE, verifyToken } from '../services/authTokens';
import { isPersonalToken, personalTokenOwner } from '../services/personalTokens';
import { activeSession } from '../services/sessions';

// Loads the user on every request so deactivation and org-role changes take
// effect immediately rather than when the 7-day token expires. The cookie's
// session is checked too, so it can be ended at any time (services/sessions.ts).
// Scripts and assistants send a personal access token instead of the cookie
// (Authorization: Bearer gpat_…); it acts as its owner, checked the same way.
// Someone holding a temporary password from an org admin is refused everything until
// they choose their own (403 password_change_required), through a token too.
// With the cookie, a request that changes something also needs the session's CSRF token
// (403 csrf_failed, http/csrf.ts), so pages of other sites can't make changes in your name.
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  await authenticate(req);
  if (req.user!.mustChangePassword) {
    throw new HttpError(403, 'Choose a new password first: an administrator gave you a temporary one.', { code: 'password_change_required' });
  }
  next();
}

// Only for GET /auth/me and PATCH /auth/password: what still works before a temporary
// password has been replaced (signing out needs no authentication).
export async function requireAuthAllowingPasswordChange(req: Request, _res: Response, next: NextFunction) {
  await authenticate(req);
  next();
}

async function authenticate(req: Request) {
  const bearer = req.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  let userId: ObjectId | null = null;
  if (bearer) {
    if (!isPersonalToken(bearer)) throw new HttpError(401, 'Send a personal access token: Authorization: Bearer gpat_…');
    userId = await personalTokenOwner(bearer);
    if (!userId) throw new HttpError(401, 'Unknown, revoked or expired personal access token');
    req.authVia = 'token';
  } else {
    const claims = verifyToken(req.cookies?.[TOKEN_COOKIE] ?? '');
    if (claims && ObjectId.isValid(claims.userId)) {
      const session = await activeSession(claims.sessionId, new ObjectId(claims.userId));
      if (session) {
        userId = session.userId;
        req.sessionId = session._id;
      }
    }
    req.authVia = 'session';
  }
  if (!userId) throw new HttpError(401, 'Not authenticated');

  const user = await collections().users.findOne({ _id: userId });
  if (!user || !user.isActive) throw new HttpError(401, 'Not authenticated');

  req.user = {
    id: user._id, email: user.email, name: user.name, orgRole: user.orgRole,
    mustChangePassword: user.mustChangePassword === true,
    mfaEnabled: user.mfa?.enabled === true,
    preferences: user.preferences,
  };
  if (req.sessionId) checkCsrfToken(req, req.sessionId);
}

export function requireOrgAdmin(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.orgRole !== 'org_admin') throw forbidden();
  next();
}
