# Diagrams

A **Diagram (draw.io)** field holds a flowchart or any other diagram: a process, a decision tree,
an approval workflow, a system overview. People draw it in the draw.io editor, which is built into
OpenCMS, or import a `.drawio` file made in draw.io or diagrams.net. Documents print the
diagram as a picture, in PDF and in Word.

## Setting it up

Add a field of type **Diagram (draw.io)** in the content type. It has no settings of its own
besides the usual ones (required, translatable, help text).

A diagram field holds one diagram. For several, put it in a group with **Multiple items** (with a
title field next to it, for example), or draw them in a **rich text** field, between the text (see
[Diagrams in rich text](#diagrams-in-rich-text)).

## Drawing a diagram

- **Draw diagram** opens the draw.io editor full screen. Drag shapes from the panel on the left,
  join them with lines, and type labels. **Save** keeps your changes and stays in the editor;
  **Save & Exit** saves and closes it; **Exit** closes it (it asks first if there are unsaved
  changes).
- **Edit diagram** opens the saved diagram again.
- **Import .drawio file** takes a diagram saved from draw.io or diagrams.net (`.drawio`, or `.xml`
  exported from them). It replaces the diagram in the field.
- **Export .drawio file** saves the diagram as it shows in the form as a `.drawio` file, to open
  in draw.io or diagrams.net or to keep a copy. It's there in read-only forms too. For a picture
  or a PDF of the diagram, open it with **Edit diagram** and use draw.io's own **File → Export
  as**.
- **Remove diagram** empties the field.
- **Caption**, under the picture: a line of text printed under the diagram in documents and sent
  with it to websites. It stays when you edit the diagram or import another file.

The entry saves the diagram with your other changes, and OpenCMS draws its picture right away:
that picture is what the form, the document preview, exports and websites show. If draw.io can't
read a diagram (a damaged file, or one with nothing in it), you see why, and nothing is saved.

Everything stays on your OpenCMS server: the editor doesn't contact diagrams.net or any other
service, so the diagram's content isn't sent anywhere.

## Diagrams in rich text

A rich text field can hold diagrams too, anywhere in its text. The **draw.io** button in the
toolbar adds one where the cursor is:

- **Draw a new diagram** opens the draw.io editor full screen, as above. The diagram goes into the
  text when you first save it.
- **Import a .drawio file…** adds a diagram from a file.

Under each diagram in the text are its own **Caption** box and buttons: **Edit diagram**,
**Replace with .drawio file**, **Export .drawio file** (also in read-only forms) and **Remove
diagram**. You can also
select a diagram by clicking it and drag it elsewhere in the text, or delete it with the Delete
key. A rich text field holds at most 20 diagrams.

Documents print them as pictures where they are in the text, wherever the template prints the
field (a **Formatted text** block, or the default template). In a Word template, `{{field}}`
prints the text as plain text, with each diagram's picture on a line of its own.

## In documents

The default template prints every diagram field under its heading. In your own template, add an
**Image or diagram** block and choose the field (see
[Designing a template](../../03-documents/02-templates/01-designing-a-template.md)). In a Word
template, `{{field}}` on a line of its own becomes the picture (see
[Word templates](../../03-documents/02-templates/03-word-templates.md)).

Pictures are fitted to the page width, so a very wide diagram prints small: lay out long processes
from top to bottom.

## Asking Claude for a diagram

Claude can draw a diagram from a document's text, check the picture, and put it in the field: for
example "Add a flowchart of the approval steps to the Expenses procedure." See
[What Claude can do](../../08-claude/03-what-claude-can-do.md).
