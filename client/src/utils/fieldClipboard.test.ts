import { describe, expect, it } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { clipText, readClip } from './fieldClipboard';

describe('field clipboard', () => {
  const group: FieldDef = { uid: 'contact', displayName: 'Contact', type: 'group', fields: [{ uid: 'name', displayName: 'Name', type: 'text' }] };

  it('reads back what it wrote, block types too', () => {
    expect(readClip(clipText({ field: group, blockType: false }))).toEqual({ field: group, blockType: false });
    const hero = { ...group, titleField: 'name' } as FieldDef;
    expect(readClip(clipText({ field: hero, blockType: true }))).toEqual({ field: hero, blockType: true });
    const heading = { ...group, startsSection: true } as FieldDef;
    expect(readClip(clipText({ field: heading, blockType: true }))).toEqual({ field: heading, blockType: true });
  });

  it('ignores anything else', () => {
    expect(readClip(null)).toBeNull();
    expect(readClip('Contact')).toBeNull();
    expect(readClip(JSON.stringify(group))).toBeNull();
    expect(readClip(JSON.stringify({ format: 'opencms-field', field: { ...group, fields: 'x' } }))).toBeNull();
    expect(readClip(JSON.stringify({ format: 'opencms-field', field: { uid: 'x', displayName: 'X', type: 'text', titleField: 'x' } }))).toBeNull();
  });
});
