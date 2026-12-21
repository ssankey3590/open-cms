import { Then, When } from '@cucumber/cucumber';
import { STICKY_Z_INDEX, stickyTopFor } from '../../client/src/utils/stickyLayout';
import { assert } from '../support/expect';
import { type OpenCMSWorld } from '../support/world';

When('checking the sticky layout offsets', function (this: OpenCMSWorld) {
  this.vars.set('stickyOffsets', {
    appBar: stickyTopFor('appBar'),
    tabs: stickyTopFor('tabs'),
    editorBar: stickyTopFor('editorBar'),
    editorSidebar: stickyTopFor('editorSidebar'),
  });
});

interface StickyOffsets {
  appBar: number;
  tabs: number;
  editorBar: number;
  editorSidebar: number;
}

Then('the top bar pins at {int} px', function (this: OpenCMSWorld, px: number) {
  const offsets = this.vars.get('stickyOffsets') as StickyOffsets;
  assert.strictEqual(offsets.appBar, px);
});

Then('the sticky tabs bar pins below the top bar', function (this: OpenCMSWorld) {
  const offsets = this.vars.get('stickyOffsets') as StickyOffsets;
  assert.ok(offsets.tabs > offsets.appBar, `Expected tabs offset (${offsets.tabs}) > appBar (${offsets.appBar})`);
});

Then('the sticky editor toolbar pins below the top bar', function (this: OpenCMSWorld) {
  const offsets = this.vars.get('stickyOffsets') as StickyOffsets;
  assert.ok(offsets.editorBar > offsets.appBar, `Expected editorBar offset (${offsets.editorBar}) > appBar (${offsets.appBar})`);
});

Then('the sticky editor sidebar pins below the editor toolbar', function (this: OpenCMSWorld) {
  const offsets = this.vars.get('stickyOffsets') as StickyOffsets;
  assert.ok(offsets.editorSidebar > offsets.editorBar, `Expected editorSidebar offset (${offsets.editorSidebar}) > editorBar (${offsets.editorBar})`);
});

Then('the sticky z-index layers stay ordered below dialogs and menus', function () {
  assert.ok(STICKY_Z_INDEX.appBar > STICKY_Z_INDEX.subBar);
  assert.ok(STICKY_Z_INDEX.subBar > STICKY_Z_INDEX.sidebar);
  assert.ok(STICKY_Z_INDEX.appBar <= 1100);
});
