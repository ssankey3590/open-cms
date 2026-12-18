# Finding entries

The project's **Entries** tab lists its entries, the most recently changed first. Use the
filters above the list to narrow it down:

- **Content type**: only entries of one content type.
- **Stage**: only drafts, entries in review, custom stages, or approved entries.
- **Publish status**: only **Published**, **Unpublished**, or entries with **Has unpublished changes** (edited after their last publish). Entries with unpublished changes also show an **Unpublished changes** badge in the **Live in** column.
- **Sort by**: order by recently updated, oldest updated, title (A–Z or Z–A), or creation date.
- **Only mine**: only entries you created.
- **Search**: only entries containing some text.

The filters combine, and **Rows per page** sets how many entries each page shows. The project's
**Overview** tab also links directly into pre-filtered views (such as entries waiting for your
review or entries with unpublished changes).

## Searching

Search looks for the text you type in each entry's title and in its text fields: single-line and
multi-line text, rich text and tables, also inside groups, global fields and pages, and in the
entry's [translations](04-translations.md). Case doesn't matter, and what you type is searched
for as it is: `(draft)` finds "Beta (draft)".

When an entry is found in one of its fields rather than its title, the list says where, under
the title: the field's name and the words around the text found, for example
**Summary:** Divers inspected the north pier in March.

Numbers, choices, dates, links to other entries and files aren't searched, and neither are
entries in the [Trash](09-the-trash.md). Search follows changes to the content type: a field
that's renamed shows its new name, and the values of a field that's removed are no longer found.

## Asking Claude

Claude searches the same way, for example: "Find the entries that mention the north pier." See
[What Claude can do](../08-claude/03-what-claude-can-do.md).
