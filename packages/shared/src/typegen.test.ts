import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import type { FieldDef } from './fields';
import { generateTypes, type TypegenInput } from './typegen';

// Type-checks `files` (name → source) together, in memory. Returns the error messages.
function typeErrors(files: Record<string, string>): string[] {
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, types: [], lib: ['lib.es2022.d.ts'] };
  const host = ts.createCompilerHost(options);
  const read = host.readFile.bind(host);
  const exists = host.fileExists.bind(host);
  const sourceFile = host.getSourceFile.bind(host);
  host.fileExists = f => f in files || exists(f);
  host.readFile = f => files[f] ?? read(f);
  host.getSourceFile = (f, v) => (f in files ? ts.createSourceFile(f, files[f]!, v) : sourceFile(f, v));
  const program = ts.createProgram(Object.keys(files), options, host);
  return ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

const article: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'summary', displayName: 'Summary', type: 'multiline', helpText: 'Shown in lists */ careful' },
  { uid: 'rating', displayName: 'Rating', type: 'number' },
  { uid: 'featured', displayName: 'Featured', type: 'boolean' },
  { uid: 'status', displayName: 'Status', type: 'select', required: true, options: { choices: [{ value: 'live', label: 'Live' }, { value: "it's", label: 'Quote' }] } },
  { uid: 'tags', displayName: 'Tags', type: 'select', multiple: true, options: { choices: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] } },
  { uid: 'author', displayName: 'Author', type: 'reference', refTo: ['person'] },
  { uid: 'related', displayName: 'Related', type: 'reference', refTo: ['article', 'person'], multiple: true },
  { uid: 'hero', displayName: 'Hero', type: 'asset', options: { kind: 'image' } },
  { uid: 'files', displayName: 'Files', type: 'asset', multiple: true },
  { uid: 'body', displayName: 'Body', type: 'rich_text' },
  { uid: 'address', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [{ uid: 'email', displayName: 'Email', type: 'text', required: true }] },
  {
    uid: 'sections', displayName: 'Sections', type: 'blocks', blocks: [
      { uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'multiline', required: true }] },
      { uid: 'divider', displayName: 'Divider', type: 'group', fields: [] },
    ],
  },
];

const input: TypegenInput = {
  project: 'Demo */ Project',
  locales: ['en-us', 'fr-fr'],
  globalFields: [{ uid: 'address', title: 'Address', schema: [{ uid: 'city', displayName: 'City', type: 'text', required: true }] }],
  contentTypes: [
    { uid: 'person', title: 'Person', schema: [{ uid: 'name', displayName: 'Name', type: 'text', required: true }] },
    { uid: 'article', title: 'Article', description: 'News and features', schema: article },
  ],
};

describe('generateTypes', () => {
  const code = generateTypes(input);

  it('declares an entry and a fields type per content type, and one per global field', () => {
    expect(code).toContain("export type ArticleEntry = Entry<'article', ArticleFields>;");
    expect(code).toContain('/** Article: News and features */\nexport interface ArticleFields {');
    expect(code).toContain('export interface Address {\n  /** City */\n  city: string;\n}');
    expect(code).toContain("export type Locale = 'en-us' | 'fr-fr';");
    expect(code).toContain('// Delivery API types for "Demo *\\/ Project"');
    expect(code).toContain('/** Summary: Shown in lists *\\/ careful */');
  });

  it('gives each field the shape the Delivery API returns', () => {
    for (const line of [
      'title: string;',
      'summary?: string | null;',
      'rating?: number | null;',
      'featured?: boolean;',
      "status: 'live' | 'it\\'s';",
      "tags?: ('a' | 'b')[];",
      'author?: Reference<PersonEntry> | null;',
      'related?: Reference<ArticleEntry | PersonEntry>[];',
      'hero: Asset | null;',
      'files: Asset[];',
      'body?: RichText | null;',
      'address?: Address;',
      "_block: 'quote';",
      "_block: 'divider';",
      'EntryTypes {\n  article: ArticleEntry;\n  person: PersonEntry;\n}',
    ]) expect(code).toContain(line);
  });

  it('compiles, and describes real responses', () => {
    const usage = `
      import type { ArticleEntry, EntriesResponse, PersonEntry } from './opencms';
      const person: PersonEntry = { id: 'p1', contentType: 'person', title: 'Ann', version: 1, publishedAt: '2026-01-01T00:00:00.000Z', fields: { name: 'Ann' } };
      export const res: EntriesResponse<'article'> = { entries: [{
        id: 'a1', contentType: 'article', title: 'Hello', version: 2, publishedAt: '2026-01-01T00:00:00.000Z', locale: 'en-us',
        fields: {
          title: 'Hello', status: 'live', author: person, related: ['a2'], hero: null, files: [],
          body: { type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Hi', marks: [{ type: 'link', attrs: { href: 'https://x.y' } }] }] }] },
          contacts: [{ email: 'a@b.c' }],
          sections: [{ _block: 'quote', text: 'Q' }, { _block: 'divider' }],
        },
      }] };
      const a: ArticleEntry = res.entries[0]!;
      // @ts-expect-error: not one of the choices
      a.fields.status = 'draft';
      // @ts-expect-error: a quote block needs its text
      a.fields.sections = [{ _block: 'quote' }];
    `;
    expect(typeErrors({ '/opencms.ts': code, '/usage.ts': usage })).toEqual([]);
  });

  it('keeps names apart', () => {
    const clash = generateTypes({
      project: 'P', locales: [], globalFields: [{ uid: 'entry', title: 'Entry', schema: [] }, { uid: 'x_fields', title: 'X', schema: [] }],
      contentTypes: [{ uid: 'x', title: 'X', schema: [] }],
    });
    expect(clash).toContain('/** Entry */\nexport interface Entry2 {}');
    expect(clash).toContain('export interface XFields2');
    expect(typeErrors({ '/opencms.ts': clash })).toEqual([]);
  });
});