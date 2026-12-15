// What a page shows while it loads another address (client/src/utils/loadedData.ts); no browser.
// The address stands for the record: an entry's title, or a list's filter.
import { Given, Then, When } from '@cucumber/cucumber';
import { shownData, type Loaded } from '../../client/src/utils/loadedData';
import { assert } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

interface LoadingPage { onlyThisPath: boolean; path: string; loaded: Loaded<string> }
const page = (world: OpenCMSWorld) => world.vars.get('loading page') as LoadingPage;
const shown = (world: OpenCMSWorld) => {
  const { loaded, path, onlyThisPath } = page(world);
  return shownData(loaded, path, { onlyThisPath });
};

// The entry editor asks for its own entry only; lists keep what they had.
Given(/^the (entry editor|entries list) has loaded "([^"]*)"$/, function (this: OpenCMSWorld, kind: string, path: string) {
  this.vars.set('loading page', { onlyThisPath: kind === 'entry editor', path, loaded: { path, data: path } });
});

When('it goes to {string}', function (this: OpenCMSWorld, path: string) {
  page(this).path = path;
});

When('it reloads {string}', function (this: OpenCMSWorld, path: string) {
  assert.equal(page(this).path, path);
});

When('{string} has loaded', function (this: OpenCMSWorld, path: string) {
  page(this).loaded = { path, data: path };
});

Then("it shows that it's loading", function (this: OpenCMSWorld) {
  assert.equal(shown(this), null);
});

Then('it shows {string}', function (this: OpenCMSWorld, data: string) {
  assert.equal(shown(this), data);
});
