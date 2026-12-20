# Search, field projection, Sync API, and API Explorer

The Delivery API supports full-text search, field projection, incremental synchronization, and an
in-app **API Explorer** on the project's **Delivery** tab.

## Full-text search (`?q=`)

Pass `?q=<term>` to `GET /v1/delivery/content-types/:uid/entries` (or `/v1/preview/…`) to match
entries case-insensitively across their title and text fields:

```
GET /v1/delivery/content-types/article/entries?q=harbor
```

In GraphQL, pass `q: "harbor"` to any `*List` query field:

```graphql
{
  articleList(q: "harbor", limit: 10) {
    total
    items { id title }
  }
}
```

## Field projection (`?only=` / `?except=`)

Trim response payloads by listing top-level field uids to keep (`only`) or omit (`except`) on list,
single-entry, and singleton endpoints:

```
GET /v1/delivery/content-types/article/entries?only=title,summary
GET /v1/delivery/content-types/article/entries/123?except=body
```

Passing both `only` and `except` together, or naming an unknown field uid, returns `400 invalid_query`.

## Sync / Delta API (`GET /v1/delivery/sync`)

Use the Sync API to keep a local cache or static build up to date without re-fetching every entry:

1. **Initial sync**: call `GET /v1/delivery/sync?initial=true` (optionally with `contentType` and
   `limit`, up to 100). If `hasMore` is `true`, follow `nextPageToken` until `hasMore` is `false`.
2. **Incremental delta sync**: store the returned `syncToken` and later call
   `GET /v1/delivery/sync?syncToken=<token>`. The response returns newly published or updated
   entries (`type: "entry"`) as well as unpublished or trashed entries (`type: "deleted_entry"`),
   plus a fresh `syncToken`.

Sync tokens are signed and scoped to one project and environment; tampered or wrong-environment
tokens are rejected with `400 invalid_sync_token`.

## API Explorer

On the project's **Delivery** tab, the **API Explorer** card lets you paste a delivery token
(`gdt_…`) and interactively run REST entry queries, Sync / Delta calls, and GraphQL queries right
in the browser. The token stays in memory for your current view and is never saved.
