// Loaded before any other support or step file (cucumber.mjs): the environment the
// server expects in tests, and stand-ins for the two Chromium renderers.
//
// PDF export and draw.io rendering run headless Chromium. The browser tests (e2e/) run
// them for real; here, as in the server's own tests, they're replaced so features run
// anywhere with only Node and MongoDB:
// - htmlToPdf returns the HTML Chromium would have printed, so a scenario can read what
//   the "PDF" says;
// - renderDiagramPng returns a 240×160 PNG (shown at 120×80) and refuses XML containing
//   "broken", as draw.io refuses a diagram it can't read.
// `renderers` lets steps inspect the calls or make the next ones fail.
import Module from 'node:module';
import path from 'node:path';
import sharp from 'sharp';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'bdd-only-secret';
process.env.GARAGE_ENDPOINT = '';
// Webhook receivers in the features listen on localhost.
process.env.WEBHOOK_ALLOW_PRIVATE_URLS = 'true';

export const renderers = {
  // HTML of every PDF rendered in the current scenario.
  pdfHtml: [] as string[],
  // How many of the next PDF renders fail (as when Chromium crashes).
  failPdf: 0,
  // Whether draw.io is installed on this "server".
  diagramsAvailable: true,
  diagramRenders: 0,
  reset() {
    this.pdfHtml = [];
    this.failPdf = 0;
    this.diagramsAvailable = true;
    this.diagramRenders = 0;
  },
};

const RENDER_DIR = path.resolve(__dirname, '../../server/src/services/render');
const PDF = path.join(RENDER_DIR, 'pdf.ts');
const DIAGRAM = path.join(RENDER_DIR, 'diagram.ts');

type DiagramModule = typeof import('../../server/src/services/render/diagram');

function pdfStub() {
  return {
    htmlToPdf: async (html: string) => {
      if (renderers.failPdf > 0) {
        renderers.failPdf--;
        throw new Error('Chromium crashed');
      }
      renderers.pdfHtml.push(html);
      return Buffer.from(`%PDF-stub\n${html}`);
    },
    svgToPng: async () => sharp({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } }).png().toBuffer(),
    closeBrowser: async () => {},
  };
}

function diagramStub(real: DiagramModule) {
  return {
    ...real,
    renderDiagramPng: async (xml: string) => {
      if (!renderers.diagramsAvailable) throw new real.DiagramsUnavailableError();
      if (xml.includes('broken')) throw new real.DiagramRenderError('draw.io couldn’t read this diagram');
      renderers.diagramRenders++;
      const png = await sharp({ create: { width: 240, height: 160, channels: 3, background: '#ffffff' } }).png().toBuffer();
      return { png, width: 120, height: 80 };
    },
  };
}

// Swap the modules as Node loads them (the server is CommonJS, run through tsx).
const loader = Module as unknown as {
  _load(request: string, parent: unknown, isMain: boolean): unknown;
  _resolveFilename(request: string, parent: unknown, isMain: boolean): string;
};
const load = loader._load;
const replaced = new Map<string, unknown>();
loader._load = function (request, parent, isMain) {
  let filename: string | undefined;
  try {
    filename = loader._resolveFilename(request, parent, isMain);
  } catch {
    // not a file Node can resolve: let the original loader report it
  }
  if (filename === PDF || filename === DIAGRAM) {
    if (!replaced.has(filename)) {
      const real = load.call(this, request, parent, isMain);
      replaced.set(filename, filename === PDF ? pdfStub() : diagramStub(real as DiagramModule));
    }
    return replaced.get(filename);
  }
  return load.call(this, request, parent, isMain);
};
