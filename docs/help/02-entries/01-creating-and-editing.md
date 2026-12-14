# Creating and editing entries

## Creating an entry

1. Open the project's **Entries** tab.
2. Select **New entry**, choose the content type and give the entry a title.
3. The entry opens in its form, or in its document if that's the view you used last (see
   [Editing in the document](07-editing-in-the-document.md)).

## Filling in the form

- Long forms are split into **steps**, listed in a panel on the left that stays in sight as you
  scroll. The menu button beside the entry's title hides the panel, giving its room to the form,
  and shows it again. On narrow screens the panel is hidden at first: the same button opens it
  over the page, and it closes once you pick a step. A step is marked complete when its required
  fields are filled in and its values are valid. Move between steps with **Previous** and
  **Next**, or select a step.
- Fields marked as required must be filled in before the entry can be submitted for review or
  published. While you work, you can leave them empty.
- Lists (several values, groups of fields, or sections made of blocks) have buttons to add,
  reorder and remove items. Items can also be dragged to a new place: values and groups by the
  grip on their left, blocks by their header.
- Long lists of blocks are shown one section at a time, so editing stays quick. Block types
  marked **Start new section** begin a new section, named by the block's title; without them,
  the list is shown ten blocks at a time, and a section longer than ten blocks is shown in
  parts of ten ("Intro, part 2 of 3"). Move between sections with **Previous** and **Next**,
  or pick one from the **Section** list, where sections with problems to fix are marked. New
  blocks are added after the last block shown. Every block is still saved and checked.
- Text fields that hold Markdown have a **Preview Markdown** box below them: tick it to see the
  text formatted as you type (see
  [Markdown](../05-content-model/02-fields/01-basic-fields.md#markdown)).
- Tables take typing, cells pasted from a spreadsheet, or an imported Excel or CSV file: see
  [Tables](../05-content-model/02-fields/05-tables.md).
- Diagrams are drawn in the built-in draw.io editor or imported from a `.drawio` file: see
  [Diagrams](../05-content-model/02-fields/06-diagrams.md).

## Saving

There's no Save button: changes are **saved automatically** a moment after you stop typing. The
status next to the entry's title says where things stand:

| Status | Meaning |
|---|---|
| All changes saved | Everything is stored |
| Unsaved changes / Saving… | Your latest edits are on their way |
| Not saved: fix the highlighted fields | A value isn't valid (too long, not a number…): fix it and saving resumes |
| Couldn't save | The connection failed: select **Try again** |
| Not saved | Someone else changed this entry meanwhile: select **Load their version** |

## When someone else edits the same entry

If another person saves the entry while you have it open, your next save is stopped instead of
overwriting their work. Select **Load their version** to see the current entry, then make your
change again.

## Deleting

**Delete** moves the entry to the [Trash](09-the-trash.md), where it can be restored for 30 days
before it's deleted for good. It leaves every environment at once. Whether you can delete an entry
depends on your role: usually your own entries, and everyone's for editors and above.
