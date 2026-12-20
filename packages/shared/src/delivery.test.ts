import { describe, expect, it } from 'vitest';
import {
  RESERVED_WEBHOOK_HEADERS,
  WEBHOOK_EVENTS,
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_HEADER_LIMITS,
  WEBHOOK_HEADER_MASK,
  isSensitiveWebhookHeader,
  maskWebhookHeaders,
  webhookHeadersProblem,
} from './delivery';

describe('webhook events and custom headers', () => {
  it('includes asset and release events with labels', () => {
    expect(WEBHOOK_EVENTS).toContain('asset.uploaded');
    expect(WEBHOOK_EVENTS).toContain('asset.updated');
    expect(WEBHOOK_EVENTS).toContain('asset.deleted');
    expect(WEBHOOK_EVENTS).toContain('release.released');
    for (const ev of WEBHOOK_EVENTS) {
      expect(WEBHOOK_EVENT_LABELS[ev]).toBeTruthy();
    }
  });

  it('accepts valid custom headers', () => {
    expect(webhookHeadersProblem({})).toBeNull();
    expect(webhookHeadersProblem({
      Authorization: 'Bearer tok_123',
      'X-Custom-Source': 'opencms',
      'X-Build-Trigger': 'release-12',
    })).toBeNull();
  });

  it('rejects reserved and hop-by-hop headers case-insensitively', () => {
    for (const name of [
      'Host',
      'Content-Length',
      'content-type',
      'User-Agent',
      'Connection',
      'Transfer-Encoding',
      'X-OpenCMS-Event',
      'x-opencms-delivery',
      'X-OpenCMS-Signature',
    ]) {
      expect(RESERVED_WEBHOOK_HEADERS.has(name.toLowerCase())).toBe(true);
      expect(webhookHeadersProblem({ [name]: 'spoof' })).toMatch(/reserved/i);
    }
  });

  it('rejects invalid header names, duplicates, and CR/LF injection', () => {
    expect(webhookHeadersProblem({ '': 'v' })).toMatch(/header name/i);
    expect(webhookHeadersProblem({ 'Bad Name': 'v' })).toMatch(/header name/i);
    expect(webhookHeadersProblem({ 'Bad:Name': 'v' })).toMatch(/header name/i);
    expect(webhookHeadersProblem({ 'X-Foo': 'ok', 'x-foo': 'dup' })).toMatch(/duplicate/i);
    expect(webhookHeadersProblem({ 'X-Inject': 'ok\r\nX-Evil: 1' })).toMatch(/control|line break/i);
    expect(webhookHeadersProblem({ 'X-Inject': 'ok\nX-Evil: 1' })).toMatch(/control|line break/i);
    expect(webhookHeadersProblem({ 'X-Inject': 'ok\0null' })).toMatch(/control|line break/i);
  });

  it('enforces header count, name length, and value length limits', () => {
    const tooMany: Record<string, string> = {};
    for (let i = 0; i <= WEBHOOK_HEADER_LIMITS.maxHeaders; i++) tooMany[`X-H-${i}`] = '1';
    expect(webhookHeadersProblem(tooMany)).toMatch(/at most/i);

    expect(webhookHeadersProblem({ ['X'.repeat(WEBHOOK_HEADER_LIMITS.maxNameLength + 1)]: '1' })).toMatch(/at most/i);
    expect(webhookHeadersProblem({ 'X-Long': 'a'.repeat(WEBHOOK_HEADER_LIMITS.maxValueLength + 1) })).toMatch(/at most/i);
  });

  it('masks sensitive custom header values while keeping non-sensitive ones visible', () => {
    expect(isSensitiveWebhookHeader('Authorization')).toBe(true);
    expect(isSensitiveWebhookHeader('X-API-Key')).toBe(true);
    expect(isSensitiveWebhookHeader('X-Webhook-Token')).toBe(true);
    expect(isSensitiveWebhookHeader('X-Secret-Header')).toBe(true);
    expect(isSensitiveWebhookHeader('X-Build-Source')).toBe(false);

    expect(maskWebhookHeaders({
      Authorization: 'Bearer super-secret',
      'X-API-Key': 'sk_live_123',
      'X-Build-Source': 'opencms',
    })).toEqual({
      Authorization: WEBHOOK_HEADER_MASK,
      'X-API-Key': WEBHOOK_HEADER_MASK,
      'X-Build-Source': 'opencms',
    });
  });
});
