# The Trash

Deleting an entry doesn't delete it at once: it moves to the project's **Trash**, where it stays
for **30 days**. If you delete something by mistake, you can bring it back.

## What happens when you delete an entry

Select **Delete** in the entry and confirm. The entry then:

- leaves every environment straight away, so websites and apps no longer get it (webhooks are told
  it was unpublished from each one);
- disappears from the entries list, search, reference pickers and spreadsheet exports;
- shows as a missing link in entries that link to it, as if it were deleted;
- keeps its [history](03-history.md), so nothing is lost if it comes back.

Who can delete an entry depends on your role: usually your own entries, and everyone's for editors
and above.

## Opening the Trash

On the project's **Entries** tab, select **Trash**. It lists the deleted entries, most recently
deleted first, with their content type, who deleted each one and when, and the day it will be
**deleted for good**. Select **Back to entries** to return to the list.

## Restoring an entry

Select **Restore** next to the entry. It comes back as a **draft**, with its history and a new
version saying it was restored from the Trash. It isn't published again on its own: publish it
when it's ready, as usual.

You can restore an entry if you could delete it: your own entries, or anyone's if your role may
delete anyone's entries.

## Deleting forever

**Delete forever** removes one entry and its history for good, and **Empty trash** does it for
everything in the Trash. Neither can be undone, so both ask first. They need the right to delete
anyone's entries (editors and above by default), even for your own entries. If your role is
[limited to some content types](../07-administration/04-content-type-restrictions.md), emptying the
Trash leaves the entries of the other content types in it.

After 30 days in the Trash, an entry is deleted for good automatically. The
[audit log](../07-administration/06-audit-log.md) records each move to the Trash, each restore and
each deletion.

## Content types with entries in the Trash

A [content type](../05-content-model/01-content-types.md#deleting) can't be deleted while it has
entries, and entries in the Trash count: restore and delete them, or delete them forever, first.
