# Data retention

OpenCMS keeps a record of a lot of things as it works. Some of them only matter for a
while, so a **clean-up runs once a day** and deletes records older than their period. Org
admins decide the periods: select **Data retention** in the top bar (on a phone, it's in the
menu under your name).

## What's kept, and for how long

| Records | Kept for, unless changed | What they are |
| --- | --- | --- |
| Finished jobs | 7 days | Background work that has finished: exports made, webhooks sent, Trash purges |
| Webhook deliveries | 30 days | Each call to a webhook, with its answer, as listed under the webhook |
| Finished scheduled actions | 90 days | Scheduled publishing that was done, failed or cancelled |
| Exports | forever | Exported PDF, Word and Markdown files |
| Audit log | forever | Every project's [record of who did what](06-audit-log.md) |
| Entry history | forever | Earlier [versions of entries](../02-entries/03-history.md) |
| Notifications | 90 days | What the [bell](../01-getting-started/04-notifications.md) in the top bar lists, read or not |

Jobs, deliveries and actions that are still waiting or running are never cleaned up, and
neither are scheduled actions that haven't happened yet.

## Changing a period

For each kind of record, type a number of **days** (from 1 to 3650) or tick **Keep forever**,
then select **Save**. The next clean-up uses the new periods. Every change is recorded with
who made it.

Think before shortening the **audit log** or **entry history**: what the clean-up deletes
can't be brought back, except by restoring a whole [backup](09-backups-and-restore.md).

- **Exports:** once an export is past its period its file is deleted. It stays listed in the
  entry's history as **Expired — export again**: export the entry again to get a new file.
- **Entry history:** each entry always keeps its **latest 20 versions**, however old they
  are, so an entry nobody has touched for years still has its recent history.

## The last clean-up

Under the periods, **Last clean-up** says when the clean-up last ran and how many records of
each kind it removed.

Claude can read and change these settings too: ask it how long records are kept, or to keep
the audit log for a year (`opencms.py retention` / `set-retention`).
