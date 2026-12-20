# The Delivery API

Read published entries with plain HTTP requests:

```bash
curl -H "Authorization: Bearer gdt_…" https://cms.example.com/v1/delivery/content-types/article/entries
```

| Endpoint | Returns |
|---|---|
| `GET /v1/delivery/content-types` | Every content type with its fields |
| `GET /v1/delivery/content-types/:uid/entries` | Published entries, with `where`, `order`, `limit`, `skip`, `count`, `include`, `locale` |
| `GET /v1/delivery/content-types/:uid/entries/:id` | One published entry |
| `GET /v1/delivery/locales` | The project's languages |

- **Filtering**: `where` is JSON, such as `{"price":{"$gte":10}}`. Operators: `$eq $ne $lt $lte $gt
  $gte $in $nin $exists $contains $startsWith $and $or`. For a list with Auto IDs, filter its
  items by ID or parent, for example `where={"tasks.parent":"CAD-1"}` or
  `where={"tasks.id":{"$in":["CAD-1","CAD-9"]}}`.
- **Linked entries**: `include=author` replaces the author reference with the author's entry, up to
  three links deep.
- **Languages**: `locale=fr-fr` returns translated values, falling back for anything not translated,
  and evaluates `where` filters and `order` sorting on translatable fields in that language. When an
  entry is published only in specific languages, requests fall back along the locale chain to the
  first published language (add `strictLocale=true` to require the exact requested language).
- **Files and images** come with public URLs. Images resize through the URL, such as `?w=400&format=webp`.
  Each comes with the `caption` the entry gives it (`""` when none); so do diagrams, and images in
  rich text that have one.
- **Documents**: published entries can also be rendered as PDF, Word or Markdown (a .md file, or a zip when it has pictures) through the API.

Requests are limited per token (600 a minute by default).
