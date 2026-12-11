# What Claude can do

Once set up, ask Claude in your own words. Some examples:

- "Create a content type for our meeting minutes, with attendees, decisions and action items."
- "Here's last quarter's report (a Word file). Make a content type from it and add the report as
  an entry."
- "Import these five PDFs as press releases in the Marketing project."
- "Turn this filled-in proposal into a Word template for the Proposal content type."
- "Export every approved proposal as a Word document."
- "Export the Harbor opens page as Markdown with its pictures."
- "Put the Q4 sheet of budget.xlsx into the Budget table of the Q4 plan."
- "Export the title, price and maker of every product to an Excel file."
- "Import the products in products.xlsx, and show me the preview first."
- "Add a flowchart of the approval steps to the Expenses procedure."
- "Translate the Launch announcement's headline and summary into French."
- "Add a Key facts page and a Text page on risks to the Harbor proposal."
- "Add a Lessons learned section to our team's sections, with a list of lessons."
- "Copy the Contacts group of Press release into Meeting minutes, after the title."
- "Make a Media panel block with an image, a caption and a diagram, and offer it in the Body of
  Article and Guide."
- "Add a Credit field to the Media panel block, show me what that changes, then update Article."
- "Give each task in the Projects list a CAD ID with three digits, and add parent and child IDs."
- "Recount the task IDs in the Harbor plan by their place in the list."
- "Save the Introduction field's block options as a group for the Report, and use it in every step."
- "Add a Diagram option to the Content blocks group, show me which fields that changes, then update
  the Findings step."

## What to expect

- Claude works **as you**: it can only do what your role allows, in projects you're in.
- Before creating a new content type, Claude shows you its design so you can change it.
- Claude asks before deleting anything, publishing, or saving changes to a content type that
  would affect existing entries. An entry Claude deletes goes to the
  [Trash](../02-entries/09-the-trash.md), like yours; Claude can look in the Trash, restore an
  entry from it, and, only after you confirm, delete an entry forever or empty the Trash.
- New entries are drafts. Claude doesn't submit them for review or publish them unless you ask.
  Claude can also [schedule](../02-entries/05-publishing.md#publishing-later) publishing or
  unpublishing for a time you give, list what's scheduled and cancel it.
- Claude can put a [release](../02-entries/16-content-releases.md) together: create one for an
  environment, add entries to publish or unpublish and take them out again, send it out now or
  schedule it, cancel the schedule, and delete it. A release goes all at once or not at all, and
  Claude tells you which entries stopped it and why.
- Before bringing back an earlier [version](../02-entries/03-history.md) of an entry, Claude
  compares it with the entry as it is now and shows you what restoring would change.
- Claude [finds entries](../02-entries/11-finding-entries.md) by the text in their titles and
  text fields, as the list's search does, and tells you which field each was found in.
- Claude reads and writes [comments](../02-entries/13-comments-and-mentions.md) on entries: it
  starts threads (on a field too), replies, resolves and reopens them, and mentions people with
  @ and their name, who are notified. It edits or deletes only your own comments.
- Before changing an entry, Claude can check [who else has it open](../02-entries/14-seeing-who-else-is-editing.md),
  and tells you when someone is editing it, so its change doesn't clash with theirs.
- Claude can do one thing to many entries at once, as [bulk actions](../02-entries/10-bulk-actions.md)
  do: it tells you which entries it means first, then how many were done and why any were skipped.
- Everything Claude does appears in the project's [audit log](../07-administration/06-audit-log.md)
  under your name, like your own changes.
- On big jobs, OpenCMS may ask Claude to slow down
  ([too many requests](../01-getting-started/02-finding-your-way.md#too-many-requests)). Claude then
  waits the seconds it says, at most a minute, and carries on.

## Documents Claude can read

Word (`.docx`), PDF and Markdown or text files. From PDFs Claude gets the text only, without
headings or tables, and scanned PDFs can't be read. Pictures in Word documents can be uploaded to
the project's files. Tables in Word and Markdown documents go into [table
fields](../05-content-model/02-fields/05-tables.md): Claude saves each one as a CSV file and imports
that, so the cells arrive exactly as written.

Claude can also read Excel workbooks (`.xlsx`) and CSV files into table fields, choosing a sheet
and a range of cells, replacing a table or adding rows to it. It can also make or update entries
from a spreadsheet in the export's columns, checking the preview first, as **Import…** does.

## Files and templates

Claude can find the project's [files](../04-assets/01-uploading-and-managing.md), give them titles
and alt text, replace them, save them on your computer (images resized or converted if you ask)
and, once you confirm, delete them. It can sort them into [folders](../04-assets/02-folders.md):
make, rename and delete folders, upload into one and move files between them. It can read and change [document
templates](../03-documents/02-templates/01-designing-a-template.md), save a Word or
[Markdown template](../03-documents/02-templates/04-markdown-templates.md)'s file on your computer,
upload a new version of it, make a Markdown template from the starter file, and delete templates
you no longer need. It exports entries as PDF, Word or Markdown (the .md file, or a zip with the pictures when it has any).

## Flexible documents

In a [flexible document](../05-content-model/06-flexible-documents.md), Claude adds pages from the
team's sections, filled in, where you ask for them. If team admins ask, it can also add or change
the team's sections, after showing you the change and the content types it affects. When a kind of
document has settled, Claude can make a fixed content type shaped like one of its entries.

## Diagrams

When a document describes a process, a decision or hand-offs between people, Claude can offer a
flowchart, draw it as a draw.io diagram from the document's own words, look at the picture
OpenCMS draws to check it, and put it in a [diagram
field](../05-content-model/02-fields/06-diagrams.md) or in a rich text field's text. You can then change it in the entry with
**Edit diagram**. Claude only draws what the text says; when a step or a branch is unclear, it
asks. Claude can also save a diagram (from a diagram field or a rich text field) as a `.drawio` file on your computer.

## Teams and projects

Claude can list a team's members, and, if you're a team admin or owner, add people from the
organization, change their team roles or remove them, under the same rules as the Members tab.
In a project, Claude can list its members and, with the right to manage members, add people
from its team, change their roles or remove them. If you're a project owner, it can also change
what each role may do, limit a role to some content types, and make, rename or delete custom
roles, under the same rules as the Roles & permissions tab.

With the right to edit the project's settings, Claude can add the project's
[languages](../07-administration/05-languages.md), rename them and change what they fall back to.
Removing a language deletes its translations, so Claude first tells you which language would go and
removes it only after you confirm.

Claude can rename a project or team, read the project's [audit
log](../07-administration/06-audit-log.md), and save content types and global fields to the [team
library](../05-content-model/05-sharing/02-team-library.md) or remove them. Organization
administrators can have it create teams and accounts, change people's organization role,
deactivate or reactivate accounts, unlock the sign-in of someone paused after [too many
wrong passwords](../01-getting-started/01-signing-in.md), sign someone out of every browser, and
reset someone's password: Claude sets a temporary password for you to pass on, and they pick
their own when they next sign in. They can also have it show or change [how long records are
kept](../07-administration/10-data-retention.md) before the daily clean-up deletes them.

Anyone can ask Claude what's new: it reads your [notifications](../01-getting-started/04-notifications.md)
and can mark them as read.

If an administrator has reset *your* password, Claude can't do anything for you until you've
signed in and chosen a new one: your token waits for it too.

Claude can also show [where you're signed in](../01-getting-started/01-signing-in.md) and sign you
out of one browser or all of them. Its own token isn't a session, so it keeps working; as Claude
isn't signed in in a browser, "all other sessions" means every browser you're signed in on.

For websites, Claude can add, rename and delete [environments](../06-delivery/01-environments.md)
(deleting one only after you confirm, since it unpublishes everything in it), revoke [delivery
tokens](../06-delivery/02-delivery-tokens.md), set up, test and change
[webhooks](../06-delivery/03-for-developers/04-webhooks.md), and save the project's [TypeScript
types](../06-delivery/03-for-developers/03-typescript-types.md). A new delivery token or webhook
secret is shown only once, so Claude creates one only when you ask, and gives it to you.

If you're a team owner, Claude can also delete a team and everything in it, and if you're a
project owner, a project. It first
shows you what would be deleted and does nothing else; it deletes the team only after you confirm
by giving the team's (or project's) slug.
