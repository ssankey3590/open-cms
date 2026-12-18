# Field settings

Select a field in the builder to see its settings:

- **Display name**: the label people see.
- **UID**: the field's identifier in the Delivery API and templates. Lowercase letters, numbers and
  underscores; some names are reserved. A new field's UID follows its display name until you
  change it yourself.
  Once the field is saved, its UID can't be changed, since entries, templates and API clients use it.
  To use another UID, delete the field and add it again: values saved under the old UID stay hidden
  in the entries (see
  [Changes that affect existing entries](../01-content-types.md#changes-that-affect-existing-entries)).
- **Help text**: a hint shown under the field.
- **Required**: must be filled in before the entry is submitted for review or published. Drafts
  can still be saved without it.
- **Multiple values** (or **Multiple items** for groups): a list instead of a single value.
- **Translatable (can differ per language)**: the field gets a value per language. Only top-level
  fields can be translatable; to translate fields inside a group, make the group translatable.
- **Unique (no two entries may share a value)** (single-line text and numbers at the top level of
  a content type): see [Unique fields](07-unique-fields.md).
- **Show as a table in Word and PDF documents** (groups and global fields): people still fill it in
  as a form, but the generated document shows it as a table. A group with multiple items (such as
  a revision history) gets a row for each item and a column for each field; a single group (such as
  document details) gets its fields' names and values side by side. The fields of a group inside it
  become columns too, and a list of values (such as tags) shows its values together in one cell.
  Tables, diagrams, images and lists of groups don't fit in a cell, so the setting says which are
  left out. Templates of your own decide for themselves: see
  [Designing a template](../../03-documents/02-templates/01-designing-a-template.md).
- **Default value** (single-value text, multi-line text, number, checkbox, select and date fields
  that aren't unique): pre-filled when a new entry (or a new group/block item) is created, unless
  a value is provided explicitly.
- Limits for its type, such as maximum length, minimum and maximum numbers, and earliest and latest
  dates (or date-times when **Include time** is enabled).
