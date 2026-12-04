---
name: opencms-spreadsheet-import
description: Bring spreadsheet data (Excel .xlsx, CSV or TSV files) and tables from documents (Markdown, Word) into OpenCMS table fields, so they appear as tables in entries, exported Word / PDF documents and the Delivery API, and export table fields back out as Excel or CSV files. Use when the user wants data from a spreadsheet in an entry or document, wants to add or replace a table in OpenCMS, is importing a document that contains tables, or wants a table from an entry as a spreadsheet.
---

# Spreadsheet import

OpenCMS has a **table** field type: a header row and rows of text cells. Editors can add rows
and columns in the entry form, or import a spreadsheet; documents print it as a table. This skill
gets spreadsheet data into those fields **from the file itself**, never by retyping or pasting cell
text. Uses the **opencms-cms** skill's `opencms.py` (install both skills together, or use the
packaged copy in `scripts/`; set up the token there first). Below, `G` stands for
`python3 ../opencms-cms/scripts/opencms.py` (or `python3 scripts/opencms.py` where this skill was
packaged with its own copy).

The server reads the files, exactly as the app's **Import spreadsheet** button does: every sheet
of an .xlsx, or a .csv / .tsv (UTF-8 or Excel's Windows encoding). Cells come back as displayed
text: numbers without rounding noise, dates as `YYYY-MM-DD`, percentages with `%`, a formula's
last calculated value. Old `.xls` and `.ods` files can't be read: ask the user to save them as
.xlsx or .csv.

## 1. Look at the spreadsheet

```bash
G read-spreadsheet "<project>" costs.xlsx                   # every sheet, first 50 rows each
G read-spreadsheet "<project>" costs.xlsx --sheet "Q4" --max-rows 200
```

Each sheet has `name`, `rows` (lists of cell text), `rowCount`, and `hidden` / `truncated` when
they apply. Decide with the user, when it isn't obvious, which sheet and which cells hold the
table (`--range B3:F40`, or `B:F` for whole columns), and whether its first row holds the column
names (otherwise pass `--no-header`).

## 2. Find (or add) the table field

`G content-type "<project>" <uid>` shows the schema. A table field looks like

```json
{ "uid": "budget", "displayName": "Budget", "type": "table" }
{ "uid": "prices", "displayName": "Prices", "type": "table", "options": { "columns": ["Item", "Price"], "maxRows": 100 } }
```

With `options.columns` the columns are **fixed**: imported columns are matched by name (ignoring
case), or taken in order when no name matches, and other columns are left out. Without it, the
table takes the spreadsheet's columns.

If the content type has no table field for this data, propose adding one (show the user the
field), then `G update-content-type "<project>" <uid> '{"schema": [...]}'` with the field appended.
Adding an optional field isn't a breaking change.

**Table field or group list?** A table field suits data that's read as a table: a budget, a price
list, a schedule, figures from a report; columns can differ between entries. When each row is a
*record* the CMS should understand (typed dates, numbers or choices, validation, querying through
the Delivery API, or a row shown as its own section), use a `group` with `multiple: true` and
build its items from `read-table`'s rows instead.

## 3. Import

Into an existing entry (saves it; the previous table is replaced unless `--append`):

```bash
G import-table "<project>" <entry id> budget costs.xlsx --sheet "Q4" --range A1:D30
G import-table "<project>" <entry id> details.prices prices.csv --append     # inside a group: group.uid
```

It prints the columns, the number of rows and anything `truncated` (rows or columns past the
limits). Tell the user what was imported and anything left out.

For a new entry, read the table first and put it in the values:

```bash
G read-table "<project>" costs.xlsx --sheet "Q4" > budget.json      # {"table": {"header", "rows"}, …}
G create-entry "<project>" plan '{"title": "Q4 plan", "budget": <the "table" value>}'
```

`read-table --columns "Item,Price"` fits the data to a field's fixed columns.

## Tables in documents (Markdown, Word)

When converting a document into OpenCMS content, **every table goes through a CSV file**:

1. Read the document with the **opencms-document-import** skill's script and a temporary folder
   for tables:

   ```bash
   python3 ../opencms-document-import/scripts/extract_document.py notes.md --tables "$(mktemp -d)"
   ```

   Each table block gets a `csv` path (`table-1.csv`, `table-2.csv` … in document order), and the
   section's `richText` leaves those tables out.
2. Import each CSV into its table field: `G import-table "<project>" <entry id> <field> <csv path>`
   (or `read-table` for a new entry).

Never copy a Markdown table's text (`| a | b |`) into a field or a rich text value, and don't
rebuild the rows by hand: the CSV keeps commas, quotes, pipes and line breaks in cells intact.

## 4. Check the document

The generated default template prints table fields as tables. A custom block template needs a
**Table field** block: `{ "type": "tableField", "path": "budget", "emptyText": "—" }`. A Word
template repeats a Word table row per table row with `{{#budget.rows}}{{c1}} … {{c3}}{{/budget.rows}}`
in that row's cells (`{{#cells}}{{.}}{{/cells}}` prints every cell, `{{#budget.header}}{{.}}{{/budget.header}}`
the column names). Export one entry (**opencms-word-export** skill, or
`G export "<project>" <entry id> --out ./`) to check the result.

## 5. Export a table as a spreadsheet

To give the user an entry's table as a file (to work on in Excel, or to send on):

```bash
G export-table "<project>" <entry id> budget --out ./                  # Excel: "<entry title> - Budget.xlsx"
G export-table "<project>" <entry id> details.prices --format csv --out prices.csv
```

The server writes the file exactly as the table's **Export spreadsheet…** button does: in the
workbook the column names are bold on a frozen first row, whole numbers and plain decimals are
numbers, and nothing runs as a formula; a CSV file is UTF-8 with a byte order mark, and a cell
that starts like a formula gets an apostrophe in front. It prints the file's `path`, the columns
and the number of rows. Exporting saves the entry's **saved** values; an empty table is refused.

## Limits

30 columns, 1000 rows (or the field's `maxRows`), 2000 characters per cell, 10 MB per file.
Cells are text: formatting, merged cells, charts and pictures aren't kept.