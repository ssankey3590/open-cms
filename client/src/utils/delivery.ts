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

// A webhook's line under its name: its events and, when limited, its environments.
export function webhookCaption(hook: { events: string[]; environments: string[] }): string {
  return hook.events.join(', ') + (hook.environments.length > 0 ? ` · only ${hook.environments.join(', ')}` : '');
}
