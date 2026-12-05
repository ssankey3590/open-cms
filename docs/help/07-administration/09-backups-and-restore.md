# Backups and restore

Backups aren't made in the app: whoever runs the OpenCMS server makes them there, with three
scripts that come with it. This article explains what they cover, so you know what can be
brought back and what to ask for. The server's README ("Backups and restore") has the
commands.

## What a backup holds

A backup holds **everything OpenCMS keeps**, for every team and project:

- the database: people and their accounts, teams, projects, members and roles, content types,
  entries with their history and translations, published copies, templates, delivery tokens,
  webhooks and the audit log;
- every file: uploaded assets, exports, Word templates and diagram pictures.

Each backup is a folder named by the time it was made (in UTC), with a **manifest** listing
every file in it with its size and a checksum. Backups are usually made every night and kept
for a couple of weeks, with a copy kept off the server.

## Restoring a backup

Restoring puts the **whole** installation back the way it was when the backup was made. It
can't bring back just one entry or one project: everything written since the backup, in
every project, is lost. So before asking for a restore, check whether something smaller
helps:

- an entry's earlier version: restore it from the entry's **History**;
- a document: export it again from the entry;
- a deleted project or team can't be brought back on its own, only with a restore of
  everything.

The app is stopped while a restore runs, and anyone signed in may have to sign in again.

A backup is checked against its manifest before anything is replaced: one with a changed,
missing or extra file is refused, so a damaged backup is never half restored.

## The restore drill

A backup that has never been restored isn't known to work. The **restore drill** restores a
backup into a separate, throwaway copy of OpenCMS on the server, checks that the app starts
and answers on it and that every file came back intact, reports what it restored, and
removes the copy. The real installation isn't touched, so the drill can run at any time,
and it's usually scheduled once a month.
