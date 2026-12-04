# Placeholders

Text in a template can include field values with **placeholders** in double braces:

| Placeholder | Prints |
|---|---|
| `{{title}}` | The field `title` (use the field's UID, shown in the content type) |
| `{{contact.email}}` | A field inside a group |
| `{{summary\|Not given}}` | The field, or "Not given" when it's empty |
| `{{item.name}}` | Inside **Repeat for each item**: a field of the current item (the block names the item, `item` by default) |
| `{{item.$index}}` | The current item's number (1, 2, 3…) |
| `{{$page}}` | The page number (in the page header and footer) |

How values print:

- Choices print their label, checkboxes print Yes or No, and dates print as entered.
- References print the linked entry's title, and files print their title.
- Rich text prints as plain text in a placeholder (without its images and diagrams); use a
  **Formatted text** block to keep its formatting and pictures.
- Text fields that hold [Markdown](../../05-content-model/02-fields/01-basic-fields.md#markdown)
  print as plain text too, without the Markdown; a **Formatted text** block prints them formatted.

Placeholders are lookups only: they can't calculate or format values.

## Modular blocks

Inside **Repeat for each item** over a modular blocks field, `{{item.$block}}` is the block's type.
Use **Show if filled in** with a value to print each block type differently.
