import { Then, When } from '@cucumber/cucumber';
import type { SaveStatus } from '../../client/src/utils/autosaver';
import {
  MIN_TOUCH_TARGET_PX,
  SKIP_LINK_TARGET_ID,
  saveStatusPresentation,
  type StatusPresentation,
} from '../../client/src/utils/uxFeedback';
import { assert } from '../support/expect';
import { type OpenCMSWorld } from '../support/world';

When('the editor save status is {string}', function (this: OpenCMSWorld, status: string) {
  this.vars.set('statusPresentation', saveStatusPresentation(status as SaveStatus));
});

Then('the status cue has tone {string}, icon {string}, and label {string}', function (
  this: OpenCMSWorld,
  tone: string,
  icon: string,
  label: string,
) {
  const pres = this.vars.get('statusPresentation') as StatusPresentation;
  assert.strictEqual(pres.tone, tone);
  assert.strictEqual(pres.icon, icon);
  assert.strictEqual(pres.label, label);
});

When('checking the accessibility UX constants', function (this: OpenCMSWorld) {
  this.vars.set('uxConstants', {
    skipTarget: SKIP_LINK_TARGET_ID,
    minTouchPx: MIN_TOUCH_TARGET_PX,
  });
});

Then('the skip link targets {string}', function (this: OpenCMSWorld, expected: string) {
  const c = this.vars.get('uxConstants') as { skipTarget: string };
  assert.strictEqual(c.skipTarget, expected);
});

Then('the minimum touch target size is at least {int} px', function (this: OpenCMSWorld, minPx: number) {
  const c = this.vars.get('uxConstants') as { minTouchPx: number };
  assert.ok(c.minTouchPx >= minPx, `Expected touch target >= ${minPx}px, got ${c.minTouchPx}px`);
});
