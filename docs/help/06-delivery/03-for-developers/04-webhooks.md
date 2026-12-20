# Webhooks

A **webhook** tells another system when something happens, by sending it a request.

## Adding one

In **Delivery → Webhooks**, enter a **Webhook name** and the **URL** to call, choose the events,
environments, and (optionally) content types it's for, add any custom HTTP headers, and select
**Add webhook**. Copy the **Webhook secret** shown: the receiving system uses it to check requests
really come from OpenCMS.

Events: an entry is published, unpublished or deleted; an entry changes stage; a PDF / Word export
finishes; an asset is uploaded, updated/replaced or deleted; a content release goes out.

- **Content types** (optional): limits `entry.*` events to the selected content types. Leave none
  ticked to receive events for all content types.
- **Custom headers** (optional): sent on every delivery (including tests and retries), e.g.
  `Authorization` for Vercel, Netlify or GitHub Actions deploy hooks. Reserved transport and
  `X-OpenCMS-*` headers cannot be overridden, and sensitive header values (such as `Authorization`,
  tokens or API keys) are masked after saving.

## Checking and managing

- **Edit** changes a webhook's URL, events, environment or content-type filters, and custom headers.
- **Send test** sends a test request.
- **Deliveries** lists recent requests and how they went (**Refresh** updates it). Failed deliveries
  are retried automatically, and **Retry** on any delivery row re-queues it immediately with the
  original payload.
- **Rotate secret** replaces the secret.
- Webhook URLs must be public addresses.

Requests are signed: the `X-OpenCMS-Signature` header carries a timestamp and an HMAC-SHA256 of
`<timestamp>.<body>` made with the secret.
