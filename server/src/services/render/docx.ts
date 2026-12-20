// Document IR → .docx. Spacing and sizes are scaled from the template's theme.
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  ImageRun,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Tab,
  TableCell,
  Table,
  TableLayoutType,
  TableOfContents,
  TableRow,
  TabStopType,
  TextRun,
  WidthType,
  type FileChild,
  type IRunOptions,
} from 'docx';
import { SAFE_HREF, headingText, type DocNode, type DocumentIR, type RichBlockIR, type TextRunIR } from '@opencms/shared';

// Images arrive as data: URIs (the server embeds them; see imagesForDocument).
function imageData(src: string): { data: Buffer; type: 'png' | 'jpg' | 'gif' } | null {
  const m = src.match(/^data:image\/(png|jpeg|gif);base64,([A-Za-z0-9+/=]+)$/);
  return m ? { data: Buffer.from(m[2]!, 'base64'), type: m[1] === 'jpeg' ? 'jpg' : (m[1] as 'png' | 'gif') } : null;
}

export interface DocxOptions {
  // The context diagram as a PNG (Word can't be relied on to show SVG).
  rasterize: (svg: string, width: number, height: number) => Promise<Buffer>;
}

const TWIPS_PER_MM = 56.7;
const PAGE_TWIPS = { A4: { width: 11907, height: 16840 }, Letter: { width: 12240, height: 15840 } };
const BORDER_NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const BORDER_LIGHT = { style: BorderStyle.SINGLE, size: 4, color: 'CCCCCC' };
const IMAGE_WIDTH = 440;   // px

// Text with line breaks → runs.
function runs(text: string, opts: Omit<IRunOptions, 'text' | 'break'>): TextRun[] {
  return text.split('\n').map((line, i) => new TextRun({ ...opts, text: line, ...(i > 0 && { break: 1 }) }));
}

export async function renderDocx(doc: DocumentIR, options: DocxOptions): Promise<Buffer> {
  const { theme } = doc;
  const color = theme.color.replace('#', '').toUpperCase();
  const half = (pt: number) => Math.round(pt * 2);   // docx sizes are in half-points
  const s = theme.fontSize;
  const SZ = {
    h: { 1: half(s + 5), 2: half(s + 3), 3: half(s + 2), 4: half(s + 1) },
    body: half(s), small: half(s - 1), footer: half(s - 2),
    title: half(Math.round(s * 2.55)), subtitle: half(Math.round(s * 1.8)),
  };
  const body = { font: theme.bodyFont, size: SZ.body };
  const heading = { font: theme.headingFont, color };

  const page = PAGE_TWIPS[doc.page.size] ?? PAGE_TWIPS.A4;
  const margin = (mm: number) => Math.round(mm * TWIPS_PER_MM);
  const contentWidth = page.width - margin(doc.page.margins.left) - margin(doc.page.margins.right);

  let orderedLists = 0;
  const contentPx = Math.round(contentWidth / 15);   // twips → px at 96 dpi

  // An image paragraph, `percent` of the text width at most (never larger than the image).
  const picture = (src: string, width: number, height: number, alt: string, percent: number): Paragraph | null => {
    const img = imageData(src);
    if (!img) return null;
    const w = Math.max(1, Math.min(width, Math.round((contentPx * Math.min(100, Math.max(10, percent))) / 100)));
    return new Paragraph({
      children: [new ImageRun({ type: img.type, data: img.data, transformation: { width: w, height: Math.max(1, Math.round((w * height) / width)) }, altText: { name: alt, description: alt, title: alt } })],
      alignment: AlignmentType.CENTER,
      spacing: { before: 120, after: 120 },
    });
  };

  const paragraphFor = (n: Extract<DocNode, { kind: 'paragraph' }>): Paragraph => {
    switch (n.style) {
      case 'title':
        return new Paragraph({ children: runs(n.text, { font: theme.bodyFont, size: SZ.title, bold: true, color }), alignment: AlignmentType.CENTER, spacing: { after: 120 } });
      case 'subtitle':
        return new Paragraph({ children: runs(n.text, { font: theme.bodyFont, size: SZ.subtitle }), alignment: AlignmentType.CENTER, spacing: { after: 120 } });
      case 'label':
        return new Paragraph({ children: runs(n.text, { ...heading, size: SZ.body, italics: true }), spacing: { before: 60, after: 0 } });
      case 'value':
        return new Paragraph({ children: runs(n.text, { font: theme.headingFont, size: SZ.body }), spacing: { before: 0, after: 60 }, indent: { left: 360 } });
      case 'caption':
        return new Paragraph({ children: runs(n.text, { font: theme.bodyFont, size: SZ.small, bold: true }), alignment: AlignmentType.CENTER, spacing: { before: 60, after: 120 } });
      case 'muted':
        return new Paragraph({ children: runs(n.text, { font: theme.bodyFont, size: SZ.small, italics: true, color: '888888' }), spacing: { before: 0, after: 120 } });
      case 'bullet':
        return new Paragraph({ children: runs(n.text, body), bullet: { level: 0 }, spacing: { before: 0, after: 60 } });
      case 'code':
        return new Paragraph({ children: runs(n.text, { font: 'Courier New', size: 16, color: '111111' }), spacing: { before: 0, after: 120 } });
      default:
        return new Paragraph({ children: runs(n.text, body), spacing: { before: 120, after: 60 } });
    }
  };

  // A label table: no header row, and each row's first cell (its name) bold on a light shade.
  const labelTable = (n: Extract<DocNode, { kind: 'table' }>) => new Table({
    layout: TableLayoutType.FIXED,
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: n.rows.map(([label = '', ...rest]) => new TableRow({
      children: [
        new TableCell({
          children: [new Paragraph({ children: runs(label, { font: theme.bodyFont, size: SZ.small, bold: true }), spacing: { after: 0 } })],
          width: { size: 32, type: WidthType.PERCENTAGE },
          shading: { type: ShadingType.SOLID, color: 'F3F4F6', fill: 'F3F4F6' },
          borders: { top: BORDER_LIGHT, bottom: BORDER_LIGHT, left: BORDER_NONE, right: BORDER_NONE },
          margins: { top: 60, bottom: 60, left: 120, right: 120 },
        }),
        ...rest.map(c => new TableCell({
          children: [new Paragraph({ children: runs(c, { font: theme.bodyFont, size: SZ.small }), spacing: { after: 0 } })],
          borders: { top: BORDER_LIGHT, bottom: BORDER_LIGHT, left: BORDER_NONE, right: BORDER_NONE },
          margins: { top: 60, bottom: 60, left: 120, right: 120 },
        })),
      ],
    })),
  });

  const table = (n: Extract<DocNode, { kind: 'table' }>) => n.labelColumn ? labelTable(n) : new Table({
    layout: TableLayoutType.FIXED,
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: n.header.map(h => new TableCell({
          children: [new Paragraph({ children: [new TextRun({ text: h, font: theme.bodyFont, size: SZ.small, bold: true, color: 'FFFFFF' })] })],
          shading: { type: ShadingType.SOLID, color, fill: color },
          borders: { top: BORDER_NONE, bottom: BORDER_NONE, left: BORDER_NONE, right: BORDER_NONE },
          margins: { top: 80, bottom: 80, left: 120, right: 120 },
        })),
      }),
      ...n.rows.map(r => new TableRow({
        children: r.map(c => new TableCell({
          children: [new Paragraph({ children: runs(c, { font: theme.bodyFont, size: SZ.small }), spacing: { after: 0 } })],
          borders: { top: BORDER_LIGHT, bottom: BORDER_LIGHT, left: BORDER_NONE, right: BORDER_NONE },
          margins: { top: 60, bottom: 60, left: 120, right: 120 },
        })),
      })),
    ],
  });

  // Rich text: runs keep their formatting; links stay links.
  const richRuns = (runs: TextRunIR[], extra: Omit<IRunOptions, 'text'> = {}) => runs.map(r => {
    if (r.text === '\n') return new TextRun({ break: 1 });
    const opts = {
      ...body, ...extra, text: r.text,
      ...(r.bold && { bold: true }), ...(r.italic && { italics: true }), ...(r.underline && { underline: {} }),
      ...(r.strike && { strike: true }), ...(r.code && { font: 'Courier New' }),
    };
    return r.href && SAFE_HREF.test(r.href)
      ? new ExternalHyperlink({ link: r.href, children: [new TextRun({ ...opts, color, underline: {} })] })
      : new TextRun(opts);
  });

  const richBlocks = (blocks: RichBlockIR[], depth = 0, quote = false): FileChild[] => blocks.flatMap((b): FileChild[] => {
    const indent = quote ? { indent: { left: 720 } } : {};
    const quoteRun = quote ? { italics: true, color: '555555' } : {};
    switch (b.type) {
      case 'paragraph':
        return [new Paragraph({ children: richRuns(b.runs, quoteRun), spacing: { before: 60, after: 60 }, ...indent })];
      case 'heading':
        return [new Paragraph({ children: richRuns(b.runs, { ...heading, size: SZ.h[b.level], bold: b.level === 2 }), spacing: { before: 160, after: 60 }, ...indent })];
      case 'quote':
        return richBlocks(b.blocks, depth, true);
      case 'codeBlock':
        return [new Paragraph({ children: runs(b.code, { font: 'Courier New', size: SZ.small, color: '111111' }), spacing: { before: 80, after: 80 }, ...indent })];
      case 'table':
        return b.rows.length ? [new Table({
          layout: TableLayoutType.FIXED,
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: b.rows.map(r => new TableRow({
            children: r.cells.map(c => new TableCell({
              children: richBlocks(c.blocks, depth, quote) as Paragraph[],
              ...(c.header && { shading: { type: ShadingType.SOLID, color: 'F3F4F6', fill: 'F3F4F6' } }),
              borders: { top: BORDER_LIGHT, bottom: BORDER_LIGHT, left: BORDER_LIGHT, right: BORDER_LIGHT },
              margins: { top: 60, bottom: 60, left: 100, right: 100 },
            })),
          })),
        })] : [];
      case 'embeddedEntry':
        return [new Paragraph({ children: [new TextRun({ ...body, bold: true, text: b.title || b.entryId })], spacing: { before: 80, after: 80 }, indent: { left: 360 } })];
      case 'image': {
        const p = b.src && b.width && b.height ? picture(b.src, b.width, b.height, b.alt, 100) : null;
        return p ? [p, ...(b.caption ? [paragraphFor({ kind: 'paragraph', style: 'caption', text: b.caption })] : [])] : [];
      }
      case 'list': {
        const instance = b.ordered ? ++orderedLists : 0;
        const level = Math.min(depth, 3);
        return b.items.flatMap(item => item.flatMap((inner, i): FileChild[] => {
          if (inner.type === 'list') return richBlocks([inner], depth + 1, quote);
          if (i > 0 || inner.type !== 'paragraph') return richBlocks([inner], depth, quote);
          return [new Paragraph({
            children: richRuns(inner.runs, quoteRun),
            ...(b.ordered ? { numbering: { reference: 'ordered', level, instance } } : { bullet: { level } }),
            spacing: { before: 0, after: 60 },
          })];
        }));
      }
    }
  });

  const nodeChildren = async (n: DocNode): Promise<FileChild[]> => {
    switch (n.kind) {
      case 'heading': {
        const style = {
          1: { size: SZ.h[1], bold: true, spacing: { before: 240, after: 240 }, outlineLevel: 0 },
          2: { size: SZ.h[2], spacing: { before: 200, after: 80 }, outlineLevel: 1 },
          3: { size: SZ.h[3], italics: true, spacing: { before: 160, after: 0 } },
          4: { size: SZ.h[4], spacing: { before: 80, after: 60 } },
        }[n.level];
        return [new Paragraph({
          children: [new TextRun({ text: headingText(n), ...heading, size: style.size, bold: 'bold' in style, italics: 'italics' in style })],
          spacing: style.spacing,
          ...('outlineLevel' in style && { outlineLevel: style.outlineLevel }),
          ...(n.pageBreakBefore && { pageBreakBefore: true }),
        })];
      }
      case 'paragraph':
        return [paragraphFor(n)];
      case 'rich':
        return richBlocks(n.blocks);
      case 'picture': {
        const p = picture(n.src, n.width, n.height, n.alt, n.widthPercent);
        return p ? [p, ...(n.caption ? [paragraphFor({ kind: 'paragraph', style: 'caption', text: n.caption })] : [])] : [];
      }
      case 'list': {
        const instance = n.ordered ? ++orderedLists : 0;
        return n.items.map(item => new Paragraph({
          children: runs(item, body),
          ...(n.ordered ? { numbering: { reference: 'ordered', level: 0, instance } } : { bullet: { level: 0 } }),
          spacing: { before: 0, after: 60 },
        }));
      }
      case 'table':
        return [table(n), new Paragraph({ text: '', spacing: { after: 80 } })];
      case 'image': {
        const png = await options.rasterize(n.svg, n.width, n.height);
        return [
          new Paragraph({
            children: [new ImageRun({ type: 'png', data: png, transformation: { width: IMAGE_WIDTH, height: Math.round(IMAGE_WIDTH * (n.height / n.width)) }, altText: { name: n.alt, description: n.alt, title: n.alt } })],
            alignment: AlignmentType.CENTER,
            spacing: { before: 120, after: 120 },
          }),
          ...(n.caption ? [paragraphFor({ kind: 'paragraph', style: 'caption', text: n.caption })] : []),
        ];
      }
      case 'cover': {
        const inner = (await Promise.all(n.nodes.map(nodeChildren))).flat();
        // Pushes the title block down the page.
        return [new Paragraph({ text: '', spacing: { before: 1200 } }), ...inner, new Paragraph({ children: [new PageBreak()] })];
      }
      case 'toc':
        return [new TableOfContents('Table of Contents', { headingStyleRange: '1-2', useAppliedParagraphOutlineLevel: true, beginDirty: true })];
      case 'pageBreak':
        return [new Paragraph({ children: [new PageBreak()] })];
      case 'slot':   // only in the editor's document view
        return [];
    }
  };

  // Left text, then right text at a right-aligned tab stop; {{$page}} is the page number.
  const band = (parts: { left: string; right: string }) => {
    const opts = { font: theme.bodyFont, size: SZ.footer };
    const right = parts.right.split(/\{\{\s*\$page\s*\}\}/).flatMap((piece, i) => [
      ...(i > 0 ? [new TextRun({ ...opts, children: [PageNumber.CURRENT] })] : []),
      ...(piece ? [new TextRun({ ...opts, text: piece })] : []),
    ]);
    return new Paragraph({
      children: [new TextRun({ ...opts, text: parts.left }), new TextRun({ ...opts, children: [new Tab()] }), ...right],
      tabStops: [{ type: TabStopType.RIGHT, position: contentWidth }],
      spacing: { after: 0 },
    });
  };

  const children = (await Promise.all(doc.nodes.map(nodeChildren))).flat();
  const document = new Document({
    title: doc.title,
    styles: { default: { document: { run: { font: theme.bodyFont, size: SZ.body } } } },
    numbering: {
      config: [{
        reference: 'ordered',
        levels: [0, 1, 2, 3].map(level => ({
          level, format: LevelFormat.DECIMAL, text: `%${level + 1}.`, alignment: AlignmentType.START,
          style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
        })),
      }],
    },
    sections: [{
      properties: {
        page: {
          size: page,
          margin: {
            top: margin(doc.page.margins.top), right: margin(doc.page.margins.right),
            bottom: margin(doc.page.margins.bottom), left: margin(doc.page.margins.left),
            header: 709, footer: 709,
          },
        },
      },
      headers: { default: new Header({ children: [band(doc.page.header)] }) },
      footers: { default: new Footer({ children: [band(doc.page.footer)] }) },
      children,
    }],
  });
  return Packer.toBuffer(document);
}