# Webhooks

A **webhook** tells another system when something happens, by sending it a request.

## Adding one

In **Delivery → Webhooks**, enter a **Webhook name** and the **URL** to call, choose the events and
environments it's for, and select **Add webhook**. Copy the **Webhook secret** shown: the receiving
system uses it to check requests really come from OpenCMS.

Events: an entry is published, unpublished or deleted; an entry changes stage; a PDF / Word export
finishes.

## Checking and managing

- **Send test** sends a test request.
- **Deliveries** lists recent requests and how they went (**Refresh** updates it). Failed deliveries
  are retried a few times.
- **Rotate secret** replaces the secret.
- Webhook URLs must be public addresses.

Requests are signed: the `X-OpenCMS-Signature` header carries a timestamp and an HMAC-SHA256 of
`<timestamp>.<body>` made with the secret.
