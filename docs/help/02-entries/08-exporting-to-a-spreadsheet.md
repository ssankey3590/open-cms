# Exporting entries to a spreadsheet

You can save entries of one content type as an Excel workbook or a CSV file, with a row for each
entry and a column for each field you choose. This is useful for reports, mail merges or checking
many entries at a glance.

1. Open the project's **Entries** tab.
2. Tick the box beside each entry you want. The box at the top of the list ticks every entry on
   the page. Your choice stays as you move between pages or change the filters, until you select
   **Clear selection**.
3. Select **Export…** in the bar above the list.
4. Choose the **File format**: **Excel workbook (.xlsx)** or **CSV file (.csv)**. If the project
   has several languages, choose the **Language** too.
5. Under **Columns**, tick the fields you want. Every field is ticked at first. Ticking a group or
   a modular blocks field ticks every field inside it.
6. Select **Export**. Your browser saves the file.

The entries must all be of **one content type**, because each content type has its own fields. If
you pick entries of several content types, the bar says so and **Export…** stays unavailable.
Filter the list by **Content type** first to pick them easily.

## Exporting every entry

To export every entry the list shows, on all its pages, select **Export all…** above the list
instead of ticking entries. It exports the entries that match the list's filters (**Stage**,
**Search**, **Only mine**), so filter the list first to export only some of them. If the
list shows every content type, the dialog asks which one to export.

## How many entries a page shows

The list shows 25 entries on a page at first. Choose 10, 25, 50, 100 or **All** under
**Rows per page**, below the list. Your choice is saved with your account. **All** shows up to
1,000 entries on one page, which is handy for ticking many entries at once.

## What goes in each column

| Field | In the spreadsheet |
|---|---|
| Single line text, multi-line text, number, date | the value as you typed it |
| Rich text | the text, without formatting, with a line per paragraph |
| Checkbox | Yes or No |
| Select | the choice's name |
| Reference | the linked entry's title |
| Group or global field | a column for each field inside it, named like "Contact › Email" |
| Modular blocks | a column for each field of each block type, named like "Pages › Quote › Author" |

Files and images, tables and diagrams don't fit in a cell, so they aren't offered as columns.

A field with several values puts each value on its own line in the cell. In a list of groups or
blocks, each item gets its own line, so line 2 of "Contacts › Name" and line 2 of
"Contacts › Email" belong to the same contact. Lists with [Auto IDs](../05-content-model/07-auto-ids.md)
also offer columns for each item's ID, Parent ID and Child IDs.

Under **Entry details** you can also add each entry's **Entry ID**, **Stage**, the environments it's
**Live in**, and when it was **Last changed** (in UTC). These are unticked at first.

The rows are the entries' **saved** values, newest change first. You can export up to 1,000 entries
at a time: if more match, narrow them down with the filters.

Claude can make the same file: ask, for example, "Export the titles and prices of all products to
Excel." See [What Claude can do](../08-claude/03-what-claude-can-do.md).
