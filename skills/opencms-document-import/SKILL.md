---
name: opencms-document-import
description: Convert documents (Word .docx, PDF, Markdown or text) into OpenCMS content - design a content type (schema and form steps) from a document's structure, create entries from documents' contents, and turn a document into a document template (a block template, or a Word template with placeholders). Use when the user wants to bring existing documents into OpenCMS or make a template from one.
---

# Document import

Turns documents into OpenCMS content types, entries and templates. Uses the **opencms-cms**
skill's `opencms.py` for the API (install both skills together; set up the token there first), and
these scripts:

- `scripts/extract_document.py <file>`: the document as JSON (headings, paragraphs, lists, tables,
  nested into sections, each with a ready-made `richText` value). `--outline` for a quick look;
  `--images <folder>` saves a .docx's embedded images; `--tables <folder>` saves each table as a
  CSV file (see **Tables** below).
- `scripts/docx_to_word_template.py <filled.docx> <template.docx> <replacements.json>`: a Word
  template from a filled-in document, by replacing sample values with placeholders.

Reading .docx needs `python-docx` and PDF needs `pypdf` (`pip install python-docx pypdf`). PDFs
give text only: no headings or tables, and scans can't be read. Below, `G` stands for
`python3 ../opencms-cms/scripts/opencms.py` (or `python3 scripts/opencms.py` where this skill was
packaged with its own copy).

## 1. Read the document

```bash
python3 scripts/extract_document.py brief.docx --outline
python3 scripts/extract_document.py brief.docx --images ./brief-images --tables "$(mktemp -d)" > brief.json
```

### Tables

**Rule for Markdown documents (and any document with tables): a table is always imported from a
CSV file, never copied.** Run the script with `--tables <temporary folder>` (as above): each table
block then has a `csv` path (`table-1.csv`, `table-2.csv` … in document order), and the sections'
`richText` leaves those tables out. Put each table in a **table field** (step 2) and, once the
entry exists, import its CSV:

```bash
G import-table <project> <entry id> <table field uid> /tmp/tmp.XXXX/table-1.csv
```

or, while building the values of a new entry, `G read-table <project> <csv path>` gives the
field's `{header, rows}` value. Don't copy a Markdown table's text (`| a | b |`) into any field,
don't put it in rich text, and don't retype its rows: the CSV keeps commas, quotes, escaped pipes
and line breaks in cells exactly. When a table's rows are records that belong in a multiple group
instead (see the table below), build the group items from `read-table`'s `rows`, still reading
from the CSV. The **opencms-spreadsheet-import** skill has the details (sheets, ranges, fixed
columns, appending rows).

## 2. Choose or design the content type

If the user names a content type, or one fits (`G content-types <project>`, then
`G content-type <project> <uid>`), use it. Otherwise design one from the structure, following
`../opencms-cms`:

| In the document | Field |
|---|---|
| The document's title / name | the required `text` title field (`titleField`) |
| A short labelled value ("Customer: Acme") | `text`; `date` for dates; `number` for amounts; `select` for a known set of values; `boolean` for yes / no |
| A section of prose | `multiline` (plain) or `rich_text` (keeps headings, lists, bold) |
| A bulleted list of short items | `text` with `multiple: true` |
| A table of figures or text (budget, schedule, price list) | `table` (columns fixed with `options.columns` when every document has the same ones) |
| A table with one row per thing, each row a record with typed values | `group` with `multiple: true`, one subfield per column, and `"printAs": "table"` so documents print it as a table again (e.g. a revision history) |
| A two-column table of labels and values (document details, contacts) | `group` with one subfield per row, and `"printAs": "table"` (prints labels and values) |
| Sections that repeat with the same shape | a multiple `group`, nested as needed |
| Pictures | `asset` with `options.kind: "image"` (or images inside `rich_text`) |
| A flowchart or process diagram (or a process described step by step that would be clearer as one) | `diagram`, drawn as draw.io XML with the **opencms-diagrams** skill; keep a picture of the original as an `asset` too only if the user wants it |

Use the document's top-level sections as form steps (`formLayout.steps`). Mark fields required
only when every document of this kind has them. Give fields short snake_case uids
(not reserved ones like `status` or `version`).

**Show the user the proposed content type** (fields, types, steps) and adjust before creating it,
unless they said not to. Then `G create-content-type <project> @type.json`; on a 400, fix the
`details.issues` paths and retry.

## 3. Create the entries

Build the values from the extracted JSON: plain text for text fields, a section's `richText` for
rich_text fields, lists for multiple fields, one object per table row for multiple groups (rows
read from the table's CSV). Fill table fields from their CSV files (**Tables** above): create the
entry, then `G import-table` each one. Upload
images first (`G upload <project> <file>`) and use the returned `id` in asset fields or as
`attrs.assetId` of rich text image nodes.

```bash
G create-entry <project> <content type uid> @values.json
```

A new entry is a draft, so missing required values are fine; tell the user which ones are missing.
For several documents, repeat per document and report what was created (titles and ids). Don't
submit for review or publish unless asked.

## 4. Make a template (when asked)

**Word template from the document itself**, best when its look must be kept exactly:

1. Decide each sample value's placeholder (the field uids of the content type). Repeating table
   rows: `{{#group}}` before the first cell's text, `{{/group}}` after the last cell's text, in one
   sample row; remove the other sample rows (map their texts to `""`). For a table field, the
   sample row's cells become `{{#budget.rows}}{{c1}}`, `{{c2}}` … `{{cN}}{{/budget.rows}}`.
2. `python3 scripts/docx_to_word_template.py brief.docx brief-template.docx replacements.json` and
   check `notFound`.
3. `G upload-word-template <project> <content type uid> "<name>" brief-template.docx`, and check the
   response's `warnings` (placeholders that match no field).

Word templates export Word only and can't fill in pictures, except diagram fields (`{{field}}`
on its own line prints the diagram). For PDF output or images, build a
**block template** instead: headings as `heading` blocks, values as `text` blocks with
placeholders, prose as `richText`, lists as `list`, table fields as `tableField`, multiple groups
as `table` with a `path`, repeating
sections as `repeat` (see `../opencms-cms`), then
`G create-template <project> <content type uid> "<name>" --definition @template.json`.

## 5. Check the result

Export one entry with the new template (**opencms-word-export** skill, or
`G export <project> <entry id> --template "<name>" --out ./`) and compare it with the original.
