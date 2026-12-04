# Deleting a project

Project **owners** can delete a project from its **Settings** tab, under **Delete project**. No
other role can, not even team admins or team owners who aren't owners of the project. (They can
delete the whole team instead, see [Teams and users](07-teams-and-users.md).)

Deleting a project deletes **everything in it**: its entries with their history, exports and
published copies, its content types, global fields and document templates, its assets and other
files, its environments, delivery tokens and webhooks, and its audit log. Websites using its
delivery tokens stop getting content at once. It can't be undone.

Deleting takes two confirmations. The first lists what will be deleted (how many entries, content
types, assets and so on). Select **Continue**, then type the project's slug (shown in the dialog)
and select **Delete project permanently**. You're taken back to the team's page.

The project's members keep their accounts, their teams and their other projects. Content types
and global fields saved from the project to the
[team library](../05-content-model/05-sharing/02-team-library.md) stay there; to keep anything
else, export it first (entries to a spreadsheet, documents to Word or PDF).
