import { describe, expect, it } from 'vitest';
import type { TemplateSummary } from '../../types/api';
import { pickTemplate } from './documentPreview';

const t = (id: string, kind: TemplateSummary['kind']): TemplateSummary => ({ id, name: id, kind, contentTypeUid: 'brief', version: 1, updatedAt: '' });
const list = [t('word', 'docx'), t('notes', 'markdown'), t('report', 'blocks')];

describe('pickTemplate', () => {
  it('keeps the template chosen, or the default', () => {
    expect(pickTemplate(list, 'notes')).toBe('notes');
    expect(pickTemplate(list, '')).toBe('');
  });

  it('starts from the first saved template, else the default', () => {
    expect(pickTemplate(list, null)).toBe('word');
    expect(pickTemplate([], null)).toBe('');
  });

  it('shows only templates designed in the editor in the document, never Word or Markdown files', () => {
    expect(pickTemplate(list, 'word', true)).toBe('report');
    expect(pickTemplate(list, 'notes', true)).toBe('report');
    expect(pickTemplate(list.slice(0, 2), null, true)).toBe('');
  });
});
