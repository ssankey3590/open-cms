import { describe, expect, it } from 'vitest';
import {
  PREVIEW_TOKEN_PREFIX,
  baseUrlProblem,
  isPreviewMessage,
  normalizeBaseUrl,
  originOf,
  resolveEntryUrl,
  urlPatternProblem,
} from './preview';

describe('preview URL helpers', () => {
  it('defines the gpt_ prefix for preview tokens', () => {
    expect(PREVIEW_TOKEN_PREFIX).toBe('gpt_');
  });

  it('validates and normalizes environment base URLs', () => {
    expect(baseUrlProblem('https://staging.example.com')).toBeNull();
    expect(baseUrlProblem('http://localhost:4321/preview/')).toBeNull();
    expect(baseUrlProblem('ftp://example.com')).toMatch(/http/i);
    expect(baseUrlProblem('not a url')).toMatch(/valid/i);
    expect(baseUrlProblem('https://example.com?foo=1')).toMatch(/query|hash/i);
    expect(baseUrlProblem('https://example.com#section')).toMatch(/query|hash/i);

    expect(normalizeBaseUrl(' https://staging.example.com/// ')).toBe('https://staging.example.com');
    expect(normalizeBaseUrl('https://example.com/site/')).toBe('https://example.com/site');
    expect(originOf('https://staging.example.com/site')).toBe('https://staging.example.com');
    expect(originOf('not-a-url')).toBeNull();
  });

  it('validates content type URL patterns', () => {
    expect(urlPatternProblem('/articles/{{slug}}')).toBeNull();
    expect(urlPatternProblem('/{{$locale}}/posts/{{seo.slug}}/{{$id}}')).toBeNull();
    expect(urlPatternProblem('/static-page')).toBeNull();
    expect(urlPatternProblem('articles/{{slug}}')).toMatch(/start with \//i);
    expect(urlPatternProblem('/articles/{{}}')).toMatch(/placeholder/i);
    expect(urlPatternProblem('/articles/{{bad-name}}')).toMatch(/placeholder/i);
    expect(urlPatternProblem('/articles/../secret')).toMatch(/\.\./);
    expect(urlPatternProblem('/articles/has space')).toMatch(/space/i);
    expect(urlPatternProblem('/articles/{{{slug}}}')).toMatch(/placeholder/i);
    expect(urlPatternProblem(`/${'{{{{|'.repeat(100)}`)).toMatch(/at most/i);
    expect(normalizeBaseUrl(`https://example.com${'/'.repeat(50_000)}`)).toBe('https://example.com');
  });

  it('resolves entry preview URLs and returns null when a placeholder is empty', () => {
    const ctx = {
      id: '65f1a2b3c4d5e6f7a8b9c0d1',
      uid: 'article',
      locale: 'fr-fr',
      fields: { slug: 'hello world', seo: { path: 'news' } },
    };
    expect(resolveEntryUrl('https://preview.example.com/', '/{{$locale}}/{{seo.path}}/{{slug}}', ctx))
      .toBe('https://preview.example.com/fr-fr/news/hello%20world');
    expect(resolveEntryUrl('https://preview.example.com/app/', '/{{$uid}}/{{$id}}', ctx))
      .toBe('https://preview.example.com/app/article/65f1a2b3c4d5e6f7a8b9c0d1');
    // Missing or empty placeholder → null
    expect(resolveEntryUrl('https://preview.example.com', '/articles/{{missing}}', ctx)).toBeNull();
    expect(resolveEntryUrl('https://preview.example.com', '/articles/{{slug}}', { ...ctx, fields: { slug: '' } })).toBeNull();
  });

  it('parses valid incoming postMessage payloads from the preview iframe', () => {
    expect(isPreviewMessage({ type: 'opencms:ready' })).toEqual({ type: 'opencms:ready' });
    expect(isPreviewMessage({ type: 'opencms:select', path: 'hero.title' })).toEqual({ type: 'opencms:select', path: 'hero.title' });
    expect(isPreviewMessage({ type: 'opencms:select', path: '' })).toBeNull();
    expect(isPreviewMessage({ type: 'other:event' })).toBeNull();
    expect(isPreviewMessage(null)).toBeNull();
    expect(isPreviewMessage('opencms:ready')).toBeNull();
  });
});
