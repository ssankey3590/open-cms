import { describe, expect, it } from 'vitest';
import type { FieldDef } from './fields';
import {
  duplicateTitle,
  prepareDuplicateFields,
  prepareDuplicateTranslations,
  publishCheckSummary,
  type PublishCheckItem,
} from './entryReferences';

const SCHEMA: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'slug', displayName: 'Slug', type: 'text', unique: true, options: { format: 'slug' } },
  { uid: 'code', displayName: 'Code', type: 'number', unique: true },
  { uid: 'author', displayName: 'Author', type: 'reference', refTo: ['person'] },
  { uid: 'related', displayName: 'Related', type: 'reference', multiple: true, refTo: ['article'] },
  {
    uid: 'meta',
    displayName: 'Meta',
    type: 'group',
    fields: [
      { uid: 'reviewer', displayName: 'Reviewer', type: 'reference', refTo: ['person'] },
      { uid: 'note', displayName: 'Note', type: 'text' },
    ],
  },
  {
    uid: 'sections',
    displayName: 'Sections',
    type: 'blocks',
    blocks: [
      {
        uid: 'callout',
        displayName: 'Callout',
        type: 'group',
        fields: [
          { uid: 'link', displayName: 'Link', type: 'reference', refTo: ['article'] },
          { uid: 'links', displayName: 'Links', type: 'reference', multiple: true, refTo: ['article'] },
        ],
      },
    ],
  },
];

describe('duplicateTitle', () => {
  it('appends (copy) to a non-empty title', () => {
    expect(duplicateTitle('Hello World')).toBe('Hello World (copy)');
  });

  it('keeps an empty title empty', () => {
    expect(duplicateTitle('')).toBe('');
    expect(duplicateTitle('   ')).toBe('');
  });

  it('truncates cleanly to respect maxLength', () => {
    expect(duplicateTitle('A very long article title', 15)).toBe('A very l (copy)');
    expect(duplicateTitle('A very long article title', 15).length).toBeLessThanOrEqual(15);
  });
});

describe('prepareDuplicateFields', () => {
  const idA = '507f1f77bcf86cd799439011';
  const idB = '507f1f77bcf86cd799439012';
  const idDead = '507f1f77bcf86cd799439099';

  it('copies fields, appends (copy) to title, clears non-title unique fields, and drops missing references', () => {
    const original = {
      title: 'Launch Post',
      slug: 'launch-post',
      code: 42,
      author: idDead,
      related: [idA, idDead, idB],
      meta: { reviewer: idA, note: 'Keep me' },
      sections: [
        { _block: 'callout', link: idDead, links: [idB, idDead] },
      ],
    };

    const result = prepareDuplicateFields(SCHEMA, 'title', original, {
      validRefIds: new Set([idA, idB]),
    });

    expect(result.fields.title).toBe('Launch Post (copy)');
    expect(result.fields.slug).toBe('');
    expect(result.fields.code).toBeNull();
    expect(result.clearedUniqueFields).toEqual(['slug', 'code']);
    expect(result.fields.author).toBe('');
    expect(result.fields.related).toEqual([idA, idB]);
    expect(result.fields.meta).toEqual({ reviewer: idA, note: 'Keep me' });
    expect(result.fields.sections).toEqual([
      { _block: 'callout', link: '', links: [idB] },
    ]);
    expect(result.droppedReferences).toBe(4);
    // Original object is not mutated
    expect(original.slug).toBe('launch-post');
    expect(original.related).toEqual([idA, idDead, idB]);
  });

  it('uses an explicit title override when provided', () => {
    const result = prepareDuplicateFields(SCHEMA, 'title', { title: 'Original', slug: 'orig' }, {
      title: 'Custom Copy Title',
    });
    expect(result.fields.title).toBe('Custom Copy Title');
    expect(result.clearedUniqueFields).toEqual(['slug']);
  });
});

describe('prepareDuplicateTranslations', () => {
  const idA = '507f1f77bcf86cd799439011';
  const idDead = '507f1f77bcf86cd799439099';
  const localizedSchema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true },
    { uid: 'related', displayName: 'Related', type: 'reference', multiple: true, refTo: ['article'], localized: true },
  ];

  it('clones translations and drops invalid references', () => {
    const translations = {
      fr: { title: 'Bonjour', related: [idA, idDead] },
    };
    const out = prepareDuplicateTranslations(localizedSchema, translations, { validRefIds: new Set([idA]) });
    expect(out).toEqual({ fr: { title: 'Bonjour', related: [idA] } });
    expect(translations.fr.related).toEqual([idA, idDead]);
  });
});

describe('publishCheckSummary', () => {
  it('summarizes unpublished, outdated, blocked, and publishable items', () => {
    const base = {
      contentType: { uid: 'person', title: 'Person' },
      workflowStage: 'draft' as const,
      stageName: 'Draft',
      version: 2,
      depth: 1,
    };
    const items: PublishCheckItem[] = [
      { ...base, id: '1', title: 'A', publishedVersion: 2, status: 'published', canPublish: true, ready: true },
      { ...base, id: '2', title: 'B', publishedVersion: null, status: 'unpublished', canPublish: true, ready: true },
      { ...base, id: '3', title: 'C', publishedVersion: 1, status: 'outdated', canPublish: true, ready: true },
      { ...base, id: '4', title: 'D', publishedVersion: null, status: 'unpublished', canPublish: false, ready: true, problem: 'No permission' },
      { ...base, id: '5', title: 'E', publishedVersion: null, status: 'trashed', canPublish: false, ready: false, problem: 'In Trash' },
    ];
    expect(publishCheckSummary(items)).toEqual({
      unpublished: 2,
      outdated: 1,
      blocked: 2,
      publishable: 2,
    });
  });
});
