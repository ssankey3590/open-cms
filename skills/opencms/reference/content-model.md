# Content model reference

## A content type

```json
{
  "title": "Press release",
  "uid": "press_release",
  "description": "News for the website",
  "titleField": "headline",
  "schema": [ /* fields, below */ ],
  "formLayout": { "steps": [ { "title": "Basics", "fields": ["headline", "date"] }, { "title": "Body", "fields": ["body"] } ] }
}
```

- `uid` (optional, made from the title): lowercase letters, digits and `_`, starting with a letter.
  It can't change later.
- `titleField` (default `"title"`): a **top-level, required, single-value `text`** field. Its value
  names each entry.
- `singleton` (optional boolean, default `false`): when `true`, the content type allows at most one
  live entry (such as Site Settings or Homepage), rejects a second create or conflicting Trash
  restore with 409 `singleton_exists`, and exposes `GET /v1/delivery/content-types/:uid/singleton`
  and a no-`id` GraphQL query.
- `formLayout` (optional): steps listing **top-level** field uids. Fields left out go into the last
  step. Omit it for a single-page form.
- Without `schema`, a content type starts with one required `title` text field.

## Fields

Every field has `uid`, `displayName` and `type`; optional on all: `helpText` (≤ 500),
`required`, `multiple` (a list of values), `localized` (translatable; top-level fields only).
`text` and `number` fields also take `unique` (see below).

| type | Extra keys | Entry value | Notes |
|---|---|---|---|
| `text` | `defaultValue?`, `options: { minLength?, maxLength? (≤ 1000), format?: "email" \| "url" \| "slug" \| "regex", pattern?, patternMessage?, slugSource?, markdown? }` | `"string"` | `pattern` (≤ 500, only with `format: "regex"`): RE2 syntax, matched against the whole value. `slugSource` (only with `format: "slug"`): sibling single-value text field uid to auto-generate slugs from. `markdown`: see below |
| `multiline` | `defaultValue?`, `options: { maxLength? (≤ 50000), markdown? }` | `"string"` (newlines kept) | `markdown`: see below |
| `rich_text` | — | ProseMirror JSON, see below | Can't be `multiple` |
| `number` | `defaultValue?`, `options: { min?, max?, integer? }` | `12.5` | |
| `boolean` | `defaultValue?` | `true` / `false` | Can't be `required` or `multiple` |
| `date` | `defaultValue?`, `options: { includeTime?, min?, max? }` | `"2026-10-30"` or `"2026-10-30T14:30:00Z"` | With `includeTime: true`, ISO-8601 date-times are normalized to canonical UTC `YYYY-MM-DDTHH:mm:ssZ` |
| `select` | `defaultValue?`, `options: { choices: [{ "value": "live", "label": "Live" }] }` (1–200) | the choice's `value` | `multiple` → list of values, each once |
| `taxonomy` | `taxonomy: "categories"`, `options?: { minItems?, maxItems? }` | a term `uid` (or list when `multiple`) | terms come from the project's taxonomy (`taxonomies`); `minItems` / `maxItems` only with `multiple` |
| `reference` | `refTo: ["author"]` (content type uids, 1–10) | an entry id `"6720…"` | must exist in the project |
| `asset` | `options: { kind?: "image" }` | an asset id (from `upload`), or `{ "assetId": "…", "caption": "…" }` | a caption is printed under the picture; see Captions |
| `table` | `options: { columns?: ["Item", "Price"], maxRows? (≤ 1000) }` | `{ "header": ["Item", "Price"], "rows": [["Tea", "2.50"]] }` or `null` | can't be `multiple`; see below |
| `diagram` | none | `{ "xml": "<mxfile>…</mxfile>", "caption"?: "…" }` or `null` | a draw.io diagram; can't be `multiple`; see below |
| `auto_id` | `options: { prefix, digits?, start?, recount?: "manual" \| "on_remove" }` | `"CAD-007"` or `null` | numbers the items of its list of groups; see Auto IDs |
| `parent_id` | none | another item's ID, or `null` | goes in a list with an Auto ID; see Auto IDs |
| `child_ids` | none | `["CAD-2", "CAD-3"]` | worked out by the server; see Auto IDs |
| `group` | `fields: [ … ]` (≥ 1), `printAs?: "table"` | `{ "subfield": value, … }` | `required` only with `multiple`; `printAs`: see below |
| `blocks` | `blocks: [{ "uid", "displayName", "type": "group", "fields": [ … ], "titleField"?, "startsSection"? }]` (1–20), or `library: true` | `[{ "_block": "quote", "text": "…" }, …]` | always a list; no blocks inside blocks; `startsSection: true`: each block of that type starts a new section in the entry editor (editor display only); `library`: see Flexible documents |
| `global_field` | `globalFieldUid: "address"`, `printAs?: "table"` | like a group | the global field must exist |

With `multiple: true` the value is a list: `["a", "b"]`, or a list of objects for groups.

`"markdown": true` in a `text` or `multiline` field's options means its value is Markdown
(CommonMark plus `~~strikethrough~~`), still a plain string: write `"We **must** ship.\n\n- Tea"`.
Single-line text holds inline formatting only (bold, italics, code, strikethrough, links). Forms
show a **Preview Markdown** box; documents print it formatted in a `richText` block (the default
template does) and as plain text, without the Markdown, in a `{{placeholder}}` and a Word
template; Markdown templates and exports keep the Markdown; the Delivery API returns it as typed.
HTML in it is shown as text, pictures as their alt text, and links only to `http(s):` and
`mailto:`. Not with a `format`, `multiple` or on the title field (400 `invalid_schema`). Set it
with `markdown-field <project> <schema> <field path>` (`--off` to undo; the schema as for
`copy-field`). Prefer it over `rich_text` when the text comes as Markdown and needs no pictures.

`"unique": true` on a top-level `text` or `number` field of a content type means no two entries
of it may hold the same value: a save that repeats one is refused (400 `invalid_entry`, the field's
error `Already used by "<title>"`), drafts included. Text is compared without case, spaces around
it or differences in how accents were typed; empty values reserve nothing; entries in the Trash
don't hold theirs (restoring one whose value was taken meanwhile: 409 `unique_conflict`). Not on
lists, translatable or Markdown text, inside groups or blocks, in global fields or sections (400
`invalid_schema`). Making a field unique while entries share a value is refused with 409
`duplicate_values`, listing them. Set it with `unique-field <project> <content type> <field>`
(`--off` to undo).

`"printAs": "table"` on a group (or global field) changes only how the generated document shows
it: a list of groups as a table with a row per item and a column per field (a single group inside
it adds columns; tables, diagrams, images and lists are left out), a single group as a two-column
table of field names and values. The form and the values stay the same. Set it with
`print-as-table <project> <content type> <field>` (`--off` to undo).

To move a field into a group or out of one, use `move-field <project> <content type> <field path>
--into <group path>` (top level: leave `--into` out): every entry's values move with it, also in its
history and published copies. With `--global`, the first name is a global field's uid and the move
is inside it: values move in every content type that uses it. Inside a team section:
`move-section-field <team> <section> <field path> --into <group path>` (values move in its pages). A plain schema update that moves a
field instead hides its values.

To copy a field (with a group's fields or a blocks field's block types) as the builder's **Copy**
and **Paste** do, use `copy-field <project> <source> <field path> [--to <schema>] [--to-project
<project>] [--into <path>] [--after <uid>]`. A schema is named by a content type's uid,
`global:<uid>` or `section:<uid>` (a section of the project's team); `--to` defaults to the source,
so leaving it out duplicates the field. `--into` a blocks field's path pastes a group or block type
(`sections.hero`) as a block type; anywhere else a block type becomes a group. A uid that's taken
there gets a new one and a taken name gets " (copy)"; it's translatable only at the top level. It's
refused where the schema can't have it (a reference in a section, a blocks field inside a block,
a global field or blocks field in a global field, a list with Auto IDs inside another list or
modular blocks). Values aren't copied: it's a new field.

Limits and rules: at most 250 fields in all, groups nested at most 4 deep, uids unique among
siblings. Reserved uids: `id uid version locale status workflow_stage content_type project_id
created_at created_by updated_at updated_by published_at publish_details` (and JavaScript names
like `constructor`). Unknown keys are refused.

### Example schema

```json
[
  { "uid": "headline", "displayName": "Headline", "type": "text", "required": true, "localized": true },
  { "uid": "date", "displayName": "Release date", "type": "date", "required": true },
  { "uid": "release_status", "displayName": "Status", "type": "select",
    "options": { "choices": [ { "value": "draft", "label": "Draft" }, { "value": "final", "label": "Final" } ] } },
  { "uid": "summary", "displayName": "Summary", "type": "multiline", "options": { "maxLength": 500 } },
  { "uid": "body", "displayName": "Body", "type": "rich_text" },
  { "uid": "contacts", "displayName": "Press contacts", "type": "group", "multiple": true, "fields": [
      { "uid": "name", "displayName": "Name", "type": "text", "required": true },
      { "uid": "email", "displayName": "Email", "type": "text", "options": { "format": "email" } } ] },
  { "uid": "hero", "displayName": "Hero image", "type": "asset", "options": { "kind": "image" } }
]
```

### Entry values for that schema

```json
{
  "headline": "OpenCMS launches 2.0",
  "date": "2026-11-02",
  "release_status": "final",
  "summary": "Short text.\nSecond line.",
  "body": { "type": "doc", "content": [
    { "type": "heading", "attrs": { "level": 2 }, "content": [ { "type": "text", "text": "What's new" } ] },
    { "type": "paragraph", "content": [ { "type": "text", "text": "Faster " }, { "type": "text", "text": "exports", "marks": [ { "type": "bold" } ] } ] },
    { "type": "bulletList", "content": [ { "type": "listItem", "content": [ { "type": "paragraph", "content": [ { "type": "text", "text": "Word templates" } ] } ] } ] }
  ] },
  "contacts": [ { "name": "Ada", "email": "ada@example.com" } ],
  "hero": "<asset id from upload>"
}
```

## Rich text

ProseMirror JSON: `{ "type": "doc", "content": [ blocks ] }`. Blocks: `paragraph`, `heading`
(`attrs.level` 2–4), `bulletList` / `orderedList` (of `listItem`, each holding blocks),
`blockquote`, `image` (`attrs: { "assetId": "<asset id>", "alt": "…", "caption"?: "…" }`), `diagram`
(`attrs: { "xml": "<mxfile>…</mxfile>", "caption"?: "…" }`, a draw.io diagram like a diagram field's
value: the server draws it on save and adds `id`, `width` and `height`; at most 20 per field). Inline: `text` (with `marks`: `bold`,
`italic`, `underline`, `strike`, `code`, `link` with `attrs.href` http(s) or mailto) and
`hardBreak`. Anything else is refused; `null` means empty (no text, images or diagrams).
`import-diagram` / `export-diagram` work on rich text fields too (see the **opencms-diagrams** skill).

## Captions

Every picture can have a caption: one line of text (at most 500 characters, spaces trimmed),
printed under it in PDF, Word and Markdown documents (in Markdown as a `<figure>` with a
`<figcaption>`) and sent with it to websites. An image or file field's value becomes
`{ "assetId": "<asset id>", "caption": "The new pier" }`; with an empty caption it's saved as the id
alone. Diagram values and rich text `image` / `diagram` attributes take a `"caption"` of their own.
`set-caption <project> <entry> <field> "The new pier" [--number N]` sets one without rewriting the
value (`--number`: which image of a list, or which picture of a rich text field, counting images
and diagrams in order; `""` removes it), and `import-diagram … --caption "…"` captions an imported
diagram. The Delivery API gives each asset and diagram a `caption` (`""` when none).

## Tables

A `table` value is `{ "header": [column names], "rows": [[cell, …], …] }`: cells are text (numbers
are turned into text), each row has at most as many cells as the header (shorter rows are padded),
at most 30 columns, 1000 rows (or `maxRows`) and 2000 characters per cell. `null` means empty; a
required table needs a row with a filled-in cell. With `options.columns`, the header must be
exactly those columns before review and publishing (drafts may differ while being fixed).

Fill tables from files, not by retyping: `import-table <project> <entry> <field> file.xlsx|.csv`
reads a spreadsheet into an entry's table field (`--sheet`, `--range A1:D20`, `--no-header`,
`--append`), and `read-table <project> file` prints the value for new entries. See the
**opencms-spreadsheet-import** skill. Table fields can't be queried in the Delivery API.

## Diagrams

A `diagram` value is `{ "xml": "<mxfile>…</mxfile>" }`: draw.io's XML (what a `.drawio` file holds,
at most 1,000,000 characters). On every save the server draws it with draw.io and adds the
picture's `id` (the XML's sha256), `width` and `height`; anything else you send is ignored, and XML
draw.io can't draw is refused (400 `invalid_entry` naming the field). `null` means empty.
`import-diagram <project> <entry> <field> flow.drawio` puts a file in an entry's field,
`render-diagram <project> flow.drawio --out flow.png` shows the picture first, and
`export-diagram <project> <entry> <field> --out ./` saves the field's diagram as a `.drawio` file. The
**opencms-diagrams** skill explains the XML. Diagram fields can't be queried in the Delivery API,
which returns `{ "xml", "caption", "image": { "url", "width", "height" } }`.

## Auto IDs

A list of groups (a `group` field with `multiple: true`) can number its items: one `auto_id` field
in it, and optionally one `parent_id` and one `child_ids` field, all directly in its `fields`:

```json
{ "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [
  { "uid": "id", "displayName": "ID", "type": "auto_id",
    "options": { "prefix": "CAD-", "digits": 3, "start": 1, "recount": "manual" } },
  { "uid": "parent", "displayName": "Parent ID", "type": "parent_id" },
  { "uid": "children", "displayName": "Child IDs", "type": "child_ids" },
  { "uid": "name", "displayName": "Name", "type": "text" } ] }
```

Each item's ID is the prefix and its number, padded with zeros to `digits` (`"CAD-007"`), counting
from `start`. `prefix` is required: letters, digits, spaces and `-` `_` `.` `/` `:` only, at most 30
characters. `digits` is 1–10 (default 1), `start` a whole number from 1 (default 1). `recount` is
`"manual"` (Keep IDs, the default: a number an item had is never given out again) or `"on_remove"`
(Recount automatically: the gaps close on every save).

The uid `id` is allowed for an Auto ID (it's reserved for every other field). A list has one of
each of the three fields, and none of them can be `required`, `multiple`, `unique` or `localized`;
a list with an Auto ID can't be translatable, inside another list, or in a block, a global field or
a section (400 `invalid_schema`). Set them up with

`auto-id-field <project> <content type> <list> --prefix "CAD-" [--digits 3] [--start 1]
[--recount automatic] [--parent] [--children]`

whose `<list>` is a top-level group with multiple items: it puts the Auto ID first in the list
(replacing its settings if it has one), then Parent ID and Child IDs, in that order even when one is added later. Changing the prefix, digits or start of a list whose items have IDs rewrites them: 409
`breaking_changes` until `--acknowledge`. The values are under "Auto IDs in entries".

## Flexible documents

A content type becomes a flexible document with one top-level blocks field marked
`"library": true`: its block types are then the **team's sections**, which the server puts in on
every save (send `"blocks": []`), and writers add pages (one section each) as they write. Each
page starts on a new page in exported documents, under its title.

```json
{ "uid": "pages", "displayName": "Pages", "type": "blocks", "library": true, "blocks": [] }
```

A page's value is a block item: `{ "_block": "text", "title": "Background", "body": { …rich text } }`.
Add one with `add-page <project> <entry> <section uid> --values '{…}'` (or MCP `opencms_add_page`).

Sections are team-level (`sections <team>`): `{ "uid", "title", "description", "titleField"?,
"fields": [ … ] }`. `titleField` names a single-line text field that titles each page. Their fields
follow the rules above, but can't be references, global fields, blocks or translatable (a section
is shared by all the team's projects; make the whole pages field translatable instead). Teams start
with `text` (title, `body` rich text), `table` (title, `table`, `notes`), `diagram` (title, `diagram`,
`notes`), `image` (title, `image`, `notes`) and `key_facts` (title, `facts`: a list of `item` /
`detail`). Changing a section (team admins: `create-section`, `update-section`, `delete-section`)
updates every flexible content type of the team's projects; changes that affect existing pages need
`--acknowledge` like content type changes. Library files (`export-library`, `import-library`) carry
the sections too, and importing one applies the same check.

When a kind of flexible document has settled, `content-type-from-entry <project> <entry> "<name>"`
makes a fixed content type shaped like that entry: its fixed fields, then one `group` per page (uid
from the page title, holding the section's fields except the page title) and one form step per
page, plus a draft copy of the entry (`--no-copy` for the content type only).

## Reusable blocks

A reusable block is a block type defined once for the project (`reusable-blocks <project>`):
`{ "uid", "title", "description", "titleField"?, "fields": [ … ], "version" }`. Its fields follow the
block type rules above, and can't be global fields or translatable or unique. A blocks field offers
one as a block type with `source`, naming the block and the version; the server puts that version's
fields (and title field) in on every save, so send `"fields": []`:

```json
{ "uid": "media", "displayName": "Media", "type": "group", "fields": [], "source": { "uid": "media_panel", "version": 2 } }
```

`add-reusable-block <project> <content type> <blocks field> <block>` adds one at its latest version.
Saving the block (`update-reusable-block`) makes a new version and changes no content type: show the
user what it would change with `reusable-block-updates`, then `apply-reusable-block` (`--content-types`,
`--acknowledge` for changes that affect entries). Fields moved in the block (`moves`, from its
fields) take their values along when content types are updated. Entries' values are like any
block's: `{ "_block": "media", "caption": "…" }`.

## Global fields

`{ "title": "Address", "uid": "address", "schema": [ … ] }`. They can't contain global fields or
blocks. A content type uses one with `{ "uid": "office_address", "displayName": "Office address",
"type": "global_field", "globalFieldUid": "address" }`.

## Entries

- `create-entry` makes a **draft**: required fields may be empty, but every given value must be
  valid. Unknown field uids are ignored.
- `workflow … in_review` (needs every required field), then `approved` by a reviewer; `draft` sends
  it back. Editing an approved entry returns it to draft.
- `publish` copies the saved entry (fully valid, not necessarily approved) to environments.
- Translations: only `localized` fields, per locale code (`translate-entry … fr-fr {...}`).

### Auto IDs in entries

An item of a list with an Auto ID holds its ID under the Auto ID's uid: a string (`"CAD-007"`) or
`null`. Leave it out (or send `null`) and the server numbers the item on save, after the highest
number the list has ever given out. `parent` holds another item's ID or `null`; `children` is
worked out by the server from the parents and is ignored when sent (leave it out).

```json
{ "title": "Harbor plan", "tasks": [
  { "id": "CAD-1", "name": "Dredge", "parent": null },
  { "id": "CAD-2", "name": "Pilings", "parent": "CAD-1" } ] }
```

An ID the list's prefix and digits don't write (`"CAD-7"` where the list writes `"CAD-007"`), or one
an earlier item already has, is refused (400 `invalid_entry`, keyed `tasks.0.id`), as is a parent
that no item has, the item's own ID, or one that makes a loop. Every entry carries `idCounters`,
the highest number each list has given out (`{ "tasks": 2 }`); the server keeps it, so an ID is
never given out twice.

Number a list's items again with `recount-ids <project> <entry> <list> [--mode gaps|order]`: `gaps`
closes the gaps between their numbers, keeping their order (CAD-2, CAD-5 → CAD-1, CAD-2); `order`
numbers them by their place in the list. Parent IDs follow their items; the history records the save
as `ids_recounted`. It's an edit of the entry (403 without the right to edit it), so the entry's
`version` is sent (409 `stale_version`), and 400 when the field isn't a list with an Auto ID.
