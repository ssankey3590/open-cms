# Basic fields

| Field type | For | Settings |
|---|---|---|
| **Single line text** | Names, titles, short answers | Minimum and maximum length; a **Format** (email address, URL, slug or your own **Regex**); **Markdown** |
| **Multi-line text** | Paragraphs of plain text | Maximum length; **Markdown** |
| **Number** | Amounts, counts, scores | Minimum, maximum, **Whole numbers only** |
| **Checkbox** | Yes / no | |
| **Date** | A calendar date | Earliest and latest date |
| **Select** | One of a fixed list of choices | The **Choices**: each has a label people see and a value that's stored |

Formats check text as it's typed, so an email field only accepts something that looks like an
email address.

With **Regex**, you write the **Pattern** the text must follow, such as `[A-Z]{3}-\d{4}` for a code
like `ABC-1234`. The whole value has to match, so you don't need `^` and `$`. Put `(?i)` at the
start to ignore upper and lower case. Patterns use the RE2 syntax, which has everything common
except backreferences (`\1`) and lookaround (`(?=…)`, `(?<!…)`); the builder tells you when a
pattern uses them. **Message when it doesn't match** is the error people see, for example "Use the
form ABC-1234". Without one, they see "Doesn't match the required pattern".

## Markdown

Turn on **Markdown** for a single-line or multi-line text field to let people format it with
[Markdown](https://commonmark.org/help/) as they type:

| Type | To get |
|---|---|
| `**bold**`, `*italics*`, `~~struck~~`, `` `code` `` | **bold**, *italics*, ~~struck~~, `code` |
| `[the plan](https://example.com)` | a link (to a web page or an email address) |
| `# Heading`, `- item`, `1. item`, `> quote` | headings, lists and quotes (multi-line text only) |

Under the field, **Preview Markdown** shows the text formatted as you type. Documents print it
formatted wherever the template prints formatted text (the default template, or a **Formatted
text** block of your own, see [Designing a template](../../03-documents/02-templates/01-designing-a-template.md)),
and as plain text, without the Markdown, in a placeholder such as `{{summary}}`. Websites get the
Markdown as it was typed.

HTML in Markdown always shows as text, and pictures show as their description: add pictures with
an image field or a rich text field. Markdown can't be combined with a **Format**, a field with
**Multiple values** or the title field.

A select can allow several choices at once: turn on **Multiple values** (see
[Field settings](04-field-settings.md)).
