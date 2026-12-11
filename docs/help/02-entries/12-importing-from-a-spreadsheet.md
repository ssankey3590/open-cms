# Importing entries from a spreadsheet

You can make many entries at once from an Excel workbook or a CSV file, or change many entries
at once by editing a spreadsheet you exported and importing it back. Each row of the file is an
entry, and each column a field, as in [an exported spreadsheet](08-exporting-to-a-spreadsheet.md).

1. Open the project's **Entries** tab and select **Import…** above the list.
2. Choose the **Content type** the entries are of.
3. Select **Choose file…** and pick the .xlsx or .csv file.
4. To change existing entries too, tick **Update existing entries**. Rows with an **Entry ID**
   then save that entry instead of making a new one.
5. Look at the preview: it shows what each row will do (**Create** or **Update**), the title it
   will have and anything wrong with it. Nothing has been saved yet.
6. Select **Import**. Each row becomes a draft, or saves its entry.

The easiest way to get a file with the right columns is to export a few entries first, then fill
in or change the rows.

## The columns

The first row of the file holds the headings. A heading must be a column's name as the export
writes it ("Title", "Contacts › Email", "Pages › Quote › Author"). Columns with other headings
are left out, and the preview lists them. So are **Stage**, **Live in** and **Last changed**,
which the app sets itself.

A file doesn't need every column. When you update entries, the fields the file has no column for
keep their values.

## What goes in each cell

Cells are read the way the export writes them:

| Field | In the cell |
|---|---|
| Single line text, multi-line text | the text |
| Number | the number, like 12.5 (no thousands separators) |
| Date | the date as YYYY-MM-DD |
| Rich text | the text, a line per paragraph (no formatting) |
| Checkbox | Yes or No |
| Select | the choice's name |
| Reference | the linked entry's title, or its entry ID when two entries have that title |

A field with several values takes a line for each. In a list of groups or blocks, each line is
an item, so line 2 of "Contacts › Name" and line 2 of "Contacts › Email" make the second
contact. An empty cell empties the field. Files and images, tables and diagrams can't be
imported.

For a list with [Auto IDs](../05-content-model/07-auto-ids.md), an ID in the file is kept (so you
can import existing IDs such as `CAD-12`); items without an ID are numbered automatically. Child
IDs are included when exporting, but are export only and aren't imported.

## When rows have problems

The preview names each problem and its column: a number that isn't one, a choice that doesn't
exist, a title no entry has, an email address that isn't valid, a value another entry already
uses in a field that must be unique, or an entry you aren't allowed to edit. Fix the file and
choose it again, or tick **Skip the rows with problems** to import the others. Without that,
nothing is imported while any row has a problem.

Imported entries are drafts, like entries you start yourself, and updated entries go back to
draft if they were approved. You can import up to 1,000 rows at a time.

Claude can do the same: ask, for example, "Import the products in products.xlsx, and show me
the preview first." See [What Claude can do](../08-claude/03-what-claude-can-do.md).
