// The Delivery tab's lists that reload after a change; a list the person can't see is left out.
export interface DeliveryLists {
  environments: { reload(): void };
  tokens?: { reload(): void };
  webhooks?: { reload(): void };
}

// Deleting an environment also revokes its delivery tokens and takes it off webhooks
// limited to it, so the token and webhook lists change with it.
export function reloadAfterEnvironmentDeleted(lists: DeliveryLists): void {
  lists.environments.reload();
  lists.tokens?.reload();
  lists.webhooks?.reload();
}

// A webhook's line under its name: its events and, when limited, its environments, content types, and headers.
export function webhookCaption(hook: { events: string[]; environments: string[]; contentTypes?: string[]; headers?: Record<string, string> }): string {
  const parts = [hook.events.join(', ')];
  if (hook.environments.length > 0) parts.push(`only ${hook.environments.join(', ')}`);
  if (hook.contentTypes && hook.contentTypes.length > 0) parts.push(`content types: ${hook.contentTypes.join(', ')}`);
  const headerCount = hook.headers ? Object.keys(hook.headers).length : 0;
  if (headerCount > 0) parts.push(`${headerCount} custom header${headerCount === 1 ? '' : 's'}`);
  return parts.join(' · ');
}
