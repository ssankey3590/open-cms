// draw.io XML → PNG, with draw.io's own export page (export3.html, the one jgraph's
// export server uses) in headless Chromium, so documents show diagrams exactly as the
// editor draws them. The page needs JavaScript, so unlike PDF rendering it runs scripts,
// but only draw.io's: every request is answered from DRAWIO_DIR under a made-up origin,
// and anything else (other hosts, file:) is blocked. Nothing leaves the server.
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { HTTPRequest } from 'puppeteer';
import { DIAGRAM_LIMITS } from '@opencms/shared';
import { getBrowser } from './browser';

// Where the draw.io webapp is (its src/main/webapp, or the Docker image's copy). Without
// it, diagrams can't be drawn or rendered.
export function drawioDir(): string | null {
  const dir = process.env.DRAWIO_DIR;
  return dir ? path.resolve(dir) : null;
}

export class DiagramsUnavailableError extends Error {
  constructor() {
    super('Diagrams aren’t available on this server: draw.io isn’t installed (DRAWIO_DIR)');
  }
}

// The diagram can't be drawn: the message is for the person who made it.
export class DiagramRenderError extends Error {}

const ORIGIN = 'http://drawio.invalid/';
const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.xml': 'application/xml',
  '.txt': 'text/plain', '.png': 'image/png', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
};

// draw.io's files don't change while the server runs; the export page reads ~15 MB of them.
const files = new Map<string, Promise<Buffer | null>>();

async function drawioFile(root: string, rel: string): Promise<Buffer | null> {
  const key = `${root}\0${rel}`;
  let file = files.get(key);
  if (!file) {
    file = (async () => {
      try {
        const real = await realpath(path.resolve(root, rel));
        if (!real.startsWith(await realpath(root) + path.sep)) return null;
        return await readFile(real);
      } catch {
        return null;
      }
    })();
    files.set(key, file);
  }
  return file;
}

function serve(root: string, req: HTTPRequest) {
  const url = req.url();
  if (url.startsWith('data:') || url.startsWith('blob:')) return void req.continue();
  if (!url.startsWith(ORIGIN) || req.method() !== 'GET') return void req.abort('blockedbyclient');
  const rel = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '');
  void drawioFile(root, rel).then(body => (body
    ? req.respond({ status: 200, contentType: TYPES[path.extname(rel).toLowerCase()] ?? 'application/octet-stream', body })
    : req.respond({ status: 404, body: '' })));
}

// At most this many renders at once: each is a Chromium page holding draw.io (~100 MB).
const MAX_PARALLEL = 2;
let running = 0;
const waiting: (() => void)[] = [];

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>(resolve => waiting.push(resolve));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

// Pictures bigger than this many pixels are rendered at a lower scale than 2×.
const MAX_PIXELS = 40_000_000;

export interface DiagramPng {
  png: Buffer;
  width: number;                // CSS pixels
  height: number;
}

export async function renderDiagramPng(xml: string): Promise<DiagramPng> {
  const root = drawioDir();
  if (!root) throw new DiagramsUnavailableError();
  return slot(async () => {
    const page = await (await getBrowser()).newPage();
    try {
      await page.setRequestInterception(true);
      page.on('request', req => serve(root, req));
      let failed: (err: Error) => void = () => {};
      const pageError = new Promise<never>((_, reject) => { failed = reject; });
      pageError.catch(() => {});
      page.on('pageerror', err => failed(new DiagramRenderError(`draw.io couldn’t read this diagram (${String((err as Error).message ?? err).split('\n')[0]})`)));

      await page.goto(`${ORIGIN}export3.html`, { waitUntil: 'load', timeout: 30_000 });
      // render() is export.js's: it draws the diagram and adds #LoadingComplete when done.
      await page.evaluate(x => (globalThis as unknown as { render: (d: object) => void }).render({ xml: x, format: 'png', border: 10, scale: 1, bg: '#ffffff' }), xml);
      await Promise.race([page.waitForSelector('#LoadingComplete', { timeout: 20_000 }), pageError]).catch(err => {
        throw err instanceof DiagramRenderError ? err : new DiagramRenderError('draw.io couldn’t draw this diagram in time');
      });

      // The drawing's box, border included, from the page's top left corner.
      const bounds = JSON.parse(await page.$eval('#LoadingComplete', d => d.getAttribute('bounds') ?? '{}')) as { x?: number; y?: number; width?: number; height?: number };
      const width = Math.ceil((bounds.x ?? 0) + (bounds.width ?? 0));
      const height = Math.ceil((bounds.y ?? 0) + (bounds.height ?? 0));
      if (!(bounds.width! > 0 && bounds.height! > 0)) throw new DiagramRenderError('The diagram is empty: draw something first');
      if (width > DIAGRAM_LIMITS.maxSide || height > DIAGRAM_LIMITS.maxSide) {
        throw new DiagramRenderError(`The diagram is too big to print (${width} × ${height}; at most ${DIAGRAM_LIMITS.maxSide} pixels a side)`);
      }
      const scale = Math.min(2, Math.sqrt(MAX_PIXELS / (width * height)));
      await page.setViewport({ width, height, deviceScaleFactor: scale });
      const png = Buffer.from(await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width, height } }));
      return { png, width, height };
    } finally {
      await page.close();
    }
  });
}
