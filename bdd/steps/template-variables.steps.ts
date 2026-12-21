import { Given, Then, When } from '@cucumber/cucumber';
import type { FieldDef, TemplateBlock } from '@opencms/shared';
import {
  filterVariables,
  scopesAt,
  templateVariables,
  type TemplateVariablesCatalog,
} from '../../client/src/utils/templatePaths';
import { assert } from '../support/expect';
import { type OpenCMSWorld } from '../support/world';

Given('a content type schema with fields, a repeating group {string}, and modular blocks {string}', function (this: OpenCMSWorld, groupUid: string, blocksUid: string) {
  const schema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text', required: true },
    {
      uid: 'owner',
      displayName: 'Owner',
      type: 'group',
      fields: [{ uid: 'email', displayName: 'Email', type: 'text' }],
    },
    {
      uid: groupUid,
      displayName: 'Contacts',
      type: 'group',
      multiple: true,
      fields: [{ uid: 'name', displayName: 'Name', type: 'text' }],
    },
    {
      uid: blocksUid,
      displayName: 'Parts',
      type: 'blocks',
      blocks: [
        { uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] },
        { uid: 'bullets', displayName: 'Bullets', type: 'group', fields: [{ uid: 'items', displayName: 'Items', type: 'text', multiple: true }] },
      ],
    },
  ];
  this.vars.set('tplSchema', schema);
});

When('listing template variables at the root of the template', function (this: OpenCMSWorld) {
  const schema = this.vars.get('tplSchema') as FieldDef[];
  this.vars.set('tplCatalog', templateVariables(schema, []));
});

When('inspecting variables inside a repeat over {string} called {string}', function (this: OpenCMSWorld, listPath: string, alias: string) {
  const schema = this.vars.get('tplSchema') as FieldDef[];
  const layout: TemplateBlock[] = [
    { type: 'repeat', path: listPath, alias, children: [{ type: 'text', text: '' }] },
  ];
  const scopes = scopesAt(layout, [0, 0], schema);
  this.vars.set('tplCatalog', templateVariables(schema, scopes));
});

When('filtering template variables by {string}', function (this: OpenCMSWorld, query: string) {
  const schema = this.vars.get('tplSchema') as FieldDef[];
  const catalog = templateVariables(schema, []);
  this.vars.set('tplCatalog', filterVariables(catalog, query));
});

Then('the list variables include {string} and {string}', function (this: OpenCMSWorld, a: string, b: string) {
  const catalog = this.vars.get('tplCatalog') as TemplateVariablesCatalog;
  const paths = catalog.lists.map(v => v.path);
  assert.ok(paths.includes(a), `Expected list variables to include "${a}", got ${paths.join(', ')}`);
  assert.ok(paths.includes(b), `Expected list variables to include "${b}", got ${paths.join(', ')}`);
});

Then('the field variables include {string} and {string}', function (this: OpenCMSWorld, a: string, b: string) {
  const catalog = this.vars.get('tplCatalog') as TemplateVariablesCatalog;
  const paths = catalog.fields.map(v => v.path);
  assert.ok(paths.includes(a), `Expected field variables to include "${a}", got ${paths.join(', ')}`);
  assert.ok(paths.includes(b), `Expected field variables to include "${b}", got ${paths.join(', ')}`);
});

Then('the in-scope variables include {string}, {string}, {string}, and {string}', function (this: OpenCMSWorld, a: string, b: string, c: string, d: string) {
  const catalog = this.vars.get('tplCatalog') as TemplateVariablesCatalog;
  const paths = catalog.inScope.map(v => v.path);
  for (const expected of [a, b, c, d]) {
    assert.ok(paths.includes(expected), `Expected in-scope variables to include "${expected}", got ${paths.join(', ')}`);
  }
});

Then('{string} lists block types {string} and {string}', function (this: OpenCMSWorld, path: string, a: string, b: string) {
  const catalog = this.vars.get('tplCatalog') as TemplateVariablesCatalog;
  const entry = catalog.inScope.find(v => v.path === path);
  const uids = entry?.blockTypes?.map(bt => bt.uid) ?? [];
  assert.ok(uids.includes(a) && uids.includes(b), `Expected block types ${a}, ${b}; got ${uids.join(', ')}`);
});

Then('only {string} remains in the field variables', function (this: OpenCMSWorld, expected: string) {
  const catalog = this.vars.get('tplCatalog') as TemplateVariablesCatalog;
  assert.deepStrictEqual(catalog.fields.map(v => v.path), [expected]);
});
