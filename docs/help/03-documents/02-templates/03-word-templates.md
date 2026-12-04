# Word templates

A Word template is a `.docx` file you write in Word, with placeholders where the entry's values go.
It's filled in when an entry is exported, and exports as a **Word** file only.

## Uploading one

1. Under **Content model → Document templates**, choose the content type under **Template for**.
2. Optionally type a name under **New template** (otherwise the file name is used).
3. Select **Upload Word template** and choose the file.

**Starter Word file** downloads a document with a placeholder for every field of the content type:
a good place to start. The template's page lists every placeholder you can use, warns about any
that don't match a field, and lets you **Download**, **Replace file** or **Rename** it.

## Placeholders

| In the document | What it does |
|---|---|
| `{{title}}` | A value (lists print as "a, b", checkboxes as Yes / No) |
| `{{group.field}}` | A field inside a group |
| `{{#contacts}}…{{/contacts}}` | Repeats for each item of a list |
| `{{#tags}}{{.}}{{/tags}}` | Each value of a plain list |
| `{{#urgent}}…{{/urgent}}` | Shown only when the field is filled in or checked |
| `{{^urgent}}…{{/urgent}}` | Shown only when it isn't |
| `{{#stage=Live}}…{{/stage=Live}}` | Shown only for that value (a choice's label) |
| `{{#$block=quote}}…{{/$block=quote}}` | Inside a modular blocks loop: only for that block type |
| `{{#budget.rows}}{{c1}}`, `{{c2}}`, … `{{c3}}{{/budget.rows}}` | A table field: put these in the cells of one row of a Word table, and the row repeats for each of the table's rows (`c1` is the first column) |
| `{{#cells}}{{.}}{{/cells}}`, `{{#budget.header}}{{.}}{{/budget.header}}` | Inside a table's rows loop: every cell of the row; anywhere: the table's column names |
| `{{flow}}` | A diagram field: its picture, fitted to the page width (put it on a line of its own) |
| `{{body}}` | A rich text field: its text without formatting, a line per paragraph; its diagrams' pictures each on a line of their own |
| `{{summary}}` | A text field holding Markdown: its text without the Markdown, a line per paragraph |
| `{{$title}}`, `{{$locale}}`, `{{$date}}` | The entry's title, the language code, and the export date |

Placeholders work in any formatting, and in headers and footers. A paragraph that holds only a
`{{#…}}` or `{{/…}}` line is removed from the result.

## Limits

- Pictures aren't filled in. Use a template designed in the editor for documents with images.
- Files with macros, embedded objects, or links to outside files (linked pictures, attached
  templates) are refused. Save the document as a plain Word Document (`.docx`) first.
- At most 10 MB.
