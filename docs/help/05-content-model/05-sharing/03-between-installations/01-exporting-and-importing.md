# Exporting and importing a library

## Exporting

On the team's page, open **Library** and select **Export**. You get a `.json` file with every item
in the library and the team's [sections](../../06-flexible-documents.md) (the kinds of page in
flexible documents). It contains the content models only (no entries, files or people), so it's
safe to send to a colleague.

A file with sections can only be imported by an installation that has sections too; one that's
older says the file was made by a newer version.

## Importing

Team admins, on the receiving team's **Library** tab:

1. Select **Import…** and choose the file.
2. A preview lists each item as **New**, **Replaces the team's copy**, or **Already the same**.
   New and changed items are ticked; untick any you don't want.
3. Select **Import**.

Imported items show where they came from. Projects then add them from **Blueprints**, as usual.

Sections work differently: they're used straight away, so new and replaced sections reach the
flexible documents of all the team's projects as soon as they're imported. If replacing a section
could hide values on existing pages or make them invalid, selecting **Import** lists those changes
and the content types they affect first; select **Import anyway** to go ahead, or untick the
section.
Importing never removes a section the team already has.

Every item is checked before anything is imported. If the file has a mistake, nothing is imported
and the message names each item that's wrong.
