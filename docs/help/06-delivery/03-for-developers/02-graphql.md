# GraphQL

The same published content is available through GraphQL, with the same delivery tokens:

```graphql
# POST /v1/delivery/graphql
{
  articleList(where: { title: { contains: "launch" } }, limit: 10) {
    total
    items { id title fields { title author { fields { name } } hero { url(w: 400) } } }
  }
}
```

- Each content type has two root fields: one entry (`article(id:)`) and a list (`articleList`).
- Filters are typed per content type, with the same rules as the REST API.
- References resolve to the linked entries directly.
- The schema follows the content model, and GraphQL tools can explore it (introspection is on).
  Items in Auto ID lists expose `id` and `parent` as `String`, and `children` as `[String]`.
- Queries only, with limits on depth and size.
