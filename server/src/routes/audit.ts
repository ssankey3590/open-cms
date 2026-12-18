// Organization-wide audit log (org admins only): surfaces org-level events (user management,
// retention changes, team deletions) as well as team and project events with filtering & export.
import { Router, type Request, type Response } from 'express';
import type { Filter } from 'mongodb';
import { z } from 'zod';
import { AUDIT_SCOPES } from '@opencms/shared';
import type { AuditDoc } from '../db/schema';
import { objectIdString } from '../http/validate';
import { requireAuth, requireOrgAdmin } from '../middleware/auth';
import { auditExportQuerySchema, auditQuerySchema, exportAuditLog, queryAuditLog } from '../services/auditQuery';

const router = Router();
router.use(requireAuth, requireOrgAdmin);

const orgScopeFields = {
  scope: z.enum(AUDIT_SCOPES).default('all'),
  projectId: objectIdString.optional(),
  teamId: objectIdString.optional(),
};

const orgAuditQuery = auditQuerySchema.extend(orgScopeFields);
const orgAuditExportQuery = auditExportQuerySchema.extend(orgScopeFields);

function scopeFilter(q: { scope: (typeof AUDIT_SCOPES)[number]; projectId?: AuditDoc['projectId']; teamId?: AuditDoc['teamId'] }): Filter<AuditDoc> {
  const filter: Filter<AuditDoc> = {};
  if (q.scope === 'org') {
    filter.projectId = { $exists: false };
    filter.teamId = { $exists: false };
  } else if (q.scope === 'team') {
    filter.teamId = { $exists: true };
    filter.projectId = { $exists: false };
  } else if (q.scope === 'project') {
    filter.projectId = { $exists: true };
  }
  if (q.projectId) filter.projectId = q.projectId;
  if (q.teamId) filter.teamId = q.teamId;
  return filter;
}

// GET /api/audit — filtered, cursor-paginated organization audit log
router.get('/', async (req: Request, res: Response) => {
  const query = orgAuditQuery.parse(req.query);
  const result = await queryAuditLog(scopeFilter(query), query, { includeContext: true });
  res.json(result);
});

// GET /api/audit/export?format=csv|json — downloads filtered organization audit log
router.get('/export', async (req: Request, res: Response) => {
  const query = orgAuditExportQuery.parse(req.query);
  const exported = await exportAuditLog(scopeFilter(query), query, query.format, 'org-audit-log', { includeContext: true });
  res.set({
    'Content-Type': exported.contentType,
    'Content-Disposition': `attachment; filename="${exported.filename.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(exported.filename)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'X-Audit-Count': String(exported.count),
  }).send(exported.body);
});

export default router;
