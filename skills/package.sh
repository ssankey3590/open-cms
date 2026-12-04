#!/bin/sh
# Zips each skill for upload to Claude Desktop / claude.ai (Settings → Capabilities → Skills).
# Uploaded skills may not see each other, so each zip gets its own copy of opencms.py.
set -eu
cd "$(dirname "$0")"
rm -rf dist && mkdir -p dist
for skill in opencms-cms opencms-document-import opencms-spreadsheet-import opencms-diagrams opencms-word-export; do
  stage="dist/$skill"
  mkdir -p "$stage"
  cp -R "$skill/." "$stage/"
  mkdir -p "$stage/scripts"
  cp opencms-cms/scripts/opencms.py "$stage/scripts/opencms.py"
  find "$stage" -name '__pycache__' -prune -exec rm -rf {} +
  (cd dist && python3 -m zipfile -c "$skill.zip" "$skill")
  rm -rf "$stage"
  echo "dist/$skill.zip"
done
