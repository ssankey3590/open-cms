# Flexible documents

Most content types have a fixed structure: every entry has the same fields. That's right for
documents with a set shape. For documents that vary, a **flexible document** lets writers add
pages as they write (see [Adding pages as you write](../02-entries/06-adding-pages.md)), each page
one of the team's **sections**.

## Making a content type flexible

1. In the content type's builder, add a **Modular blocks** field (or select one you have), for
   example named **Pages**.
2. In its settings, turn on **Pages from the team’s sections (a flexible document)**.
3. **Save**.

The field's block types are now the team's sections, kept up to date as the team changes them.
Keep the fields every document needs (a title, a client, a date) as ordinary fields beside it:
writers fill those in on the fixed steps, then add pages. A content type can have one such field,
at the top level.

Turning the setting off keeps the sections as the field's own block types, which you can then
change in the builder.

## The team's sections

Sections belong to the team and are shared by all its projects. Find them on the team's page, in
the **Sections** tab. Every team starts with:

| Section | What's on it |
|---|---|
| Text | A page title and formatted text |
| Table | A page title, a table (typed in or imported from a spreadsheet) and notes |
| Diagram | A page title, a draw.io diagram and notes |
| Image | A page title, an image and notes |
| Key facts | A page title and a list of facts, each an item and its detail, printed as a table |

Team admins can change these, remove them and add their own: select **Create section**, then add
fields in the builder, as for a content type. They can also make one while writing, from **+ Add
page** → **New section…** in an entry (see [Adding pages as you write](../02-entries/06-adding-pages.md)). A section's **Page title field** names each page
and becomes its heading in the document. Sections can't contain references, global fields or
modular blocks, since they're shared by projects that don't share those.

Changing a section changes every flexible content type in the team's projects (each gets a new
version). Moving one of a section's fields into a group of it, or out of one, takes the values
along in every page of that section, in all the team's projects (see
[Content types](01-content-types.md) for how moves into and out of lists work). As with content types, changes that could hide values or make existing pages invalid ask
you to confirm first, and list the content types they affect. Pages of a removed section stay in
drafts, but must be removed before the entry is submitted or published.

Sections travel with the team library when it's exported to another installation: see
[Exporting and importing a library](05-sharing/03-between-installations/01-exporting-and-importing.md).

## When a document's shape has settled

Once a kind of document always has the same pages, it can become a content type with a fixed
structure. In the entry, select **Make content type…** (people who can manage content types):

- The new content type has the document's fields, then one group of fields for each page, named
  after the page, and one form step for each page. The dialog lists the steps before you confirm.
- **Also copy this entry into it** (on by default) makes a new draft of the new content type with
  this entry's values, including translations of its fields. The entry you started from stays as it
  is.
- Pages of a section that was removed are left out; the dialog says which.

Fixed content types don't start each page on a new page when exported: design a template for that
(see [Designing a template](../03-documents/02-templates/01-designing-a-template.md)).

## In documents

The generated document template starts every page on a new page, under its title, with the page's
content below and no field labels for text, tables and pictures. A template of your own can do the
same with a heading set to **Start a new page** (see
[Designing a template](../03-documents/02-templates/01-designing-a-template.md)).
