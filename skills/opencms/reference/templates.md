# Document templates reference

A block template is `{ "layout": [blocks], "theme": {...}, "page": {...} }`. Create one with
`create-template <project> <content type> "<name>" --definition @template.json` (it starts from
the generated default if you leave `--definition` out). Paths that don't match fields are warnings,
not errors; check the returned `warnings`.

## Placeholders (in any `text`, heading, column, header or footer)

`{{field}}`, `{{group.field}}`, `{{field|fallback text}}`; inside a `repeat` or a `table` with a
`path`, the item's alias: `{{item.field}}`, `{{item.$index}}` (1, 2, 3…), `{{item.$block}}` (a
block's type). Page header and footer also take `{{$page}}`. Choices print their label, booleans
Yes / No, references the linked entry's title, files their title, rich text as plain text. A table
field prints nothing in a placeholder: use a `tableField` block; a diagram field neither: use an
`image` block.

## Blocks

Every block may have `"only": "pdf"` or `"only": "docx"`.

| Block | JSON |
|---|---|
| Heading | `{ "type": "heading", "level": 1-4, "text": "{{title}}", "numbered": true, "numbering": { … }, "pageBreakBefore": false }` (see Heading numbers) |
| Text | `{ "type": "text", "text": "Prepared for {{customer}}", "style": "body", "emptyText": "—" }`; styles: `body title subtitle label value caption muted bullet` |
| Formatted text (a rich text field, or a text field with `markdown`) | `{ "type": "richText", "path": "body", "emptyText": "" }` |
| Image or diagram | `{ "type": "image", "path": "hero", "width": 60, "caption": "…" }`: an image file field or a diagram field (width: % of the text width) |
| List | `{ "type": "list", "path": "tags", "ordered": false, "emptyText": "None" }` |
| Table field | `{ "type": "tableField", "path": "budget", "emptyText": "—", "emptyCell": "" }`: a table field with its own columns and rows |
| Table | `{ "type": "table", "path": "contacts", "alias": "row", "columns": [ { "header": "Name", "text": "{{row.name}}" } ], "emptyText": "No contacts" }`, or fixed `"rows": [["a", "b"]]` (≤ 12 columns, ≤ 50 rows); `"labelColumn": true` leaves out the header row and shows the first column as labels (e.g. fixed rows `[["Owner", "{{details.owner}}"], …]`) |
| Repeat | `{ "type": "repeat", "path": "events", "alias": "event", "children": [ … ] }` |
| If | `{ "type": "if", "path": "summary", "children": [ … ] }`; with `"equals": "final"` (a select's value, or a block type with `path: "item.$block"`, which always needs one: without it every block type passes) and/or `"not": true` |
| Cover page | `{ "type": "cover", "children": [ … ] }` (followed by a page break) |
| Context diagram | `{ "type": "diagram", "kind": "context", "path": "events", "from": "from_party", "to": "to_party", "label": "{{title}}" }` |
| Table of contents | `{ "type": "toc" }` (Word fills it in) |
| Page break | `{ "type": "pageBreak" }` |

### Heading numbers

`"numbered": true` numbers a heading in outline order (1, 1.1, 1.1.1 …; a level not numbered
yet shows as 0), printed one space before its text. `"numbering"` (only on a numbered heading,
every key optional) changes how:

| Key | Meaning |
|---|---|
| `style` | How this level counts: `decimal` (1, 2, 3; the default), `upper-alpha` (A, B … Z, AA), `lower-alpha`, `upper-roman` (I, II, III), `lower-roman`. Headings under it show this level's part in its style (`A.1`) |
| `format` | The number's text, the last `#` standing for it (≤ 40 characters): `"Section #"`, `"Appendix #:"`, `"#."`, `"(#)"` |
| `levelOnly` | `true`: only this level's part (`b`), not the whole outline (`2.b`) |
| `start` | Sets the number by hand: dotted numbers ending at this level, at most one per level (`"2.1"` on a level 2 heading sets both levels, `"4"` only its own). The next headings count on from it. Always digits, whatever the style: `"2.1"` in `lower-roman` prints `2.i` |
| `hidden` | `true`: the heading counts but prints no number, so headings under it still number from it |

For "Chapter 2" headings typed by hand with subheadings 2.1, 2.2 …: make the level 1 heading
numbered with `{ "hidden": true, "start": "2" }` (the next level 1 counts on to 3), or give
the first subheading `{ "start": "2.1" }`.

A flexible document's pages print in the generated template as a repeat over the pages field,
one `if … $block` per section, each starting with `{ "type": "heading", "level": 2,
"pageBreakBefore": true, "text": "{{pages_page.title|Text}}" }`. A template of its own does the
same to keep each page on a new page.

## Theme and page

```json
"theme": { "headingFont": "Arial", "bodyFont": "Arial", "color": "#1E293B", "fontSize": 11 },
"page": { "size": "A4", "margins": { "top": 20, "right": 20, "bottom": 20, "left": 20 },
          "header": { "left": "{{title}}", "right": "" }, "footer": { "left": "", "right": "Page {{$page}}" } }
```

Fonts: Arial, Verdana, Helvetica, Georgia, Times New Roman, Courier New. Margins in mm; size `A4`
or `Letter`. Limits: 500 blocks, 8 levels of nesting, 5000 characters per text.

## Word templates

Instead of blocks, a `.docx` with placeholders can be uploaded
(`upload-word-template <project> <content type> "<name>" file.docx`). It exports as Word only.
Syntax: `{{field}}`, `{{group.field}}`, `{{#list}}…{{/list}}` (repeat), `{{.}}` (a plain list's
item), `{{#field}}…{{/field}}` / `{{^field}}…{{/field}}` (shown when filled in / not),
`{{#field=Label}}…{{/field=Label}}` (a choice's **label**), `{{#$block=uid}}` inside a blocks loop,
and `{{$title}}`, `{{$locale}}`, `{{$date}}`. A table field: `{{#budget.rows}}{{c1}}`, `{{c2}}` …
`{{/budget.rows}}` in the cells of one Word table row repeats that row per table row
(`{{#cells}}{{.}}{{/cells}}` for every cell, `{{#budget.header}}{{.}}{{/budget.header}}` the column names). A diagram
field's `{{process_flow}}` becomes the diagram's picture (put it on a line of its own); no other images. `starter-word-file` downloads one with
every placeholder of a content type. The upload response lists `warnings` for placeholders that
match no field.
