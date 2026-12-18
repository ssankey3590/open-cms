# Taxonomies

A **taxonomy** is a project-wide vocabulary of hierarchical terms — such as categories, topics, or
regions — that any content type in the project can reference through a **Taxonomy** field.

## Managing taxonomies

Open **Content model** → **Taxonomies** (requires the *Manage taxonomies* permission, held by
Admins and Owners by default).

- **Create** a taxonomy with a name (its `uid` is generated automatically and stays fixed for API
  clients).
- **Add terms** inside the taxonomy editor. Each term has a name, a `uid`, and an optional **Parent
  term** (up to 5 levels deep, with cycles prevented automatically).
- **Delete** is blocked while any content type, global field, or reusable block references the
  taxonomy.

## Using taxonomy fields in content types

Add a **Taxonomy** field in the schema builder and choose which project taxonomy it uses:

- **Single value** stores one term `uid` (such as a primary category).
- **Multiple values** stores a list of unique term `uid`s (such as tags), with optional minimum and
  maximum term counts.

In the entry editor, editors pick terms from a searchable hierarchical dropdown. On the **Entries**
tab, you can filter entries by taxonomy and term — choosing a parent term automatically includes
entries tagged with any of its child terms.

## Delivery API & GraphQL

- `GET /v1/delivery/taxonomies` and `GET /v1/delivery/taxonomies/:uid` return the project's
  taxonomies and their term trees for building navigation and filters.
- Query published entries by exact term (`$eq`, `$in`) or hierarchically across a term and all of
  its descendants with `$under` (REST `where`) or `under` (GraphQL `TaxonomyFilter`).
