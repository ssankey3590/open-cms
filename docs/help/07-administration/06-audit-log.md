# The audit log

The **Audit log** tab (with the "View audit log" permission) lists who did what in the project, and
when: membership and role changes, changes to the content model and templates, entries created,
deleted, restored or moved between stages, exports, publishing, releases, and changes to delivery
settings.

Ordinary saves of an entry aren't listed; the entry's own history keeps those (see
[Version history](../02-entries/03-history.md)).

## Filtering, pagination, and export

Use the filters above the log to narrow it down by **Category** (such as entries, members, roles,
or delivery tokens), **Actor**, **Target**, **From / To** date range, or free-text **Search**.
Select **Load more** at the bottom to page through older events.

Use **Export CSV** or **Export JSON** to download all matching events (up to 5,000 rows) with the
active filters applied.

## Organization audit log

Organization admins also have an **Audit log** page in the top bar (`/admin/audit`) that shows
organization-level security and administration events (such as password resets, forced sign-outs,
data retention changes, and team or project deletions) alongside team and project activity. Use
the **Scope** filter to focus on organization, team, or project events, and export matching rows as
CSV or JSON.
