# Unique fields

Some values must never repeat: a product code, an article's slug, an order number. Make that field
**unique**, and no two entries of the content type can hold the same value in it.

## Making a field unique

In the content type builder, select a single-line text or number field and tick **Unique (no two
entries may share a value)**. Only fields at the top of the form can be unique: not fields inside a
group or a modular block, and not fields of a global field or a team section. A unique field holds
one value, so it can't also be a list, translatable or Markdown.

If entries already share a value, saving is refused and the message lists them, for example
`"sale" (Spring sale, Autumn sale)`. Change those entries first, then save again.

Turning the setting off frees all the values at once.

## What counts as the same value

- Text is compared without case and without spaces before or after it, so `ABC-1`, `abc-1` and
  ` ABC-1 ` are the same value. Accented letters typed in different ways count as the same too.
- Numbers are compared as numbers: `7` and `7.0` are the same.
- An empty field isn't a value: any number of entries can leave it empty.

## When a value is taken

Every save checks it, drafts included. While you type, autosave marks the field with **Already
used by "…"**, naming the entry that has the value, and keeps your other changes unsaved until you
change it.

Entries in the [Trash](../../02-entries/09-the-trash.md) don't hold on to their values, so a new
entry can use the value of a deleted one. If that happens, the deleted entry can't be restored
until one of the two values is changed: restoring it says which entry has the value now.

Renaming the field or moving it keeps its values reserved under the new name.
