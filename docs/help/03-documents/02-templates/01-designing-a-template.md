# Designing a template

## Creating one

1. Open **Content model** and find **Document templates**.
2. Choose the content type under **Template for**, name the template under **New template**, and
   select **Create**. It starts as a copy of the default template.

## The editor

- **Blocks** is the document's outline. Add a block by choosing its type and selecting
  **+ Add block**. Move a block by dragging it within its list, with the arrows, or by picking
  the block it should follow in its **Place after** setting. Some blocks contain others.
- **Block settings** shows the settings of the selected block.
- **Page and style** sets the paper size, fonts, accent color, text size, and the page header and
  footer (left and right), which can use placeholders and `{{$page}}` for the page number.
- **Preview** shows the document, filled in with one of the project's entries (choose it under
  **Entry**), or with an empty form. **Show as** shows the blocks of one kind of file: PDF, Word or
  Markdown.
- **Include in**, in a block's settings, keeps that block to one kind of file (PDF, Word or
  Markdown only), such as a table of contents for Word only.

Select **Save** when you're done (leaving the template with unsaved changes asks first). A block with a problem, such as a placeholder for a field that
doesn't exist, is marked with its number of issues. Those are warnings, not errors: if a field is
removed later, that part simply prints nothing.

## Block types

| Block | What it does |
|---|---|
| **Heading** | A heading, optionally [numbered](#numbered-headings) (1, 1.1, 1.1.1…) and starting a new page |
| **Text** | A paragraph, with placeholders for field values |
| **Formatted text** | A rich text field, or a text field holding Markdown, with its formatting |
| **Image or diagram** | An image field, or a diagram field's picture |
| **Bulleted list** | A list field as bullet points |
| **Table field** | A table field, with its own columns and rows |
| **Table** | A list of groups as a table, one row per item, or rows you type. **First column names each row** leaves out the header row and shows the first column as labels, for a table of names and values |
| **Repeat for each item** | Its blocks once for each item of a list, such as each contact |
| **Show if filled in** | Its blocks only when a field has a value, or, with **Equals**, a particular value. Inside a repeat over modular blocks, `item.$block` with a block type's uid in **Equals** shows its blocks for that block type only |
| **Cover page** | A first page of its own |
| **Context diagram** | The work context diagram (who interacts with the system) |
| **Table of contents** | The document's headings (filled in by Word when the file is opened) |
| **Page break** | Starts a new page |

## Numbered headings

**Numbered** gives a heading a number in outline order: 1, then 1.1 and 1.2 for the headings
under it, 1.1.1 under those, and so on. A numbered heading has more settings:

- **Count in** counts this level in numbers (1, 2, 3), letters (A, B, C or a, b, c) or roman
  numerals (I, II, III or i, ii, iii). Headings under it show its part the same way, as in A.1.
- **Number format** adds words or marks around the number, with `#` where the number goes:
  `Section #` prints "Section 2.1", `Appendix #:` prints "Appendix A:", `(#)` prints "(b)".
- **Set the number to** starts the count from a number you choose, such as `2.1`: the next
  headings count on from it (2.2, 2.3…). Type one number for each level, ending with this
  heading's own; type only `4` to set just this heading's level.
- **Only this level's number** prints "b" instead of "2.b".
- **Hide the number** counts the heading without printing its number, so the headings under it
  still number from it.

For example, to number the parts of a chapter you've titled "Chapter 2" yourself as 2.1, 2.2,
2.3: number the "Chapter 2" heading, set its number to `2` and hide the number. The next numbered
chapter heading counts on to 3. Or leave the chapter heading unnumbered and set the first part's
number to `2.1`.

Placeholders are explained in [Placeholders](02-placeholders.md).
