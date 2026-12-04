// The built-in BOSS blueprint (content type + template), rendered from sample data. The
// PDF and Word content (headings, paragraphs, list items and table cells, in order) is
// kept in snapshots, so any change to the document shows up as a diff to review.
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { buildEntryValidator, entryErrors, renderHtml, resolveDocument, resolveSchema, validateSchema, validateTemplate } from '@opencms/shared';
import { BOSS_BLUEPRINT, BOSS_TEMPLATE } from '../src/blueprints/boss';
import { renderDocx } from '../src/services/render/docx';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const schema = resolveSchema(BOSS_BLUEPRINT.contentType.schema, {});

// A complete entry (with an empty list item, which rendering skips).
const full: Record<string, unknown> = {
  project_title: 'WidgetTracker', customer_name: 'Acme Corporation', doc_version: '2.1', date: '2026-10-29',
  revision_history: [
    { revision: '1.0', date: '2026-09-01', authors: 'Ada', summary: 'First draft' },
    { revision: '2.0', date: '', authors: 'Ada, Grace', summary: '' },
  ],
  document_intent: 'Capture the business objectives\nbefore any design work starts.',
  functional_purpose: 'Track widgets from order to delivery.',
  business_purpose: 'Late deliveries cost Acme <$1M> a year & rising.',
  measures_of_success: ['On-time delivery above 98%', '', 'Support calls down by half'],
  mission_profile: { scope: 'highest', schedule: 'mid', cost: 'lowest', limitations: 'mid' },
  profile_reasoning: { scope: 'Every widget type must be tracked.', schedule: '', cost: 'Fixed budget.', limitations: 'Internal users only.' },
  risks: ['Carrier APIs change without notice'],
  stakeholders: { payers: ['Operations'], users: ['Warehouse staff', 'Customers'], gainers: [], losers: ['Spreadsheet maintainers'] },
  stakeholder_notes: 'Customers only see their own orders.',
  context_description: 'WidgetTracker sits between the warehouse and the carriers.',
  context_diagram_note: 'Carriers push status updates.',
  events: [
    {
      from_stakeholder: 'Customer', to_stakeholder: 'System', description: 'Customers check on their orders.',
      event_items: [
        {
          name: 'Track an order',
          scenarios: [
            { name: 'Look up by number', user_story: 'As a customer I want to see where my order is.', precondition: 'The order exists', postcondition: 'Status shown', triggers: 'Customer enters a number', steps: '1. Enter number\n2. See status', exceptions: '' },
            { name: '', user_story: '', precondition: '', postcondition: '', triggers: '', steps: '', exceptions: 'Unknown number' },
          ],
        },
        { name: '', scenarios: [] },
      ],
    },
    { from_stakeholder: 'System', to_stakeholder: 'Carrier', description: '', event_items: [] },
    { from_stakeholder: 'Warehouse staff', to_stakeholder: 'Warehouse staff', description: 'Hand-offs between shifts.', event_items: [] },
  ],
  assumptions: ['Carriers keep their APIs'],
  notes_questions: [],
  glossary: [{ term: 'SKU', definition: 'Stock keeping unit' }, { term: 'ETA', definition: '' }],
};

// A draft: most things not filled in yet.
const sparse: Record<string, unknown> = {
  ...full,
  project_title: '', customer_name: '', doc_version: '', date: '', revision_history: [], document_intent: '', functional_purpose: '', business_purpose: '',
  measures_of_success: [], mission_profile: { scope: '', schedule: '', cost: '', limitations: '' },
  profile_reasoning: { scope: '', schedule: '', cost: '', limitations: '' }, risks: [''],
  stakeholders: { payers: [], users: [], gainers: [], losers: [] }, stakeholder_notes: '', context_description: '', context_diagram_note: '',
  events: [], assumptions: [], notes_questions: [], glossary: [],
};

const decode = (s: string) => s
  .replace(/<br\s*\/?>/g, ' ')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ')
  .trim();

// [tag, text] for every heading, paragraph, list item and table cell, in order.
function htmlBlocks(html: string): [string, string][] {
  const body = html.slice(html.indexOf('<body'));
  return [...body.matchAll(/<(h[1-4]|p|li|th|td)\b[^>]*>([\s\S]*?)<\/\1>/g)]
    .map(m => [m[1]!, decode(m[2]!)] as [string, string])
    .filter(([, t]) => t !== '');
}

// The text of every non-empty paragraph in a part of a .docx, in order (line breaks
// and tabs count as whitespace).
async function docxTexts(file: Buffer, part = 'word/document.xml'): Promise<string[]> {
  const xml = await (await JSZip.loadAsync(file)).file(part)!.async('string');
  return [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)]
    .map(p => decode([...p[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:(?:br|tab)\/>/g)].map(t => t[1] ?? ' ').join('')))
    .filter(Boolean);
}

const render = (fields: Record<string, unknown>, format: 'pdf' | 'docx') =>
  resolveDocument(BOSS_TEMPLATE, schema, fields, format, String(fields.project_title));

describe('BOSS blueprint', () => {
  it('is a valid content type, form layout and template', () => {
    expect(validateSchema(BOSS_BLUEPRINT.contentType.schema).issues).toEqual([]);
    const t = validateTemplate(BOSS_TEMPLATE, schema);
    expect(t.errors).toEqual([]);
    expect(t.warnings).toEqual([]);
  });

  it('accepts the sample data as a complete entry', () => {
    // Without the empty measure, which is there to check that rendering skips it.
    const r = buildEntryValidator(schema).safeParse({ ...full, measures_of_success: (full.measures_of_success as string[]).filter(Boolean) });
    expect(r.success ? {} : entryErrors(r.error)).toEqual({});
  });

  it('lays out a complete document', () => {
    const blocks = htmlBlocks(renderHtml(render(full, 'pdf')));
    const headings = blocks.filter(([tag]) => /^h[1-4]$/.test(tag)).map(([, t]) => t);
    expect(headings).toEqual(expect.arrayContaining(['1.4 Measures of Success', '1.6 Risks', '1.8.1 Work Context Diagram', '2.1.1 Track an order']));
    const text = blocks.map(([, t]) => t);
    expect(text).toEqual(expect.arrayContaining(['Business Objectives Software Supplement (BOSS)', 'Late deliveries cost Acme <$1M> a year & rising.', 'Highest']));
    expect(text).not.toContain('');   // the empty measure of success is skipped
  });
});

describe.each([['a complete BOSS', full], ['a draft BOSS', sparse]])('%s', (_name, fields) => {
  it('renders the PDF content', () => {
    expect(htmlBlocks(renderHtml(render(fields, 'pdf')))).toMatchSnapshot();
  });

  it('renders the Word content, header and footer', async () => {
    const file = await renderDocx(render(fields, 'docx'), { rasterize: async () => Buffer.from(PNG, 'base64') });
    expect(await docxTexts(file)).toMatchSnapshot('body');
    expect(await docxTexts(file, 'word/header1.xml')).toMatchSnapshot('header');
    expect(await docxTexts(file, 'word/footer1.xml')).toMatchSnapshot('footer');
  });
});
