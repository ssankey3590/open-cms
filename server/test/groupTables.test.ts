// Groups printed as tables (printAs: 'table') in Word files: a list as rows with a header
// row, a single group as label rows without one.
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { defaultTemplate, resolveDocument, type FieldDef } from '@opencms/shared';
import { renderDocx } from '../src/services/render/docx';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  {
    uid: 'revisions', displayName: 'Revision history', type: 'group', multiple: true, printAs: 'table',
    fields: [{ uid: 'revision', displayName: 'Revision', type: 'text' }, { uid: 'changes', displayName: 'Changes', type: 'multiline' }],
  },
  {
    uid: 'details', displayName: 'Document details', type: 'group', printAs: 'table',
    fields: [{ uid: 'number', displayName: 'Document number', type: 'text' }, { uid: 'owner', displayName: 'Owner', type: 'text' }],
  },
];
const values = { title: 'Plan', revisions: [{ revision: '1.0', changes: 'First issue' }, { revision: '1.1', changes: 'Scope' }], details: { number: 'SDP-7', owner: 'Ada' } };

// Each table's rows, as the texts of their cells, and whether the first row repeats as a header.
async function tables(file: Buffer) {
  const xml = await (await JSZip.loadAsync(file)).file('word/document.xml')!.async('string');
  return [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].map(t => ({
    header: t[0].includes('<w:tblHeader/>'),
    rows: [...t[0].matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map(r => [...r[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map(c => [...c[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(m => m[1]).join(''))),
  }));
}

describe('groups printed as tables in Word', () => {
  it('print a list with a header row, and a single group as names and values', async () => {
    const doc = resolveDocument(defaultTemplate('Plan', 'title', schema), schema, values, 'docx', 'Plan');
    const file = await renderDocx(doc, { rasterize: async () => Buffer.from('') });
    expect(await tables(file)).toEqual([
      { header: true, rows: [['Revision', 'Changes'], ['1.0', 'First issue'], ['1.1', 'Scope']] },
      { header: false, rows: [['Document number', 'SDP-7'], ['Owner', 'Ada']] },
    ]);
  });
});