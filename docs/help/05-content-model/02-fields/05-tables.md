# Tables

A **table** field holds rows and columns of text: a budget, a price list, a schedule, figures from
a report. People type into it like a small spreadsheet, or bring the data in from Excel, Google
Sheets or a CSV file. Documents print it as a table.

## Setting it up

Add a field of type **Table** in the content type. In its settings:

- **Fixed columns**: tick it and name the columns when every entry's table has the same ones (for
  example Item and Price). People then only add rows. Without it, people add, name and remove
  columns themselves in each entry.
- **Maximum rows**: at most 1,000.

A table field holds one table. For several tables, put it in a group with **Multiple items**.

If a table's rows are records the website needs to sort or filter (dates, numbers, choices), use
a group with **Multiple items** instead, with a field per column.

## Filling it in

- **Start a table** creates one with two columns. Type the column names in the top row and the
  values in the cells.
- **+ Add row** and **+ Add column** add to the end; drag a row by the grip next to its number, or
  use the arrows, to move it; ✕ removes a row or a column.
- **Paste from a spreadsheet**: copy cells in Excel or Google Sheets, select a cell in the table,
  and paste. The cells fill in from there, adding rows (and columns, when they aren't fixed) as
  needed.
- **Import spreadsheet…** reads an Excel workbook (`.xlsx`) or a CSV / TSV file, or cells pasted
  into the box. Choose the sheet, say whether its first row has the column names, and whether to
  replace the table or add the rows after the ones already there. Fixed columns are matched by
  name, or taken in order when no names match.
- **Export spreadsheet…** saves the table as it shows (changes not yet saved included) as an Excel
  workbook (`.xlsx`) or a CSV file, named after the field. It's there in read-only forms too. In
  the workbook the column names are bold and stay on screen as you scroll, and whole numbers and
  plain decimals are numbers, so Excel can add them up. In a CSV file, a cell that starts like a
  formula (`=`, `+`, `-` or `@`, other than a number) gets an apostrophe in front, so a
  spreadsheet doesn't run it.
- **Clear table** empties it.

Cells hold text. What's imported is what the spreadsheet shows: dates as `2026-10-30`, percentages
with `%`, a formula's result. Formatting, merged cells and charts aren't kept, and old `.xls` files
must be saved as `.xlsx` or CSV first. A table can have up to 30 columns and 2,000 characters per
cell.

## In documents

The default template prints every table field as a table. In your own template, add a **Table
field** block (see [Designing a template](../../03-documents/02-templates/01-designing-a-template.md)).
In a Word template, see [Word templates](../../03-documents/02-templates/03-word-templates.md).
