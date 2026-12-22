import { Given, Then, When } from '@cucumber/cucumber';
import { DEFAULT_PAGE, DEFAULT_THEME, resolveDocument, type FieldDef, type TemplateBlock } from '@opencms/shared';
import {
  computePreviewZoom,
  countDocumentSheets,
  nextSplitPercentFromKey,
  renderDocumentPreviewHtml,
  splitPercentFromPointer,
  type PreviewZoom,
} from '../../client/src/utils/previewSplit';
import { assert } from '../support/expect';
import { type OpenCMSWorld } from '../support/world';

Given('a sample document template with 2 pages', function (this: OpenCMSWorld) {
  const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }];
  const layout: TemplateBlock[] = [
    { type: 'heading', level: 1, text: '{{title}}' },
    { type: 'pageBreak' },
    { type: 'text', text: 'Page two content' },
  ];
  const ir = resolveDocument({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema, { title: 'Guide' }, 'pdf', 'Guide');
  this.vars.set('previewIR', ir);
});

When('the document is rendered for the unified preview', function (this: OpenCMSWorld) {
  const ir = this.vars.get('previewIR') as ReturnType<typeof resolveDocument>;
  this.vars.set('previewHtml', renderDocumentPreviewHtml(ir));
});

Then('the preview contains {int} page sheets', function (this: OpenCMSWorld, expected: number) {
  const html = String(this.vars.get('previewHtml') ?? '');
  assert.strictEqual(countDocumentSheets(html), expected);
});

Then('the preview has no edit-mode click markers', function (this: OpenCMSWorld) {
  const html = String(this.vars.get('previewHtml') ?? '');
  assert.strictEqual(html.includes('data-path='), false);
});

Given('a desktop preview split starting at {int} percent', function (this: OpenCMSWorld, start: number) {
  this.vars.set('splitDefault', start);
  this.vars.set('splitPercent', start);
});

When('the divider is dragged to {int} percent of the container', function (this: OpenCMSWorld, target: number) {
  const next = splitPercentFromPointer(target * 10, 0, 1000);
  this.vars.set('splitPercent', next);
});

When('the divider is dragged past the edge to {int} percent of the container', function (this: OpenCMSWorld, target: number) {
  const next = splitPercentFromPointer(target * 10, 0, 1000);
  this.vars.set('splitPercent', next);
});

When('the user presses {string} on the divider', function (this: OpenCMSWorld, key: string) {
  const current = Number(this.vars.get('splitPercent'));
  const def = Number(this.vars.get('splitDefault'));
  const next = nextSplitPercentFromKey(current, key, def);
  assert.ok(next !== null, `Expected key "${key}" to produce a split change`);
  this.vars.set('splitPercent', next);
});

Then('the split width is {int} percent', function (this: OpenCMSWorld, expected: number) {
  assert.strictEqual(Number(this.vars.get('splitPercent')), expected);
});

Then('the split width is clamped to {int} percent', function (this: OpenCMSWorld, expected: number) {
  assert.strictEqual(Number(this.vars.get('splitPercent')), expected);
});

Then('the split width resets to {int} percent', function (this: OpenCMSWorld, expected: number) {
  assert.strictEqual(Number(this.vars.get('splitPercent')), expected);
});

When('preview zoom is {string} in a {int} px pane', function (this: OpenCMSWorld, modeStr: string, width: number) {
  const mode: PreviewZoom = modeStr === 'fit' ? 'fit' : (Number(modeStr) as PreviewZoom);
  this.vars.set('previewZoomFactor', computePreviewZoom(mode, width));
});

Then('the scale factor is {float}', function (this: OpenCMSWorld, expected: number) {
  const actual = Number(this.vars.get('previewZoomFactor'));
  assert.ok(Math.abs(actual - expected) < 0.01, `Expected zoom factor ~${expected}, got ${actual}`);
});
