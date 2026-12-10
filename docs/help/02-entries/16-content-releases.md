# Content releases

A **release** is a named set of entries that go out together to one environment: a product
launch's pages, a campaign's offers, last season's items coming down. Each entry in it is either
published or unpublished, and the release goes out all at once or not at all.

## Who can manage releases

Anyone whose role has **Manage releases**: publishers, admins and owners by default (see
[What your role lets you do](../01-getting-started/03-what-your-role-lets-you-do.md)). Sending a
release out also needs your rights for each entry in it, so a release holding someone else's
entries goes out only if you may publish (or unpublish) those entries yourself.

## Creating a release

Open the project's **Entries** tab and select **Releases**, then **New release**. Give it a
**name**, pick the **environment** it goes to (see
[Environments](../06-delivery/01-environments.md)) and add a **description** if it helps ("Spring
launch: the 12 new pages, and the winter offers coming down"). A release goes to one environment;
make a second release for another one.

## Adding entries

- On the **Entries** tab, tick the entries you want and choose **Add to release…** in the
  **Actions** menu above the list (see [Bulk actions](10-bulk-actions.md) for selecting entries),
  or
- in an entry, choose **Add to release…** in the entry's menu.

Pick the release, and whether the entries are to be **published** or **unpublished** by it. An
entry is in a release once; adding it again changes nothing. A release holds up to **100** entries.

## Sending it out

The Releases view shows each release with its status, its entries and what it will do ("2 to
publish, 1 to unpublish").

- **Release now** sends it out straight away.
- **Schedule…** sends it out at a date and time you pick, in your computer's time zone, and
  **Cancel schedule** stops that before it runs.

What goes out is each entry **as it's saved when the release runs**, not as it was when you added
it, so you can keep editing until the last minute. Each entry is published or unpublished exactly
as it would be by hand (see [Publishing an entry](05-publishing.md)): websites get the same
webhooks for it, and the [audit log](../07-administration/06-audit-log.md) records each one, under
the release's name.

## All or nothing

Before anything goes, every entry is checked:

- you may publish (or unpublish) it;
- it's complete: its required fields are filled in and its values valid;
- it isn't in the [Trash](09-the-trash.md).

If any entry can't go, **nothing** goes, and the release lists what's wrong with each entry that
stopped it. Fix those entries, or remove them from the release, then release it again.

An entry that's moved to the Trash stays in the release, marked **In the Trash**, and stops it
until you remove it from the release or restore it.

## A scheduled release that can't go out

If a scheduled release can't go out at its time, it stays **open** with the reason shown for each
entry, and whoever scheduled it is [notified](../01-getting-started/04-notifications.md). Fix what
it names and schedule it again, or select **Release now**.

## After it's released

A released release can't be changed any more: its entries and environment stay as they were, so it
records what went out and when. You can delete it, which doesn't unpublish anything: what it
published stays live. To take those entries down, put them in a new release to unpublish, or
unpublish them by hand.

## Asking Claude

[Claude](../08-claude/03-what-claude-can-do.md) can put releases together too: create one, add
entries to publish or unpublish, take entries out, send it out, schedule it, cancel the schedule
and delete it.
