# Markdown templates

A Markdown template is a `.md` file you write in any text editor, with placeholders where the
entry's values go. It's filled in when an entry is exported, and exports as **Markdown** only: the
Markdown file, or a zip of it and a folder of its pictures when the template fills any in (see
[Exporting an entry](../01-exporting.md#markdown)).

## Uploading one

1. Under **Content model → Document templates**, choose the content type under **Template for**.
2. Optionally type a name under **New template** (otherwise the file name is used).
3. Select **Upload Markdown template** and choose the file.

**Starter Markdown file** downloads a template with a placeholder for every field of the content
type, which fills in as it is: a good place to start. The template's page lists every placeholder
you can use, warns about any that don't match a field, and lets you **Download**, **Replace file**
or **Rename** it.

## Placeholders

Markdown templates use the same placeholders as [Word templates](03-word-templates.md):

| In the file | What it does |
|---|---|
| `{{title}}` | A value (lists print as "a, b", checkboxes as Yes / No) |
| `{{group.field}}` | A field inside a group |
| `{{#contacts}}…{{/contacts}}` | Repeats for each item of a list |
| `{{#tags}}{{.}}{{/tags}}` | Each value of a plain list |
| `{{#urgent}}…{{/urgent}}`, `{{^urgent}}…{{/urgent}}` | Shown only when the field is filled in or checked, or when it isn't |
| `{{#stage=Live}}…{{/stage=Live}}` | Shown only for that value (a choice's label) |
| `{{#$block=quote}}…{{/$block=quote}}` | Inside a modular blocks loop: only for that block type |
| `{{#budget.rows}}…{{/budget.rows}}` | A table field's rows: `{{c1}}`, `{{c2}}`… are a row's cells, `{{#cells}}{{.}}{{/cells}}` all of them, `{{#budget.header}}{{.}}{{/budget.header}}` the column names |
| `{{photo}}`, `{{flow}}` | An image field's picture or a diagram field's, saved in the images folder (put it on a line of its own); with a caption, a `<figure>` holding the picture and its `<figcaption>` |
| `{{body}}` | A rich text field, with its formatting as Markdown and its pictures and diagrams in the images folder (captioned ones as figures) |
| `{{summary}}` | A text field holding Markdown, with its formatting (HTML in it stays text) |
| `{{$title}}`, `{{$locale}}`, `{{$date}}` | The entry's title, the language code, and the export date |

A line that holds only `{{#…}}`, `{{^…}}` or `{{/…}}` tags is left out of the result, so a
repeated list item or table row doesn't bring blank lines with it:

```
{{#contacts}}
- {{email}}
{{/contacts}}

| Item | Cost |
| --- | --- |
{{#budget.rows}}
| {{c1}} | {{c2}} |
{{/budget.rows}}
```

## Values are text

Values are written exactly as they were typed, with no escape characters added: a `*`, `#` or
`<b>` in a field appears in the file as it is, so a Markdown viewer may read it as formatting.
Only a `|` is escaped (as `\|`), so a value in a table row doesn't split the row. Rich text
fields, and text fields that hold Markdown, are written as Markdown with their formatting.

## Limits

- The file must be plain text (UTF-8), at most 1 MB.
- A file or link field that isn't an image prints the file's title.
