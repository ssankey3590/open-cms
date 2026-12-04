#!/usr/bin/env python3
"""Turns a filled-in Word document into a OpenCMS Word template.

Replaces sample text with {{placeholders}} everywhere (body, tables, headers and
footers), keeping the document's look. Needs python-docx.

  python3 docx_to_word_template.py filled.docx template.docx replacements.json

replacements.json maps text found in the document to what replaces it:

  {
    "Acme Corporation": "{{customer}}",
    "WidgetTracker": "{{project_title}}",
    "Ada Lovelace": "{{#contacts}}{{name}}",
    "ada@example.com": "{{email}}{{/contacts}}"
  }

The last two show a repeating table row: put the loop's opening tag in the first
cell of one sample row and its closing tag in the last cell; delete the other
sample rows in Word first (or list their texts with an empty replacement "").

Longer texts are replaced first. A paragraph that changes keeps the formatting of
its first run (mixed formatting inside that paragraph is lost); other paragraphs
are untouched. Prints which replacements were made and which weren't found.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path


def paragraphs(document):
    """Every paragraph: body, tables (nested too), headers and footers."""
    def from_container(container):
        yield from container.paragraphs
        for table in getattr(container, "tables", []):
            for row in table.rows:
                for cell in row.cells:
                    yield from from_container(cell)

    yield from from_container(document)
    for section in document.sections:
        for part in (section.header, section.footer, section.first_page_header, section.first_page_footer,
                     section.even_page_header, section.even_page_footer):
            if part is not None and not part.is_linked_to_previous:
                yield from from_container(part)


def convert(source: Path, target: Path, replacements: dict[str, str]) -> dict:
    try:
        import docx  # python-docx
    except ImportError:
        sys.exit("This needs python-docx: pip install python-docx")
    document = docx.Document(str(source))
    order = sorted(replacements, key=len, reverse=True)
    counts = {find: 0 for find in order}
    seen = set()
    for p in paragraphs(document):
        if id(p._p) in seen:   # merged cells repeat the same paragraph
            continue
        seen.add(id(p._p))
        text = p.text
        new = text
        for find in order:
            if find and find in new:
                counts[find] += new.count(find)
                new = new.replace(find, replacements[find])
        if new != text and p.runs:
            p.runs[0].text = new
            for run in p.runs[1:]:
                run._r.getparent().remove(run._r)
    document.save(str(target))
    return {
        "template": str(target.resolve()),
        "replaced": {k: v for k, v in counts.items() if v},
        "notFound": [k for k, v in counts.items() if not v],
    }


def main() -> int:
    if len(sys.argv) != 4:
        print(__doc__.strip().splitlines()[0], file=sys.stderr)
        print("Usage: python3 docx_to_word_template.py filled.docx template.docx replacements.json", file=sys.stderr)
        return 2
    source, target, mapping = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    if source.suffix.lower() != ".docx":
        sys.exit("The source must be a .docx file (save .doc files as Word Document first).")
    replacements = json.loads(mapping.read_text(encoding="utf-8"))
    if not isinstance(replacements, dict):
        sys.exit("replacements.json must be an object: {\"text in the document\": \"{{placeholder}}\"}")
    print(json.dumps(convert(source, target, replacements), indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
