# Exporting an entry

1. Open the entry and select **Export** at the top.
2. Choose **Export PDF**, **Export Word** or **Export Markdown**.

The menu says which template (and language) the file is made from: the template the entry is
shown in.

- In the form, select **Preview** to choose the **Template**: "Default (all fields)" lists every
  field; the others are your project's templates for this content type (Word and Markdown
  templates are marked "(Word)" and "(Markdown)", and make only their own kind of file). If the
  project has several languages, choose the **Language** there too.
- In the document view, it's the **Template** above the document (see
  [Editing in the document](../02-entries/07-editing-in-the-document.md)). Word and Markdown
  templates aren't offered there: choose one in the form's Preview.

The document is made in the background. A notice at the bottom of the screen says when it's ready,
with a **Download** button. The export uses the **saved** entry, so any unsaved changes are saved
first.

Earlier exports stay available: select **History** at the top of the entry, and they're listed
under **Exports**, newest first, each with its **Download** link (see
[Version history](../02-entries/03-history.md)). If your organization keeps exports for a set time
([Data retention](../07-administration/10-data-retention.md)), older ones show **Expired — export
again** instead: export the entry again for a new file.

## The preview

**Preview** shows a live preview of the document with the values in your form, updated as you
type. It's exactly what the PDF prints; page headers, footers and page breaks appear in the
exported file only. Word and Markdown templates have no preview: they're filled in when you export.

## Images

Images in the entry (image fields and pictures in rich text) are included in PDF, Word and Markdown
documents. A picture's caption is printed under it; a picture without one gets the template's
caption, if the template's **Image or diagram** block has one.

## Markdown

A Markdown export named like the others downloads as one of two things:

- When the document shows no pictures or diagrams, it's just the **Markdown file** (for example
  `Harbor opens - Default.md`). That counts the template's choices: if the entry has images but
  the template leaves them out, or the image fields are empty, there are no pictures to save.
- When it shows pictures or diagrams, it's a **zip file** (for example
  `Harbor opens - Default.zip`). Inside are:
  - `Harbor opens.md`: the document as Markdown, named after the entry;
  - `Harbor opens_images/`: the pictures and diagrams it shows, as `image-1.png`, `diagram-1.png`
    and so on, each saved once however often it appears. The Markdown links to them there, so keep
    the folder beside the file.

Headings, lists, tables and the formatting in rich text (bold, italic, links, quotes) become their
Markdown equivalents. What people typed is written exactly as they typed it, with no escape
characters added, so a Markdown viewer may show a `*` or `#` in a value as formatting.

A picture or diagram with a caption is written as a figure, so viewers show the caption under it:

```markdown
<figure>

![harbor](Harbor%20opens_images/image-1.png)

<figcaption>The new pier at dawn</figcaption>
</figure>
```

Since the caption sits inside HTML, a `<`, `>` or `&` in it is written as `&lt;`, `&gt;` or `&amp;`,
which viewers show as the character you typed. Pictures without a caption are written as `![…](…)` alone. Page settings (headers, footers, page breaks) don't apply to
Markdown, and a table of contents becomes a list of the headings.
