// Runs in every test file: a test fails when the app's Content Security Policy blocked
// something on its pages (see watchCsp in browser.ts), so a CSP that's too strict for
// what the app loads shows up here rather than as a broken page in production.
import { afterEach, expect } from 'vitest';
import { cspViolations } from './browser';

afterEach(() => {
  const found = cspViolations.splice(0);
  expect(found, 'Content Security Policy violations').toEqual([]);
});
