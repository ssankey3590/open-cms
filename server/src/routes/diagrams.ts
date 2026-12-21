import path from 'node:path';
import express, { Router, type Request, type Response } from 'express';
import { DIAGRAM_ID_PATTERN, DIAGRAM_LIMITS, diagramXmlProblem } from '@opencms/shared';
import { collections } from '../db/mongo';
import { forProject } from '../db/projectScope';
import { badRequest, notFound } from '../http/errors';
import { publicDiagramRateLimit } from '../http/rateLimit';
import { parseId } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { DiagramRenderError, diagramImages, diagramPng, ensureRender, publicDiagramUrl, validDiagramSignature } from '../services/diagrams';

// Mounted at /api/projects/:projectId/diagrams (after loadProject). The entry editor
// renders a diagram here when it's saved in draw.io or imported, to show it at once;
// saving the entry attaches the same render.
const router = Router({ mergeParams: true });

const canEdit = requireAnyPermission('entries.create', 'entries.update.own', 'entries.update.any');
// UTF-8 takes up to 4 bytes a character.
const xmlBody = express.text({ type: () => true, limit: DIAGRAM_LIMITS.maxXmlLength * 4 });

// POST /diagrams — the draw.io XML as the raw body → { id, width, height, url }
router.post('/', canEdit, xmlBody, async (req: Request, res: Response) => {
  const xml = typeof req.body === 'string' ? req.body : '';
  const problem = diagramXmlProblem(xml);
  if (problem) throw badRequest(problem);
  const repos = forProject(req.project!._id);
  try {
    const r = await ensureRender(repos, xml);
    res.json({ ...r, url: publicDiagramUrl(req.project!._id, r.id) });
  } catch (err) {
    if (err instanceof DiagramRenderError) throw badRequest(err.message);
    throw err;
  }
});

// GET /diagrams?ids=a,b — renders this project has, by id → { [id]: { url, width, height } }
router.get('/', requirePermission('entries.read'), async (req: Request, res: Response) => {
  res.json(await diagramImages(forProject(req.project!._id), String(req.query.ids ?? '').split(',').slice(0, 200)));
});

export default router;

// Mounted at /v1/diagrams: a render's PNG, at a signed URL anyone can load (see
// publicDiagramUrl). The URL names the diagram's content, so it can be cached forever.
export const publicDiagrams = Router();

publicDiagrams.use(publicDiagramRateLimit);

publicDiagrams.get('/:projectId/:id/:file', async (req: Request<{ projectId: string; id: string; file: string }>, res: Response) => {
  const sig = req.params.file.replace(/\.png$/, '');
  if (!DIAGRAM_ID_PATTERN.test(req.params.id) || !validDiagramSignature(req.params.projectId, req.params.id, sig)) throw notFound('Diagram not found');
  const project = await collections().projects.findOne({ _id: parseId(req.params.projectId, 'Diagram') }, { projection: { _id: 1 } });
  const png = project && await diagramPng(forProject(project._id), req.params.id);
  if (!png) throw notFound('Diagram not found');
  res.set({
    'Content-Type': 'image/png',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
  }).send(png);
});

// Mounted at /drawio: the draw.io editor's files, for the entry editor's frame. The frame
// is sandboxed without allow-same-origin (draw.io can't reach the app's cookies or
// pages), so its own requests for these files are cross-origin: they're public and
// static, and allowed from anywhere. The CSP keeps draw.io to these files (no calls to
// diagrams.net or anywhere else) and lets only this app frame it.
export function drawioFiles(dir: string) {
  return express.static(path.resolve(dir), {
    index: false,
    fallthrough: false,
    maxAge: '1d',
    setHeaders: res => {
      res.set({
        'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': [
          "default-src 'self' data: blob:",
          "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
          "style-src 'self' 'unsafe-inline'",
          "connect-src 'self' data: blob:",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'none'",
          "frame-ancestors 'self'",
        ].join('; '),
      });
    },
  });
}
