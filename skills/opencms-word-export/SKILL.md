---
name: opencms-word-export
description: Produce Word (.docx), PDF or Markdown documents from OpenCMS entries - export one entry or every entry of a content type with a chosen document template and language, or fill in a template from data by creating an entry and exporting it. Use when the user wants a Word, PDF or Markdown document out of OpenCMS.
---

# Word export

OpenCMS renders documents itself: an entry plus a **document template** gives a Word, PDF or
Markdown file, the same as **Export → Export Word** (or PDF, or Markdown) in the app. Uses the **opencms** skill's
`opencms.py` (install both skills together, or use the packaged copy in `scripts/`; set up the
token there first).

## One entry

```bash
python3 ../opencms/scripts/opencms.py export "<project>" <entry id> --format docx --out ./exports/
```

- `--template "<name or id>"`: one of the content type's templates (list them with
  `opencms.py templates "<project>" --content-type <uid>`). Without it, the generated default
  template is used, which lists every field.
- `--locale fr-fr`: export in another of the project's languages.
- `--format pdf` for a PDF (not with Word or Markdown templates, which make only their own kind
  of file).
- `--format md` for Markdown: the `.md` file itself when the document shows no pictures, else a zip
  holding `<entry>.md` and an `<entry>_images/` folder with the pictures and diagrams it links to
  (unzip it to read or edit the Markdown); the output's `filename` ends in `.md` or `.zip`. Markdown templates
  (`.md` files with the same placeholders as Word templates) make Markdown only:
  `opencms.py starter-markdown-file` writes one with every field, `upload-markdown-template` adds it,
  `download-markdown-template` / `replace-markdown-template` change it.

It waits for the file and prints `{path, filename, size}`. Find the entry first if you only have
its title: `opencms.py entries "<project>" --q "<words in the title>"`.

## Many entries

```bash
python3 scripts/export_word.py "<project>" --content-type <uid> --out ./exports/ [--template "<name>"] [--stage approved]
python3 scripts/export_word.py "<project>" --entry <id> --entry <id> --out ./exports/
```

Exports each entry and prints a summary of the files made (and any that failed, with why).

## A document from data

When the user has the values but no entry yet (for example "make the Word brief for this
customer"): create the entry with the values (`opencms.py create-entry`, see the opencms skill),
export it, and tell the user the entry was created (they can delete it if it was a one-off).

## Notes

- The export uses the entry as **saved**; recent edits made through the API are included.
- Images in the entry appear in PDF, Markdown and block-template Word files, and in Markdown
  templates, but not in Word templates.
- If a template's placeholders print nothing, check them against the content type's field uids
  (the template's `warnings` list mismatches).
