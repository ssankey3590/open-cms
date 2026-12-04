import { describe, expect, it } from 'vitest';
import { isUnder, stepOfPath, stepPaths } from './entrySteps';

const steps = [
  { fields: [{ uid: 'title' }, { uid: 'summary' }] },
  { fields: [{ uid: 'contacts' }] },
];

describe('stepPaths', () => {
  it('gives a step’s fields, or a page’s path after the steps', () => {
    expect(stepPaths(0, steps, undefined)).toEqual(['title', 'summary']);
    expect(stepPaths(1, steps, 'pages')).toEqual(['contacts']);
    expect(stepPaths(3, steps, 'pages')).toEqual(['pages.1']);
    expect(stepPaths(3, steps, undefined)).toEqual([]);
  });
});

describe('stepOfPath', () => {
  it('finds the step of a field, at any depth', () => {
    expect(stepOfPath('summary', steps, undefined, 0)).toBe(0);
    expect(stepOfPath('contacts.2.email', steps, undefined, 0)).toBe(1);
    expect(stepOfPath('removed', steps, undefined, 0)).toBe(-1);
  });

  it('finds a page by its index, if it’s there', () => {
    expect(stepOfPath('pages.0.title', steps, 'pages', 2)).toBe(2);
    expect(stepOfPath('pages.1', steps, 'pages', 2)).toBe(3);
    expect(stepOfPath('pages.2', steps, 'pages', 2)).toBe(-1);
    expect(stepOfPath('pages', steps, 'pages', 2)).toBe(-1);
  });
});

describe('isUnder', () => {
  it('matches a path or what’s under it, not a longer name', () => {
    expect(isUnder('contacts', ['contacts'])).toBe(true);
    expect(isUnder('contacts.0.name', ['title', 'contacts'])).toBe(true);
    expect(isUnder('contactsExtra', ['contacts'])).toBe(false);
  });
});
