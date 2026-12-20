import type { ObjectId } from 'mongodb';
import type { OrgRole, TeamRole } from '@opencms/shared';
import type { ProjectDoc, TeamDoc, UserDoc } from '../db/schema';
import type { ProjectAccess } from '../services/access';

declare global {
  namespace Express {
    interface Request {
      // Set by requireAuth (loaded from the database on every request).
      user?: { id: ObjectId; email: string; name: string; orgRole: OrgRole; mustChangePassword?: boolean; mfaEnabled?: boolean; preferences?: UserDoc['preferences'] };
      // How the request was authenticated: the sign-in cookie, or a personal access token.
      authVia?: 'session' | 'token';
      // The signed-in session the cookie names (services/sessions.ts); unset for tokens.
      sessionId?: ObjectId;
      // Set by loadTeam. teamRole is the effective role: org admins act as team admins.
      team?: TeamDoc;
      teamRole?: TeamRole;
      // Set by loadProject.
      project?: ProjectDoc;
      access?: ProjectAccess;
      // Set by the Delivery API's token check (routes/delivery.ts).
      delivery?: { projectId: ObjectId; environment: string; tokenId: ObjectId; createdBy: ObjectId };
    }
  }
}
