# Content types

A content type is a kind of entry, such as "Press release" or "Meeting notes". Each has its own
fields, form and document templates.

## Creating one

1. Open **Content model** and find **Content types**.
2. Type a name under **New content type** and select **Create**.
3. The builder opens.

## The builder

- **Details**: the **Title**, a **Description**, the **Title field** (the field whose value
  names each entry in lists), and **Singleton (one entry only)** for content that exists once,
  such as Site Settings or Homepage. A singleton appears in a quick-access bar on the **Entries**
  tab so writers open its single entry directly, prevents creating a second live entry, and is
  available at `GET /v1/delivery/content-types/:uid/singleton` (and without an `id` in GraphQL).
  The **UID** is the content type's fixed identifier, used in the Delivery API and templates.
- **Fields**: the field list. Choose a type and select **+ Add field**; select a field to change
  its settings. To reorder, drag a field, use the arrows, or pick the field it should follow in
  its **Place after** setting. Groups and modular blocks hold fields of their own. Tick **Start
  new section** on a block type (a heading, say) to have the entry editor show a long list of
  blocks in sections that begin at each block of that type (see
  [Creating and editing entries](../02-entries/01-creating-and-editing.md)). For a block group's
  options, set it in the block group.
- **Moving a field into a group**: drag it onto a field of the group (it goes before or after
  that field), or pick the group's place in **Place after**, which lists each group's fields
  under it ("Contacts › Name"), and "at the start" for its first place. Drag a field out of a
  group the same way. The arrows only move a field among the fields next to it, past a group
  rather than into it. The title field stays at the top level.
- **Copying and pasting fields**: select a field's copy button (or the field, then Ctrl+C, ⌘C on
  a Mac), then **Paste** under any list of fields to add a copy at its end (or Ctrl+V, ⌘V, to put
  it right after the selected field). A group or modular blocks field comes with everything in it.
  The copy stays available as you move around the app, so you can paste it into another content
  type, a [global field](04-global-fields.md) or a team section, even in another project, and
  paste it more than once. Paste a group or a block type under a modular blocks field to make it
  a block type there; a block type pasted anywhere else becomes a group. A copy whose name or
  UID is already used where it goes gets " (copy)" and a UID of its own. A field can't be pasted
  where it isn't allowed, such as a reference in a team section, modular blocks inside a block or
  a list with Auto IDs inside another list or modular blocks;
  the reason appears under the field list. Only the field is copied, not entries' values, and
  nothing changes until you save.
- **Existing entries keep their values**: when you save, every entry's values for a moved field move
  with it, in its history and its published copies too (the entries get a "Fields moved" step in
  their history). Moving a field into a list of groups puts each entry's value in the list's first
  item, adding one if needed. Moving a field out of a list takes the first item's value; the other
  items' values for it are hidden, so saving asks you to confirm first.
- **Form steps**: how the form is split into pages.
- **Preview**: the form as people will see it, which you can try out. A form with steps shows one
  step at a time, with the steps listed on its left (the button beside **Check validation** hides
  and shows them); selecting a field in the field list shows its step. When you check validation,
  steps with values to fix are marked red.
- **History**: earlier versions of the content type.

Nothing changes until you select **Save**; **Discard** drops your changes. If you follow a link
out of the builder with unsaved changes, it asks before leaving, so they aren't lost by accident.

## Changes that affect existing entries

Some changes could hide data or make existing entries invalid, such as removing a field, changing
its type, or making it required. When you save one of those, a **Confirm changes** dialog lists
them first, and you choose **Save anyway** or cancel.

Values of removed fields aren't deleted: they stay in the entries, hidden, and come back if you add
the field again with the same UID.

### Removing fields from document templates too

A document template that prints a removed field would go on printing its hidden values, which
can't be edited in the entry's document view any more. So when you remove fields that this content
type's templates print, and entries still hold values in them, the **Confirm changes** dialog
lists those fields, which templates print them and how many entries have a value. Tick **Also
remove these fields from the document templates** before **Save anyway** to take them out in the
same save: the blocks that print them go (with a heading just before that names the field), and
their placeholders, table columns and rows are taken out of other text. Word and Markdown
templates only print the content type's current fields, so they need nothing.

Saving a global field and updating content types to a reusable block's latest version can remove
fields too, so their confirmations offer the same for each content type they change.

You need the right to manage document templates for this option.

## Deleting

A content type can only be deleted when it has no entries and no other content type links to it.
Entries in the [Trash](../02-entries/09-the-trash.md) count too: delete them forever (or empty the
Trash) first.
