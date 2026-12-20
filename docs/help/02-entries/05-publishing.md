# Publishing an entry

Publishing makes an entry available to websites and apps through the Delivery API.

1. Open the entry and select **Publish**.
2. Tick the **environments** to publish to (for example Staging or Production).
3. Select **Publish version N**.

What gets published is the entry as it's **saved now**, including its translations. In projects
with more than one language, you can publish or unpublish **All languages** or choose **Selected
languages** so individual translations go live on their own schedule without affecting other
published languages. Later edits stay unpublished until you publish again, so you can keep working
without changing what's live.

- An entry must be complete to be published: required fields filled in and every value valid.
  It doesn't have to be approved first.
- **Unpublish** takes the entry off the environments you tick.
- The entry list shows where each entry is live.

## Publishing later

To publish at a set time (a launch at 9 o'clock, an offer that ends at midnight), choose
**Later** in the Publish dialog, pick the **date and time**, tick the environments and select
**Schedule publish**, or **Schedule unpublish** to take the entry off them then. Times are in your
computer's time zone, which the dialog shows.

- When the time comes, the entry is published **as it's saved then**, so you can keep editing
  until the last minute. It's done as you: the [audit log](../07-administration/06-audit-log.md)
  records you, marked as scheduled, and websites get the same webhooks as when you publish by hand.
- Scheduling needs the same rights as publishing (or unpublishing) now. The time must be in the
  future and within a year.
- If it can't be done then, nothing is published and the action says why: the entry isn't
  complete, you may no longer publish it, or the environment has been deleted.
- The editor shows the next scheduled action under the title, and the Publish dialog lists them
  all for the entry, each with **Cancel**. You can cancel your own; publishers (who may publish
  anyone's entries) can cancel anyone's.
- The **Scheduled** button on the project's Entries tab lists everything coming up in the
  project, soonest first, and what ran or was cancelled lately.
- Moving an entry to the [Trash](09-the-trash.md) cancels what's scheduled for it; restoring it
  doesn't bring that back.

Who can publish depends on the role: by default authors publish their own entries, and publishers
and above publish everyone's. Environments are explained in
[Environments](../06-delivery/01-environments.md).
