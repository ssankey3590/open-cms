#!/usr/bin/env python3
"""Reads a document into a structure Claude can map onto OpenCMS content.

  python3 extract_document.py report.docx                 # JSON on stdout
  python3 extract_document.py report.docx --images ./img  # also saves embedded images
  python3 extract_document.py notes.md --outline          # just the headings
  python3 extract_document.py notes.md --tables ./tables  # also saves each table as a CSV file

Formats: .docx (needs python-docx), .pdf (needs pypdf; text only, no headings or
tables), .md / .markdown, .txt. Output:

  {
    "source": "report.docx", "format": "docx", "title": "…",
    "blocks":   [ {"type": "heading", "level": 1, "text": "…"}, {"type": "paragraph", "text": "…"},
                  {"type": "list", "ordered": false, "items": ["…"]},
                  {"type": "table", "rows": [["…"]], "csv": "./tables/table-1.csv"} ],
    "sections": [ {"title": "…", "level": 1, "blocks": [...], "richText": {ProseMirror doc}, "sections": [...]} ],
    "images":   ["./img/image1.png", …]
  }

"richText" is the section's content as OpenCMS rich text, ready for a rich_text field.
With --tables, every table is also saved as a CSV file ("csv"), to import into a table
field with `opencms.py import-table` / `read-table`; such tables are left out of "richText".
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import zipfile
from pathlib import Path

Block = dict


# ── Readers ───────────────────────────────────────────────────────────────────

def read_docx(path: Path) -> list[Block]:
    try:
        import docx  # python-docx
        from docx.table import Table
        from docx.text.paragraph import Paragraph
    except ImportError:
        sys.exit("Reading .docx needs python-docx: pip install python-docx")
    document = docx.Document(str(path))
    blocks: list[Block] = []
    for child in document.element.body.iterchildren():
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            p = Paragraph(child, document)
            text = p.text.strip()
            if not text:
                continue
            style = (p.style.name if p.style is not None else "") or ""
            if style == "Title":
                blocks.append({"type": "heading", "level": 1, "text": text})
            elif m := re.match(r"Heading (\d)", style):
                blocks.append({"type": "heading", "level": int(m.group(1)), "text": text})
            elif style.startswith("List") or child.find(".//{*}numPr") is not None:
                add_list_item(blocks, text, ordered="Number" in style)
            else:
                blocks.append({"type": "paragraph", "text": text})
        elif tag == "tbl":
            table = Table(child, document)
            rows = [[cell.text.strip() for cell in row.cells] for row in table.rows]
            if any(any(c for c in r) for r in rows):
                blocks.append({"type": "table", "rows": rows})
    return blocks


def read_pdf(path: Path) -> list[Block]:
    try:
        from pypdf import PdfReader
    except ImportError:
        sys.exit("Reading .pdf needs pypdf: pip install pypdf")
    text = "\n\n".join((page.extract_text() or "") for page in PdfReader(str(path)).pages)
    if not text.strip():
        sys.exit("This PDF has no text to read (it may be a scan).")
    return read_text(text)


BULLET = re.compile(r"^\s*(?:[-*•‣◦]|\d+[.)])\s+(.*)$")


def read_text(text: str) -> list[Block]:
    """Plain text: paragraphs split by blank lines; bullet and numbered lines become lists."""
    blocks: list[Block] = []
    for chunk in re.split(r"\n\s*\n", text):
        lines = [l.rstrip() for l in chunk.strip().splitlines() if l.strip()]
        if not lines:
            continue
        if all(BULLET.match(l) for l in lines):
            for l in lines:
                add_list_item(blocks, BULLET.match(l).group(1).strip(), ordered=bool(re.match(r"^\s*\d", l)))
        else:
            blocks.append({"type": "paragraph", "text": " ".join(l.strip() for l in lines)})
    return blocks


def read_markdown(text: str) -> list[Block]:
    blocks: list[Block] = []
    para: list[str] = []
    table: list[list[str]] = []

    def flush():
        nonlocal para, table
        if para:
            blocks.append({"type": "paragraph", "text": " ".join(para)})
            para = []
        if table:
            blocks.append({"type": "table", "rows": table})
            table = []

    for line in text.splitlines():
        s = line.strip()
        if not s:
            flush()
        elif m := re.match(r"^(#{1,6})\s+(.*?)\s*#*$", s):
            flush()
            blocks.append({"type": "heading", "level": len(m.group(1)), "text": strip_md(m.group(2))})
        elif s.startswith("|"):
            if para:
                flush()
            cells = [strip_md(c.strip()) for c in table_cells(s)]
            if not all(re.fullmatch(r":?-{1,}:?", c) for c in cells):   # skip the |---| line
                table.append(cells)
        elif m := BULLET.match(s):
            if para or table:
                flush()
            add_list_item(blocks, strip_md(m.group(1)), ordered=bool(re.match(r"^\d", s)))
        else:
            if table:
                flush()
            para.append(strip_md(s))
    flush()
    return blocks


def table_cells(line: str) -> list[str]:
    """The cells of a Markdown table row: split on | except escaped (\\|) or in `code`."""
    cells, cell, code = [], "", False
    body = line.strip()
    body = body[1:] if body.startswith("|") else body
    body = body[:-1] if body.endswith("|") and not body.endswith("\\|") else body
    i = 0
    while i < len(body):
        ch = body[i]
        if ch == "\\" and i + 1 < len(body) and body[i + 1] == "|":
            cell += "|"
            i += 2
            continue
        if ch == "`":
            code = not code
        if ch == "|" and not code:
            cells.append(cell)
            cell = ""
        else:
            cell += ch
        i += 1
    cells.append(cell)
    return cells


def strip_md(s: str) -> str:
    s = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", s)
    s = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s)
    return re.sub(r"(\*\*|__|\*|_|`)(.+?)\1", r"\2", s).strip()


def add_list_item(blocks: list[Block], text: str, ordered: bool) -> None:
    last = blocks[-1] if blocks else None
    if last and last["type"] == "list" and last["ordered"] == ordered:
        last["items"].append(text)
    else:
        blocks.append({"type": "list", "ordered": ordered, "items": [text]})


# ── Structure ─────────────────────────────────────────────────────────────────

def sections_of(blocks: list[Block]) -> list[dict]:
    """Nests blocks under their headings."""
    root: dict = {"level": 0, "sections": [], "blocks": []}
    stack = [root]
    for b in blocks:
        if b["type"] == "heading":
            while stack[-1]["level"] >= b["level"]:
                stack.pop()
            section = {"title": b["text"], "level": b["level"], "blocks": [], "sections": []}
            stack[-1]["sections"].append(section)
            stack.append(section)
        else:
            stack[-1]["blocks"].append(b)

    def finish(s: dict) -> dict:
        s["richText"] = rich_text(s["blocks"])
        for child in s["sections"]:
            finish(child)
        return s

    out = [finish(s) for s in root["sections"]]
    if root["blocks"]:   # content before the first heading
        out.insert(0, finish({"title": "", "level": 0, "blocks": root["blocks"], "sections": []}))
    return out


def text_nodes(text: str) -> list[dict]:
    return [{"type": "text", "text": text}] if text else []


def rich_text(blocks: list[Block]) -> dict | None:
    """Blocks as OpenCMS rich text (ProseMirror JSON). Tables become one paragraph per row."""
    content: list[dict] = []
    for b in blocks:
        if b["type"] == "heading":
            content.append({"type": "heading", "attrs": {"level": min(4, max(2, b["level"]))}, "content": text_nodes(b["text"])})
        elif b["type"] == "paragraph":
            content.append({"type": "paragraph", "content": text_nodes(b["text"])})
        elif b["type"] == "list":
            items = [{"type": "listItem", "content": [{"type": "paragraph", "content": text_nodes(t)}]} for t in b["items"]]
            node: dict = {"type": "orderedList" if b["ordered"] else "bulletList", "content": items}
            if b["ordered"]:
                node["attrs"] = {"start": 1}
            content.append(node)
        elif b["type"] == "table" and not b.get("csv"):   # a table saved as CSV goes into a table field instead
            content.extend({"type": "paragraph", "content": text_nodes(" | ".join(c for c in row if c))} for row in b["rows"] if any(row))
    return {"type": "doc", "content": content} if content else None


def save_images(path: Path, out: Path) -> list[str]:
    """Embedded images of a .docx, saved to a folder (to upload as assets)."""
    out.mkdir(parents=True, exist_ok=True)
    saved = []
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            if name.startswith("word/media/") and re.search(r"\.(png|jpe?g|gif|webp)$", name, re.I):
                target = out / Path(name).name
                target.write_bytes(z.read(name))
                saved.append(str(target))
    return saved


def save_tables(blocks: list[Block], out: Path) -> None:
    """Writes each table to <out>/table-<n>.csv (n in document order) and notes the path on its block."""
    tables = [b for b in blocks if b["type"] == "table"]
    if not tables:
        return
    out.mkdir(parents=True, exist_ok=True)
    for n, b in enumerate(tables, 1):
        target = out / f"table-{n}.csv"
        with target.open("w", newline="", encoding="utf-8") as f:
            csv.writer(f).writerows(b["rows"])
        b["csv"] = str(target.resolve())


def extract(path: Path, images: Path | None = None, tables: Path | None = None) -> dict:
    suffix = path.suffix.lower()
    if suffix == ".docx":
        fmt, blocks = "docx", read_docx(path)
    elif suffix == ".pdf":
        fmt, blocks = "pdf", read_pdf(path)
    elif suffix in (".md", ".markdown"):
        fmt, blocks = "markdown", read_markdown(path.read_text(encoding="utf-8"))
    elif suffix in (".txt", ".text"):
        fmt, blocks = "text", read_text(path.read_text(encoding="utf-8"))
    else:
        sys.exit(f"Can't read {suffix or 'this'} files: use .docx, .pdf, .md or .txt")
    if tables is not None:
        save_tables(blocks, tables)
    title = next((b["text"] for b in blocks if b["type"] == "heading"), path.stem)
    result = {"source": path.name, "format": fmt, "title": title, "blocks": blocks, "sections": sections_of(blocks)}
    if images is not None:
        result["images"] = save_images(path, images) if fmt == "docx" else []
    return result


def outline(sections: list[dict], depth: int = 0) -> list[str]:
    lines = []
    for s in sections:
        kinds = ", ".join(sorted({b["type"] for b in s["blocks"]})) or "no content"
        lines.append(f"{'  ' * depth}- {s['title'] or '(before the first heading)'}  [{kinds}]")
        lines.extend(outline(s["sections"], depth + 1))
    return lines


def main() -> int:
    ap = argparse.ArgumentParser(description="Read a document into headings, paragraphs, lists and tables (JSON).")
    ap.add_argument("file")
    ap.add_argument("--images", help="folder to save a .docx's embedded images in")
    ap.add_argument("--tables", help="folder to save each table in as a CSV file (to import into table fields)")
    ap.add_argument("--outline", action="store_true", help="print only the section outline")
    args = ap.parse_args()
    path = Path(args.file)
    if not path.is_file():
        sys.exit(f"No such file: {path}")
    result = extract(path, Path(args.images) if args.images else None, Path(args.tables) if args.tables else None)
    if args.outline:
        print(f"{result['title']} ({result['format']})")
        print("\n".join(outline(result["sections"])))
    else:
        print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
