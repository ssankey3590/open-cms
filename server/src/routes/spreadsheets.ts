import express, { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { SPREADSHEET_TYPES, TABLE_LIMITS, spreadsheetFilename, tableToSpreadsheet } from '@opencms/shared';
import { badRequest } from '../http/errors';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { SPREADSHEET_LIMITS, readSpreadsheet } from '../services/spreadsheets';

// Mounted at /api/projects/:projectId/spreadsheets (after loadProject). Reads a file for
// a table field's import, and writes a table as a file for export: nothing is stored.
const router = Router({ mergeParams: true });

const canImport = requireAnyPermission('entries.create', 'entries.update.own', 'entries.update.any');
const rawBody = express.raw({ type: () => true, limit: SPREADSHEET_LIMITS.maxBytes });

// POST /spreadsheets/read — the file as the raw body, X-Filename its (URI-encoded) name
// → { sheets: [{ name, rows, hidden?, truncated? }] }
router.post('/read', canImport, rawBody, (req: Request, res: Response) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest('Send the file as the request body');
  let filename: string;
  try {
    filename = decodeURIComponent(req.get('x-filename') ?? '');
  } catch {
    throw badRequest('X-Filename must be URI-encoded');
  }
  res.json({ sheets: readSpreadsheet(req.body, filename) });
});

// A table as the browser's export sends it: within the table field limits.
const tableBody = z.object({
  header: z.array(z.string().max(TABLE_LIMITS.maxHeaderLength)).min(1).max(TABLE_LIMITS.maxColumns),
  rows: z.array(z.array(z.string().max(TABLE_LIMITS.maxCellLength)).max(TABLE_LIMITS.maxColumns)).max(TABLE_LIMITS.maxRows),
}).strict();
const writeQuery = z.object({ format: z.enum(['xlsx', 'csv']), name: z.string().trim().min(1).max(200).optional() });
// The table's JSON as the raw body (text/plain), so a big table isn't held to the app-wide
// 1 MB JSON limit; one sent as application/json arrives already parsed (up to 1 MB).
// 20 MB is far past real tables (a full 1,000 × 30 table of 600-character cells).
const tableJson = express.text({ type: () => true, limit: 20 * 1024 * 1024 });

// POST /spreadsheets/write?format=xlsx|csv&name=… — a table ({header, rows}) as the body
// → the file, as the table's "Export spreadsheet…" makes it (the same writer, from shared).
// For the Claude skills and the MCP server; name is the sheet's and the file's.
router.post('/write', requirePermission('entries.read'), tableJson, (req: Request, res: Response) => {
  const { format, name = 'Table' } = writeQuery.parse(req.query);
  let body: unknown = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      throw badRequest('Send the table as JSON: {"header": [...], "rows": [[...]]}');
    }
  }
  const table = tableBody.parse(body);
  const filename = spreadsheetFilename(name, format);
  res.set({
    'Content-Type': SPREADSHEET_TYPES[format],
    'Content-Disposition': `attachment; filename="${filename.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  }).send(Buffer.from(tableToSpreadsheet(table, format, name)));
});

export default router;
