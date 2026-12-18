# Duplicating entries and working with references

When entries link to one another through reference fields, OpenCMS helps you copy entries cleanly,
see where an entry is used, and publish linked entries together without broken links.

## Duplicating an entry

Click **Duplicate** in the entry editor's top bar (or the duplicate icon on a row in the entries
list) to create a new draft copy of the same content type.

- The copy starts in **Draft** at version 1, with ` (copy)` appended to its title.
- Its field values and translations are copied, while comments, publish status, and scheduled
  actions stay with the original.
- Any **unique** fields (other than the title) are cleared on the copy so it doesn't clash with
  the original, and a notice tells you which fields were cleared.
- Links to entries that are in the Trash or no longer exist are dropped from the copy.

## Seeing where an entry is used

Click **Where used** in the entry editor's top bar to see every live entry in the project that
links to this entry through a reference field, along with its content type, workflow stage,
published environments, and the field paths that point here.

If you click **Delete** on an entry that other live entries still reference, OpenCMS warns you
and lists those entries before moving it to the [Trash](09-the-trash.md).

## Publishing with referenced entries

In the [Publish](05-publishing.md) dialog, when publishing **Now**, OpenCMS checks the entry's
outgoing references (up to 3 levels deep) against each selected environment.

- If any referenced entries are **not published** yet or have **outdated** drafts newer than
  their live copy, they are listed with checkboxes so you can publish them alongside the main
  entry in one atomic step.
- If a referenced entry has missing required fields or you don't have permission to publish it,
  OpenCMS explains why so nothing is published partially.
