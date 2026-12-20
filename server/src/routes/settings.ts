// Organization settings (org admins): data retention (services/retention.ts) and
// Enterprise SSO / OIDC providers (services/sso.ts).
import { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import {
  isValidSsoSlug,
  normalizeIssuer,
  ORG_ROLES,
  retentionProblem,
  SSO_DEFAULT_SCOPES,
  SSO_LIMITS,
  SSO_PRESETS,
  TEAM_ROLES,
  type RetentionSettings,
} from '@opencms/shared';
import { collections } from '../db/mongo';
import type { SsoProviderDoc } from '../db/schema';
import { badRequest, conflict, notFound } from '../http/errors';
import { objectIdString, parseBody, parseId } from '../http/validate';
import { requireAuth, requireOrgAdmin } from '../middleware/auth';
import { recordAudit, target } from '../services/audit';
import { changeRetention, retentionOverview } from '../services/retention';
import { encryptSecret } from '../services/secretBox';
import { ssoProviderDto, validateProviderUrls } from '../services/sso';

const router = Router();

router.use(requireAuth, requireOrgAdmin);

// GET /api/settings/retention — { settings, defaults, historyKeptVersions, lastRun }
router.get('/retention', async (_req: Request, res: Response) => {
  res.json(await retentionOverview());
});

// PUT /api/settings/retention — periods in days (null: forever) for any of the kinds;
// kinds left out keep theirs. Audited as retention.changed.
router.put('/retention', async (req: Request, res: Response) => {
  const problem = retentionProblem(req.body);
  if (problem) throw badRequest(problem);
  res.json(await changeRetention(req.body as Partial<RetentionSettings>, req.user!.id));
});

const groupMappingSchema = z.object({
  group: z.string().trim().min(1).max(200),
  teamId: objectIdString,
  teamRole: z.enum(TEAM_ROLES),
});

const ssoCreateBody = z.object({
  name: z.string().trim().min(1).max(SSO_LIMITS.maxName),
  slug: z.string().trim().toLowerCase().refine(isValidSsoSlug, 'Slug must use lowercase letters, digits, and hyphens'),
  preset: z.enum(SSO_PRESETS).default('oidc'),
  issuer: z.string().trim().min(1),
  clientId: z.string().trim().min(1).max(200),
  clientSecret: z.string().max(1000).optional(),
  scopes: z.string().trim().min(1).max(300).default(SSO_DEFAULT_SCOPES),
  enabled: z.boolean().default(true),
  autoProvision: z.boolean().default(false),
  defaultOrgRole: z.enum(ORG_ROLES).default('member'),
  groupClaim: z.string().trim().max(100).optional(),
  groupTeamMap: z.array(groupMappingSchema).max(SSO_LIMITS.maxGroupMappings).default([]),
  authorizationEndpoint: z.string().trim().optional(),
  tokenEndpoint: z.string().trim().optional(),
  userinfoEndpoint: z.string().trim().optional(),
});

const ssoUpdateBody = ssoCreateBody.partial();

async function checkMappedTeams(mappings: { teamId: ObjectId }[]): Promise<void> {
  if (!mappings.length) return;
  const ids = [...new Set(mappings.map(m => m.teamId.toHexString()))].map(id => new ObjectId(id));
  const count = await collections().teams.countDocuments({ _id: { $in: ids } });
  if (count !== ids.length) throw badRequest('One or more mapped teams do not exist');
}

// GET /api/settings/sso — lists all OIDC providers (secrets are never returned)
router.get('/sso', async (_req: Request, res: Response) => {
  const list = await collections().ssoProviders.find().sort({ createdAt: 1 }).toArray();
  res.json(list.map(ssoProviderDto));
});

// POST /api/settings/sso — configures a new OIDC identity provider
router.post('/sso', async (req: Request, res: Response) => {
  const body = parseBody(ssoCreateBody, req.body);
  const urlProblem = validateProviderUrls(body);
  if (urlProblem) throw badRequest(urlProblem);

  const { ssoProviders } = collections();
  if (await ssoProviders.countDocuments() >= SSO_LIMITS.maxProviders) {
    throw badRequest(`At most ${SSO_LIMITS.maxProviders} SSO providers can be configured`);
  }
  if (await ssoProviders.findOne({ slug: { $eq: body.slug } })) {
    throw conflict('An SSO provider with that slug already exists');
  }
  await checkMappedTeams(body.groupTeamMap);

  const now = new Date();
  const doc: SsoProviderDoc = {
    _id: new ObjectId(),
    name: body.name,
    slug: body.slug,
    preset: body.preset,
    issuer: normalizeIssuer(body.issuer),
    clientId: body.clientId,
    ...(body.clientSecret ? { clientSecretEncrypted: encryptSecret(body.clientSecret) } : {}),
    scopes: body.scopes,
    enabled: body.enabled,
    autoProvision: body.autoProvision,
    defaultOrgRole: body.defaultOrgRole,
    ...(body.groupClaim ? { groupClaim: body.groupClaim } : {}),
    groupTeamMap: body.groupTeamMap.map(m => ({ group: m.group, teamId: new ObjectId(m.teamId), teamRole: m.teamRole })),
    ...(body.authorizationEndpoint ? { authorizationEndpoint: body.authorizationEndpoint } : {}),
    ...(body.tokenEndpoint ? { tokenEndpoint: body.tokenEndpoint } : {}),
    ...(body.userinfoEndpoint ? { userinfoEndpoint: body.userinfoEndpoint } : {}),
    createdBy: req.user!.id,
    updatedBy: req.user!.id,
    createdAt: now,
    updatedAt: now,
  };
  await ssoProviders.insertOne(doc);
  await recordAudit({
    actorId: req.user!.id,
    action: 'sso.provider_created',
    target: target('sso_provider', doc._id),
    details: { name: doc.name, slug: doc.slug, preset: doc.preset },
  });
  res.status(201).json(ssoProviderDto(doc));
});

// PUT /api/settings/sso/:id — updates an OIDC provider (omitting clientSecret keeps existing)
router.put('/sso/:id', async (req: Request<{ id: string }>, res: Response) => {
  const id = parseId(req.params.id);
  const body = parseBody(ssoUpdateBody, req.body);
  const { ssoProviders } = collections();
  const existing = await ssoProviders.findOne({ _id: id });
  if (!existing) throw notFound('SSO provider not found');

  const mergedUrls = {
    issuer: body.issuer ?? existing.issuer,
    authorizationEndpoint: body.authorizationEndpoint !== undefined ? (body.authorizationEndpoint || undefined) : existing.authorizationEndpoint,
    tokenEndpoint: body.tokenEndpoint !== undefined ? (body.tokenEndpoint || undefined) : existing.tokenEndpoint,
    userinfoEndpoint: body.userinfoEndpoint !== undefined ? (body.userinfoEndpoint || undefined) : existing.userinfoEndpoint,
  };
  const urlProblem = validateProviderUrls(mergedUrls);
  if (urlProblem) throw badRequest(urlProblem);

  if (body.slug && body.slug !== existing.slug && await ssoProviders.findOne({ slug: { $eq: body.slug } })) {
    throw conflict('An SSO provider with that slug already exists');
  }
  if (body.groupTeamMap) await checkMappedTeams(body.groupTeamMap);

  const $set: Record<string, unknown> = { updatedBy: req.user!.id, updatedAt: new Date() };
  const $unset: Record<string, ''> = {};

  if (body.name !== undefined) $set.name = body.name;
  if (body.slug !== undefined) $set.slug = body.slug;
  if (body.preset !== undefined) $set.preset = body.preset;
  if (body.issuer !== undefined) $set.issuer = normalizeIssuer(body.issuer);
  if (body.clientId !== undefined) $set.clientId = body.clientId;
  if (body.scopes !== undefined) $set.scopes = body.scopes;
  if (body.enabled !== undefined) $set.enabled = body.enabled;
  if (body.autoProvision !== undefined) $set.autoProvision = body.autoProvision;
  if (body.defaultOrgRole !== undefined) $set.defaultOrgRole = body.defaultOrgRole;
  if (body.groupTeamMap !== undefined) {
    $set.groupTeamMap = body.groupTeamMap.map(m => ({ group: m.group, teamId: new ObjectId(m.teamId), teamRole: m.teamRole }));
  }
  if (body.clientSecret !== undefined) {
    if (body.clientSecret === '') $unset.clientSecretEncrypted = '';
    else $set.clientSecretEncrypted = encryptSecret(body.clientSecret);
  }
  for (const field of ['groupClaim', 'authorizationEndpoint', 'tokenEndpoint', 'userinfoEndpoint'] as const) {
    if (body[field] !== undefined) {
      if (body[field] === '') $unset[field] = '';
      else $set[field] = body[field];
    }
  }

  const updated = await ssoProviders.findOneAndUpdate(
    { _id: id },
    { $set, ...(Object.keys($unset).length ? { $unset } : {}) },
    { returnDocument: 'after' },
  );
  if (!updated) throw notFound('SSO provider not found');
  await recordAudit({
    actorId: req.user!.id,
    action: 'sso.provider_updated',
    target: target('sso_provider', id),
    details: { name: updated.name, slug: updated.slug, preset: updated.preset },
  });
  res.json(ssoProviderDto(updated));
});

// DELETE /api/settings/sso/:id — removes an OIDC provider
router.delete('/sso/:id', async (req: Request<{ id: string }>, res: Response) => {
  const id = parseId(req.params.id);
  const deleted = await collections().ssoProviders.findOneAndDelete({ _id: id });
  if (!deleted) throw notFound('SSO provider not found');
  await collections().ssoStates.deleteMany({ providerId: id });
  await recordAudit({
    actorId: req.user!.id,
    action: 'sso.provider_deleted',
    target: target('sso_provider', id),
    details: { name: deleted.name, slug: deleted.slug },
  });
  res.status(204).send();
});

export default router;
