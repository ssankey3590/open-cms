import { describe, expect, it, vi } from 'vitest';
import { reloadAfterEnvironmentDeleted, webhookCaption } from './delivery';

const list = () => ({ reload: vi.fn() });

describe('reloadAfterEnvironmentDeleted', () => {
  it('reloads the environments, delivery tokens and webhooks', () => {
    const lists = { environments: list(), tokens: list(), webhooks: list() };
    reloadAfterEnvironmentDeleted(lists);
    expect(lists.environments.reload).toHaveBeenCalledOnce();
    expect(lists.tokens.reload).toHaveBeenCalledOnce();
    expect(lists.webhooks.reload).toHaveBeenCalledOnce();
  });

  it('skips the lists the person can’t see', () => {
    const lists = { environments: list(), webhooks: list() };
    reloadAfterEnvironmentDeleted(lists);
    expect(lists.environments.reload).toHaveBeenCalledOnce();
    expect(lists.webhooks.reload).toHaveBeenCalledOnce();
  });
});

describe('webhookCaption', () => {
  it('names the environments a webhook is limited to', () => {
    expect(webhookCaption({ events: ['entry.published', 'entry.unpublished'], environments: ['production'] })).toBe('entry.published, entry.unpublished · only production');
  });

  it('shows only the events when it is for every environment', () => {
    expect(webhookCaption({ events: ['entry.published'], environments: [] })).toBe('entry.published');
  });
});
