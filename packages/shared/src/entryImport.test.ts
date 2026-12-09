import { describe, expect, it } from 'vitest';
import { entriesToTable } from './entrySpreadsheet';
import { importColumns, importRows, mergeImported, referenceTitles } from './entryImport';
import type { FieldDef } from './fields';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text' },
  { uid: 'summary', displayName: 'Summary', type: 'rich_text' },
  { uid: 'budget', displayName: 'Budget', type: 'number' },
  { uid: 'active', displayName: 'Active', type: 'boolean' },
  { uid: 'start', displayName: 'Start', type: 'date' },
  { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true },
  { uid: 'color', displayName: 'Color', type: 'select', options: { choices: [{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }] } },
  { uid: 'owner', displayName: 'Owner', type: 'reference', refTo: ['person'] },
  { uid: 'photo', displayName: 'Photo', type: 'asset' },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [
    { uid: 'name', displayName: 'Name', type: 'text' },
    { uid: 'roles', displayName: 'Roles', type: 'text', multiple: true },
  ] },
  { uid: 'pages', displayName: 'Pages', type: 'blocks', blocks: [
    { uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'author', displayName: 'Author', type: 'text' }] },
  ] },
];

const ID = '0123456789abcdef01234567';
const people = [{ id: 'aaaaaaaaaaaaaaaaaaaaaaaa', title: 'Ada', contentTypeUid: 'person' }];

describe('entry import', () => {
  it('matches headings to columns by heading or key, and says which it leaves out', () => {
    const columns = importColumns(schema, ['Title', ' contacts › name ', 'Entry ID', 'Stage', 'Notes', 'title', 'photo']);
    expect(columns).toEqual([
      { heading: 'Title', key: 'title' },
      { heading: ' contacts › name ', key: 'contacts.name' },
      { heading: 'Entry ID', key: '$id' },
      { heading: 'Stage', key: null, ignored: 'read_only' },
      { heading: 'Notes', key: null, ignored: 'unknown' },
      { heading: 'title', key: null, ignored: 'duplicate' },
      { heading: 'photo', key: null, ignored: 'unknown' },
    ]);
  });

  it('reads each cell back into values', () => {
    const header = ['Title', 'Summary', 'Budget', 'Active', 'Start', 'Tags', 'Color', 'Owner'];
    const [row] = importRows(schema, { header, rows: [['Alpha', 'One\nTwo', '1200', 'yes', '2026-01-31', 'a\nb', 'Blue', 'Ada']] }, people);
    expect(row!.problems).toEqual([]);
    expect(row!.row).toBe(2);
    expect(row!.values).toEqual({
      title: 'Alpha',
      summary: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Two' }] }] },
      budget: 1200, active: true, start: '2026-01-31', tags: ['a', 'b'], color: 'blue', owner: people[0]!.id,
    });
  });

  it('empties fields whose cells are empty, and skips empty rows', () => {
    const rows = importRows(schema, { header: ['Title', 'Budget', 'Tags', 'Owner'], rows: [['', '', '', ''], ['Beta', '', '', '']] }, []);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.row).toBe(3);
    expect(rows[0]!.values).toEqual({ title: 'Beta', budget: null, tags: [], owner: null });
  });

  it('names the cells it can’t read', () => {
    const [row] = importRows(schema, { header: ['Budget', 'Active', 'Color', 'Owner', 'Entry ID'], rows: [['1,200', 'maybe', 'Green', 'Bob', 'nope']] }, people);
    expect(row!.problems).toEqual([
      { column: 'Budget', message: '"1,200" isn’t a number' },
      { column: 'Active', message: '"maybe" isn’t Yes or No' },
      { column: 'Color', message: '"Green" isn’t one of the choices (Red, Blue)' },
      { column: 'Owner', message: 'No entry it can link to is called "Bob"' },
      { column: 'Entry ID', message: '"nope" isn’t an entry ID' },
    ]);
  });

  it('asks for an ID when two entries have the title', () => {
    const twins = [...people, { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', title: 'ada', contentTypeUid: 'person' }, { id: 'cccccccccccccccccccccccc', title: 'Ada', contentTypeUid: 'other' }];
    const [row] = importRows(schema, { header: ['Owner'], rows: [['Ada']] }, twins);
    expect(row!.problems).toEqual([{ column: 'Owner', message: '2 entries are called "Ada": use the entry ID' }]);
    const [byId] = importRows(schema, { header: ['Owner'], rows: [['bbbbbbbbbbbbbbbbbbbbbbbb']] }, twins);
    expect(byId!.values).toEqual({ owner: 'bbbbbbbbbbbbbbbbbbbbbbbb' });
    expect(referenceTitles(schema, { header: ['Owner', 'Title'], rows: [['Ada', 'x'], [ID, 'y'], ['', 'z']] })).toEqual(['Ada']);
  });

  it('reads back what the export writes, lists and blocks included', () => {
    const values = {
      title: 'Alpha', tags: ['a', 'b'],
      contacts: [{ name: 'Ann', roles: ['lead', 'dev'] }, { name: 'Bo' }],
      pages: [{ _block: 'quote', author: 'Cy' }, { _block: 'quote', author: 'Di' }],
    };
    const keys = ['$id', 'title', 'tags', 'contacts.name', 'contacts.roles', 'pages.quote.author'];
    const table = entriesToTable(schema, [{ id: ID, fields: values, workflowStage: 'draft', publishedIn: [], updatedAt: new Date() }], keys);
    const [row] = importRows(schema, table, []);
    expect(row!.id).toBe(ID);
    expect(row!.problems).toEqual([]);
    expect(row!.values).toEqual(values);
  });

  it('never writes onto Object.prototype, whatever a field is called', () => {
    const odd: FieldDef[] = [{ uid: '__proto__', displayName: 'Odd', type: 'group', fields: [{ uid: 'polluted', displayName: 'Polluted', type: 'text' }] }];
    try {
      importRows(odd, { header: ['__proto__.polluted'], rows: [['yes']] }, []);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    } finally {
      delete (Object.prototype as Record<string, unknown>).polluted;
    }
  });

  it('merges a row into an entry: groups field by field, lists item by item, blocks as a whole', () => {
    const saved = {
      title: 'Old', budget: 5, photo: 'p',
      contacts: [{ name: 'Ann', email: 'ann@x.org' }, { name: 'Bo', email: 'bo@x.org' }],
      pages: [{ _block: 'quote', author: 'Cy', text: 'Hi' }],
    };
    expect(mergeImported(saved, { title: 'New', contacts: [{ name: 'Anna' }], pages: [{ _block: 'quote', author: 'Di' }] })).toEqual({
      title: 'New', budget: 5, photo: 'p',
      contacts: [{ name: 'Anna', email: 'ann@x.org' }],
      pages: [{ _block: 'quote', author: 'Di' }],
    });
  });
});
