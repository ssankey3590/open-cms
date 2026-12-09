#!/usr/bin/env python3
"""Exports OpenCMS entries as Word (or PDF) files.

  python3 export_word.py "<project>" --content-type press_release --out ./exports/
  python3 export_word.py "<project>" --entry <id> [--entry <id> …] --out ./exports/ --template "Brochure"

Uses opencms.py from the opencms skill (installed next to this one).
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve()
for candidate in (HERE.parents[2] / "opencms" / "scripts", HERE.parents[1] / "scripts"):
    if (candidate / "opencms.py").is_file():
        sys.path.insert(0, str(candidate))
        break
try:
    from opencms import OpenCMS, OpenCMSError
except ImportError:
    sys.exit("opencms.py not found: install the opencms skill next to this one.")


def main() -> int:
    ap = argparse.ArgumentParser(description="Export OpenCMS entries as Word or PDF files.")
    ap.add_argument("project", help="project id, slug or name")
    ap.add_argument("--entry", action="append", default=[], help="an entry id (repeatable)")
    ap.add_argument("--content-type", help="export every entry of this content type")
    ap.add_argument("--stage", help="only entries at this stage: draft, in_review, approved, or one of the project's own by name")
    ap.add_argument("--template", help="template name or id (default: the generated one)")
    ap.add_argument("--format", choices=["docx", "pdf", "md"], default="docx")
    ap.add_argument("--locale")
    ap.add_argument("--out", default=".", help="folder for the files")
    args = ap.parse_args()
    if not args.entry and not args.content_type:
        ap.error("give --entry or --content-type")

    try:
        g = OpenCMS()
        pid = g.find_project(args.project)["id"]
        ids = list(args.entry)
        if args.content_type:
            stage = g.stage_key(pid, args.stage) if args.stage else None
            offset = 0
            while True:
                page = g.get(f"/projects/{pid}/entries", contentType=args.content_type, stage=stage, limit=100, offset=offset)
                ids += [e["id"] for e in page["items"]]
                offset += len(page["items"])
                if offset >= page["total"] or not page["items"]:
                    break
    except OpenCMSError as e:
        print(json.dumps(e.to_json(), indent=2, ensure_ascii=False), file=sys.stderr)
        return 1

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    done, failed = [], []
    for eid in ids:
        try:
            done.append(g.export(pid, eid, args.format, args.template, args.locale, out))
        except OpenCMSError as e:
            failed.append({"entry": eid, "error": e.message})
    print(json.dumps({"exported": done, "failed": failed}, indent=2, ensure_ascii=False))
    return 1 if failed and not done else 0


if __name__ == "__main__":
    sys.exit(main())
