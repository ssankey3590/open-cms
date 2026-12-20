#!/usr/bin/env python3
"""OpenCMS as an MCP server, for Claude Desktop with a CMS on this machine.

Claude Desktop runs skills in a cloud sandbox, which can't reach a CMS on
localhost; this server runs locally (in WSL on Windows) and gives Claude the same
abilities as the skills, as tools. Standard library only: MCP over stdio is
newline-delimited JSON-RPC 2.0.

Setup: create a personal access token in OpenCMS, then once:
  python3 ../opencms/scripts/opencms.py configure --url http://localhost:3001 --token gpat_...
and add this server to Claude Desktop's config (see README.md next to this file).
"""
from __future__ import annotations

import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import traceback
from contextlib import redirect_stdout
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKILLS = HERE.parent
sys.path.insert(0, str(SKILLS / "opencms" / "scripts"))
sys.path.insert(0, str(SKILLS / "opencms-document-import" / "scripts"))

from opencms import OpenCMS, OpenCMSError  # noqa: E402

SERVER = {"name": "opencms", "version": "1.0.0"}
PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"]
REFERENCES = {
    "content-model": SKILLS / "opencms" / "reference" / "content-model.md",
    "templates": SKILLS / "opencms" / "reference" / "templates.md",
    "api": SKILLS / "opencms" / "reference" / "api.md",
    "document-import": SKILLS / "opencms-document-import" / "SKILL.md",
    "spreadsheet-import": SKILLS / "opencms-spreadsheet-import" / "SKILL.md",
    "diagrams": SKILLS / "opencms-diagrams" / "SKILL.md",
    "drawio-xml": SKILLS / "opencms-diagrams" / "reference" / "drawio-xml.md",
}
EXPORT_DIR = Path(os.environ.get("OPENCMS_EXPORT_DIR", Path.home() / "opencms-exports"))


def local_path(p: str) -> Path:
    """A path on this machine; Windows paths (C:\\…) are turned into WSL paths when running in WSL."""
    if re.match(r"^[A-Za-z]:[\\/]", p) and shutil.which("wslpath"):
        return Path(subprocess.run(["wslpath", "-u", p], capture_output=True, text=True, check=True).stdout.strip())
    return Path(p).expanduser()


def shown_path(p: Path) -> str:
    """A path the user can open: the Windows form too, in WSL."""
    if shutil.which("wslpath"):
        win = subprocess.run(["wslpath", "-w", str(p)], capture_output=True, text=True).stdout.strip()
        if win:
            return f"{p} ({win})"
    return str(p)


# ── Tools ─────────────────────────────────────────────────────────────────────

S = lambda desc, **extra: {"type": "string", "description": desc, **extra}  # noqa: E731
OBJ = lambda desc: {"type": "object", "description": desc}  # noqa: E731
PROJECT = S("project id, slug or name")

TOOLS: list[dict] = [
    {"name": "opencms_whoami", "description": "The OpenCMS user the token acts as.", "inputSchema": {"type": "object", "properties": {}}},
    {"name": "opencms_list_projects", "description": "Teams and projects the user can open.", "inputSchema": {"type": "object", "properties": {}}},
    {"name": "opencms_reference",
     "description": "Reference docs: 'content-model' (field types, schema rules, entry value shapes — read before writing a schema or entry values), "
                    "'templates' (document template blocks and placeholders), 'api' (every endpoint), 'document-import' (how to turn documents into content), "
                    "'spreadsheet-import' (spreadsheet data and document tables into table fields).",
     "inputSchema": {"type": "object", "properties": {"topic": S("which document", enum=list(REFERENCES))}, "required": ["topic"]}},
    {"name": "opencms_content_types", "description": "A project's content types, or one content type's full schema and form steps when uid is given.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "uid": S("content type uid (optional)")}, "required": ["project"]}},
    {"name": "opencms_create_content_type",
     "description": "Create a content type: definition = {title, uid?, description?, titleField?, singleton?, schema: [fields], formLayout?: {steps}}. "
                    "Validation errors come back with paths to fix. Show the user the design first.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "definition": OBJ("the content type")}, "required": ["project", "definition"]}},
    {"name": "opencms_update_content_type",
     "description": "Save changes to a content type (any of title, description, titleField, singleton, schema, formLayout). Changes that affect existing entries "
                    "are refused (409 breaking_changes) until resent with acknowledge_breaking_changes after the user agrees. Removed fields "
                    "that block templates print are listed in details.templateFields (path, entriesWithValue, templates): ask the user "
                    "whether to also take them out of those templates (remove_from_templates).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "uid": S("content type uid"), "changes": OBJ("fields to change"),
                     "acknowledge_breaking_changes": {"type": "boolean"},
                     "remove_from_templates": {"type": "boolean", "description": "also remove removed fields from the document templates that print them"}},
                     "required": ["project", "uid", "changes"]}},
    {"name": "opencms_sections",
     "description": "A team's sections: the page types of flexible documents (content types with a blocks field set to use the team's sections). "
                    "With uid, one section's fields (and, for team admins, the content types that use the sections).",
     "inputSchema": {"type": "object", "properties": {"team": S("team id, slug or name"), "uid": S("section uid (optional)")}, "required": ["team"]}},
    {"name": "opencms_save_section",
     "description": "Create a section (no uid, or a new one) or save changes to one (team admins): section = {title, uid?, description?, titleField?, fields}. "
                    "Fields follow the content model, without references, global fields or blocks. Every flexible content type in the team's projects "
                    "gets the change; changes that affect existing entries are refused (409 breaking_changes) until resent with "
                    "acknowledge_breaking_changes after the user agrees.",
     "inputSchema": {"type": "object", "properties": {"team": S("team id, slug or name"), "uid": S("the section to change (omit to create one)"),
                     "section": OBJ("{title, uid?, description?, titleField?, fields}"), "acknowledge_breaking_changes": {"type": "boolean"}},
                     "required": ["team", "section"]}},
    {"name": "opencms_delete_section",
     "description": "Remove a section from the team's library (team admins). Pages of it in entries are kept in drafts but must be removed before "
                    "review or publishing, so it needs acknowledge_breaking_changes while a content type uses the sections.",
     "inputSchema": {"type": "object", "properties": {"team": S("team id, slug or name"), "uid": S("section uid"), "acknowledge_breaking_changes": {"type": "boolean"}},
                     "required": ["team", "uid"]}},
    {"name": "opencms_add_page",
     "description": "Add a page to a flexible document's entry: one of the team's sections (its uid), with field values, at the end or at position. "
                    "Each page starts on a new page when the document is exported.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"), "section": S("section uid"),
                     "values": OBJ("the page's field values (shapes in the 'content-model' reference)"),
                     "position": {"type": "integer", "description": "0 for first (default: last)"}},
                     "required": ["project", "entry_id", "section"]}},
    {"name": "opencms_content_type_from_entry",
     "description": "Make a fixed content type shaped like a flexible document's entry, once that kind of document has settled: its fixed fields, "
                    "then one group (named after the page) and form step per page. Also makes a draft copy of the entry in it unless copy_entry is false; "
                    "the entry itself stays as it is. Show the user the resulting structure first.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"), "title": S("the new content type's name"),
                     "uid": S("its uid (default: from the name)"), "copy_entry": {"type": "boolean", "description": "default true"}},
                     "required": ["project", "entry_id", "title"]}},
    {"name": "opencms_export_library",
     "description": "Save a team's library (content types, global fields) and its sections as a file on this machine, to import into a team in "
                    "another installation; optionally only some library item ids or section uids. Returns the file's path.",
     "inputSchema": {"type": "object", "properties": {"team": S("team id, slug or name"), "ids": {"type": "array", "items": {"type": "string"}, "description": "library item ids"},
                     "sections": {"type": "array", "items": {"type": "string"}, "description": "section uids"}, "out_dir": S("folder (default ~/opencms-exports)")},
                     "required": ["team"]}},
    {"name": "opencms_import_library",
     "description": "Import a team library file into a team (team admins). Use preview first and show the user what's new or replaced; then import, "
                    "optionally only some items (\"kind:uid\"). New and replaced sections update every flexible content type of the team's projects; "
                    "changes that affect existing pages are refused (409 breaking_changes) until resent with acknowledge_breaking_changes after the user agrees.",
     "inputSchema": {"type": "object", "properties": {"team": S("team id, slug or name"), "path": S("library file path"), "preview": {"type": "boolean"},
                     "only": {"type": "array", "items": {"type": "string"}, "description": "items to import, as kind:uid"},
                     "acknowledge_breaking_changes": {"type": "boolean"}}, "required": ["team", "path"]}},
    {"name": "opencms_move_field",
     "description": "Move a field of a content type into a group, or out to the top level; every entry's values move with it (history and "
                    "published copies too). field and into are uid paths (contacts.email; into '' is the top level). Moving out of a list "
                    "(a multiple group) moves only its first item's value: refused (409 breaking_changes) until resent with "
                    "acknowledge_breaking_changes after the user agrees.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "content_type": S("content type uid (or a global field's, with global_field)"),
                     "field": S("the field's uid path"), "into": S("the group's uid path ('' for the top level)"),
                     "after": S("the field there to put it after (default: last)"), "acknowledge_breaking_changes": {"type": "boolean"},
                     "global_field": {"type": "boolean", "description": "move inside the global field content_type names; values move wherever it's used"}},
                     "required": ["project", "content_type", "field"]}},
    {"name": "opencms_copy_field",
     "description": "Copy a field with everything in it (a group's fields, a blocks field's block types) and paste it into the same or another "
                    "schema, as the builder's Copy and Paste do. source and to: a content type's uid, global:<uid> for a global field, block:<uid> for a reusable block or "
                    "section:<uid> for a section of the project's team. field and into are uid paths (contacts.email; sections.hero is a block "
                    "type of the blocks field sections; into '' is the top level, into a blocks field pastes a group or block type as a block "
                    "type). A taken uid gets a new one, a taken name ' (copy)'. Only new fields: values aren't copied.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "source": S("the schema to copy from"), "field": S("the field's uid path"),
                     "to": S("the schema to paste into (default: the source)"), "to_project": S("project of to (default: the same)"),
                     "into": S("the list's uid path ('' for the top level)"), "after": S("the field there to put it after (default: last)"),
                     "acknowledge_breaking_changes": {"type": "boolean", "description": "a required field added to a content type with entries"}},
                     "required": ["project", "source", "field"]}},
    {"name": "opencms_move_section_field",
     "description": "Move a field inside one of the team's sections (team admins): its values move along in that section's pages, in the "
                    "entries of every flexible content type of the team's projects. Paths as for opencms_move_field, from the section's fields.",
     "inputSchema": {"type": "object", "properties": {"team": S("team id, slug or name"), "section": S("section uid"), "field": S("the field's uid path"),
                     "into": S("the group's uid path ('' for the section's top level)"), "after": S("the field there to put it after (default: last)"),
                     "acknowledge_breaking_changes": {"type": "boolean"}}, "required": ["team", "section", "field"]}},
    {"name": "opencms_markdown_field",
     "description": "Let a single-line or multi-line text field hold Markdown (markdown false: plain text again). Forms then offer a "
                    "Markdown preview; documents print it formatted where the template prints formatted text (the default template, a "
                    "richText block) and as plain text in {{placeholders}}; websites get the Markdown as typed. Not for a field with a "
                    "format (email, URL…), a list of values or the title field.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "schema": S("a content type's uid, global:<uid>, block:<uid> or section:<uid>"),
                     "field": S("the field's uid path (contacts.note; through blocks, pages.quote.text)"),
                     "markdown": {"type": "boolean", "description": "default true"}}, "required": ["project", "schema", "field"]}},
    {"name": "opencms_unique_field",
     "description": "Make a top-level single-line text or number field of a content type unique (unique false: values may repeat again): no "
                    "two entries may then share a value (text compared without case or surrounding spaces; empty values and entries in the "
                    "Trash don't count). Refused while entries share a value (duplicate_values lists them: change those first), and for "
                    "lists, translatable or Markdown text.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "content_type": S("content type uid"), "field": S("the field's uid"),
                     "unique": {"type": "boolean", "description": "default true"}}, "required": ["project", "content_type", "field"]}},
    {"name": "opencms_auto_id_field",
     "description": "Number the items of a list of groups automatically (a top-level group field with multiple items): each item gets an ID "
                    "made of the prefix and its number, padded with zeros to digits (\"CAD-007\"), from start on. It adds the list's Auto ID "
                    "field (with its settings replaced if it has one); parent also adds a Parent ID field (another item's ID, or none) and "
                    "children a Child IDs field (worked out from the parents, never sent). recount: manual (default) keeps the IDs items "
                    "have, automatic closes the gaps when an item is removed. Changing the prefix, digits or start of a list whose items have "
                    "IDs rewrites them: refused (409 breaking_changes) until resent with acknowledge_breaking_changes after the user agrees. "
                    "The prefix may hold letters, digits, spaces and - _ . / : only, at most 30 characters.",
     "inputSchema": {"type": "object", "properties": {
         "project": PROJECT, "content_type": S("content type uid"), "field": S("the list's uid: a top-level group with multiple items"),
         "prefix": S("before the number, e.g. \"CAD-\" (letters, digits, spaces and - _ . / : only, at most 30)"),
         "digits": {"type": "integer", "description": "how many digits the number has, padded with zeros (default 1)"},
         "start": {"type": "integer", "description": "the number the list starts at (default 1)"},
         "recount": S("manual (keep the IDs items have, default) or automatic (close the gaps when an item is removed)",
                      enum=["manual", "automatic"]),
         "parent": {"type": "boolean", "description": "also add a Parent ID field"},
         "children": {"type": "boolean", "description": "also add a Child IDs field"},
         "acknowledge_breaking_changes": {"type": "boolean", "description": "confirm a change that rewrites the IDs items already have"}},
         "required": ["project", "content_type", "field", "prefix"]}},
    {"name": "opencms_recount_ids",
     "description": "Number a list's items with Auto IDs again (an edit of the entry, as the list's Recount IDs does): mode gaps closes the "
                    "gaps between their numbers, keeping their order (CAD-2, CAD-5 → CAD-1, CAD-2); order numbers them by their place in the "
                    "list. Parent IDs follow their items; Child IDs are worked out again.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"), "field": S("the list's uid"),
                     "mode": S("gaps (default) or order", enum=["gaps", "order"])}, "required": ["project", "entry_id", "field"]}},
    {"name": "opencms_print_as_table",
     "description": "Show a group field as a table in generated Word and PDF documents, or (table false) as headings and values again; the entry "
                    "form doesn't change. A list of groups prints a row per item and a column per field; a single group, its fields' names and values.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "content_type": S("content type uid"), "field": S("group uid (group.uid inside a group)"),
                     "table": {"type": "boolean", "description": "default true"}}, "required": ["project", "content_type", "field"]}},
    {"name": "opencms_list_entries", "description": "Entries of a project, with optional content type, text search, sort order, and publish status filter "
                                             "(published, unpublished, stale / has unpublished changes). Each item includes publishedIn, staleIn, and hasUnpublishedChanges.",
     "inputSchema": {"type": "object", "properties": {
         "project": PROJECT,
         "content_type": S("content type uid"),
         "query": S("words in the title or text fields"),
         "sort": S("sort order", enum=["updated_desc", "updated_asc", "title_asc", "title_desc", "created_desc", "created_asc"]),
         "publish_status": S("publish status filter", enum=["published", "unpublished", "stale"]),
         "environment": S("environment uid to combine with publish_status"),
     }, "required": ["project"]}},
    {"name": "opencms_get_entry", "description": "One entry with its field values, version, stage and the content type's schema.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id")}, "required": ["project", "entry_id"]}},
    {"name": "opencms_create_entry", "description": "Create a draft entry: fields = {field uid: value} (shapes in the 'content-model' reference).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "content_type": S("content type uid"), "fields": OBJ("field values")},
                     "required": ["project", "content_type", "fields"]}},
    {"name": "opencms_update_entry", "description": "Save field values on an entry (merged into the current values unless replace is true).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"), "fields": OBJ("field values"), "replace": {"type": "boolean"}},
                     "required": ["project", "entry_id", "fields"]}},
    {"name": "opencms_upload_file", "description": "Upload a file on this machine to the project's assets (optionally into a folder: id or name); returns the asset id for file/image fields.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "path": S("file path"), "folder": S("asset folder (id or name)")}, "required": ["project", "path"]}},
    {"name": "opencms_create_template",
     "description": "Create a block document template for a content type; definition = {layout, theme, page} (see the 'templates' reference), or omit it to start from the default.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "content_type": S("content type uid"), "name": S("template name"), "definition": OBJ("{layout, theme, page}")},
                     "required": ["project", "content_type", "name"]}},
    {"name": "opencms_upload_word_template", "description": "Upload a .docx with {{placeholders}} as a Word template for a content type.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "content_type": S("content type uid"), "name": S("template name"), "path": S(".docx path")},
                     "required": ["project", "content_type", "name", "path"]}},
    {"name": "opencms_upload_markdown_template",
     "description": "Upload a .md with {{placeholders}} (the same as Word templates') as a Markdown template for a content type; it makes "
                    "Markdown exports. Start from the starter file (opencms_templates with a starter_path ending in .md).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "content_type": S("content type uid"), "name": S("template name"), "path": S(".md path")},
                     "required": ["project", "content_type", "name", "path"]}},
    {"name": "opencms_export_entry",
     "description": "Export an entry as Word, PDF or Markdown and save it on this machine; returns the file's path. A Markdown export is a .md file "
                    "when the document shows no pictures, else a zip holding <entry>.md and an images folder with its pictures and diagrams.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"), "format": S("docx, pdf or md", enum=["docx", "pdf", "md"]),
                     "template": S("template name or id (default: generated)"), "locale": S("language code"), "out_dir": S("folder (default ~/opencms-exports)")},
                     "required": ["project", "entry_id"]}},
    {"name": "opencms_extract_document",
     "description": "Read a .docx, .pdf, .md or .txt file on this machine into headings, paragraphs, lists and tables, nested in sections with ready-made rich text. "
                    "Each table is also saved as a CSV file (its block's \"csv\" path): import that file into a table field with opencms_import_table, "
                    "never by copying the table's text.",
     "inputSchema": {"type": "object", "properties": {"path": S("document path"), "outline_only": {"type": "boolean"},
                     "tables_dir": S("folder for the tables' CSV files (default: a new temporary folder)")}, "required": ["path"]}},
    {"name": "opencms_read_spreadsheet",
     "description": "Read an .xlsx, .csv or .tsv file on this machine as OpenCMS reads it: each sheet's rows of cell text (dates as YYYY-MM-DD, percentages with %). "
                    "Use it to look at a spreadsheet before importing.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "path": S("spreadsheet path"), "sheet": S("only this sheet (name or number)"),
                     "max_rows": {"type": "integer", "description": "rows to return per sheet (default 50)"}}, "required": ["project", "path"]}},
    {"name": "opencms_read_table",
     "description": "A spreadsheet (or a CSV saved from a document's table) as a table field value {header, rows}, to put in opencms_create_entry's fields.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "path": S("spreadsheet or CSV path"), "sheet": S("sheet name or number"),
                     "range": S("cells, e.g. A1:D20 or B:D"), "header": {"type": "boolean", "description": "first row holds the column names (default true)"},
                     "columns": {"type": "array", "items": {"type": "string"}, "description": "the field's fixed columns, if it has them"}},
                     "required": ["project", "path"]}},
    {"name": "opencms_import_table",
     "description": "Read a spreadsheet or CSV file into an entry's table field and save the entry (replacing the table, or appending rows). "
                    "Fixed columns are matched by name.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"), "field": S("table field uid (group.uid inside a group)"),
                     "path": S("spreadsheet or CSV path"), "sheet": S("sheet name or number"), "range": S("cells, e.g. A1:D20 or B:D"),
                     "header": {"type": "boolean", "description": "first row holds the column names (default true)"},
                     "append": {"type": "boolean", "description": "add rows after the existing ones"}},
                     "required": ["project", "entry_id", "field", "path"]}},
    {"name": "opencms_export_table",
     "description": "Save an entry's table field as an Excel workbook (.xlsx) or a CSV file on this machine, as the table's \"Export spreadsheet…\" "
                    "makes it; returns the file's path.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"), "field": S("table field uid (group.uid inside a group)"),
                     "format": S("xlsx (default) or csv", enum=["xlsx", "csv"]), "out_dir": S("folder (default ~/opencms-exports)")},
                     "required": ["project", "entry_id", "field"]}},
    {"name": "opencms_entry_columns",
     "description": "The columns a content type's entries can be exported to a spreadsheet with: {contentType, columns: [{key, label}], tree}. "
                    "Field columns are uid paths (contacts.email; block fields include the block type: pages.quote.author); "
                    "$id, $stage, $publishedIn and $updatedAt are the entry's details. Files, tables and diagrams have no column.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "content_type": S("content type uid")},
                     "required": ["project", "content_type"]}},
    {"name": "opencms_export_entries",
     "description": "Save entries of one content type as an Excel workbook (.xlsx) or a CSV file on this machine, a row per entry and a column "
                    "per field, as the entries list's \"Export…\" and \"Export all…\" make it; returns the file's path. Without entry_ids, "
                    "every entry of the content type (up to 1000), or those matching stage, mine and search.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "content_type": S("content type uid"),
                     "entry_ids": {"type": "array", "items": {"type": "string"}, "description": "these entries (default: all of the content type, up to 1000)"},
                     "columns": {"type": "array", "items": {"type": "string"}, "description": "column keys or labels from opencms_entry_columns (default: every field's)"},
                     "format": S("xlsx (default) or csv", enum=["xlsx", "csv"]), "locale": S("language code (default: the project's default)"),
                     "out_dir": S("folder (default ~/opencms-exports)"),
                     "stage": S("without entry_ids: only entries at this stage", enum=["draft", "in_review", "approved"]),
                     "mine": {"type": "boolean", "description": "without entry_ids: only entries you created"},
                     "search": S("without entry_ids: only entries with this in their title or text fields")},
                     "required": ["project", "content_type"]}},
    {"name": "opencms_import_entries",
     "description": "Make entries of one content type from an Excel workbook (.xlsx) or CSV file on this machine whose columns are the ones "
                    "opencms_export_entries writes (headings or keys), as the entries list's \"Import…\" does: a draft per row; with update, a row "
                    "with an Entry ID saves that entry instead (the file's columns over its values). Call it with preview first: it saves nothing "
                    "and lists each row's action and problems. Rows with problems are never saved, and unless skip_problems a file with any is refused.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "content_type": S("content type uid"), "path": S(".xlsx or .csv path"),
                     "update": {"type": "boolean", "description": "rows with an Entry ID update that entry"},
                     "preview": {"type": "boolean", "description": "only say what each row would do; save nothing"},
                     "skip_problems": {"type": "boolean", "description": "import the other rows when some have problems"}},
                     "required": ["project", "content_type", "path"]}},
    {"name": "opencms_render_diagram",
     "description": "Draw a draw.io diagram as OpenCMS will print it, to check it before using it: give the XML (or a .drawio file's path). "
                    "Returns its size and saves the PNG (its path in \"png\"): look at the picture and fix overlaps or cut-off labels first. "
                    "The 'drawio-xml' reference explains the XML.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "xml": S("draw.io XML (<mxfile>…</mxfile>)"), "path": S("or a .drawio file's path")},
                     "required": ["project"]}},
    {"name": "opencms_import_diagram",
     "description": "Put a draw.io diagram (XML, or a .drawio file's path) in an entry's diagram field, or add it to a rich text field (at the end of the text, "
                    "or in place of the text's diagram number `replace`), and save the entry. Returns the rendered PNG's path too.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"), "field": S("diagram or rich text field uid (group.uid inside a group)"),
                     "xml": S("draw.io XML (<mxfile>…</mxfile>)"), "path": S("or a .drawio file's path"),
                     "replace": {"type": "integer", "minimum": 1, "description": "rich text only: replace the text's diagram number N (1 is the first)"},
                     "caption": S("the caption printed under it (a replaced diagram keeps its own unless given; \"\" removes it)")},
                     "required": ["project", "entry_id", "field"]}},
    {"name": "opencms_set_caption",
     "description": "Set the caption printed under a picture (in documents, and sent to websites) and save the entry: an image or file field's image, "
                    "a diagram field's diagram, or a picture in a rich text field (its images and diagrams, counted in order). \"\" removes the caption.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"),
                     "field": S("image, file, diagram or rich text field uid (group.uid inside a group)"), "caption": S("the caption (\"\" removes it)"),
                     "number": {"type": "integer", "minimum": 1, "description": "a list of images, or rich text: which picture (default 1)"}},
                     "required": ["project", "entry_id", "field", "caption"]}},
    {"name": "opencms_export_diagram",
     "description": "Save an entry's diagram field, or one of the diagrams in a rich text field, as a .drawio file on this machine (the saved draw.io XML, "
                    "as \"Export .drawio file\" makes it), to open in draw.io or diagrams.net; returns the file's path.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"), "field": S("diagram or rich text field uid (group.uid inside a group)"),
                     "number": {"type": "integer", "minimum": 1, "description": "rich text only: which of the text's diagrams (default 1)"},
                     "out_dir": S("folder (default ~/opencms-exports)")},
                     "required": ["project", "entry_id", "field"]}},
    {"name": "opencms_docx_to_word_template",
     "description": "Make a Word template from a filled-in .docx by replacing sample texts with placeholders: replacements = {\"text in the document\": \"{{field}}\"}.",
     "inputSchema": {"type": "object", "properties": {"source": S("filled .docx"), "target": S("template .docx to write"), "replacements": OBJ("text → placeholder")},
                     "required": ["source", "target", "replacements"]}},
    {"name": "opencms_team_members",
     "description": "A team's members and their team roles (team_owner, team_admin, member), or change them: action add (someone from the "
                    "organization, by email, name or id; see action people), set_role or remove (from the team and all its projects). Team "
                    "admins manage admins and members; only team owners appoint, change or remove owners. Returns the members after the change.",
     "inputSchema": {"type": "object", "properties": {"team": S("team id, slug or name"),
                     "action": S("default list", enum=["list", "people", "add", "set_role", "remove"]),
                     "person": S("email, name or id (add, set_role, remove)"), "role": S("team role (add, set_role)", enum=["team_owner", "team_admin", "member"])},
                     "required": ["team"]}},
    {"name": "opencms_project_members",
     "description": "A project's members and their roles, or change them: action add (someone already on the project's team, by email, "
                    "name or id), set_role or remove (from the project; they stay on the team), or my_access (your own role, permissions "
                    "and content type limit here). Roles: owner, admin, publisher, editor, author, contributor, subscriber or a custom role's "
                    "key or name (see opencms_roles). Needs members.manage; only owners and team admins appoint or demote owners, and a "
                    "project always keeps one. Returns the members after the change.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "my_access", "add", "set_role", "remove"]),
                     "person": S("email, name or id (add, set_role, remove)"), "role": S("role key or name (add: default contributor; set_role)")},
                     "required": ["project"]}},
    {"name": "opencms_roles",
     "description": "A project's roles: what each may do (permission keys; the owner role lists them all), its content type limit "
                    "(null: all; []: none, entries read only) and how many hold it. Owners change them: action set (grant / revoke "
                    "permission keys, or reset a default role to its defaults; never the owner role or owner-only permissions), limit "
                    "(content_types: the uids its entry permissions apply to; omit or null to lift the limit, [] for read only everywhere), "
                    "create (a custom role named name, copying the role from), rename (a custom role; its key stays) or delete (a custom "
                    "role nobody holds; 409 role_in_use otherwise). Changes apply to members at once. Returns the role (or all of them).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "set", "limit", "create", "rename", "delete"]),
                     "role": S("role key (editor, custom:…) or name (set, limit, rename, delete)"),
                     "grant": {"type": "array", "items": {"type": "string"}, "description": "permission keys to add (set)"},
                     "revoke": {"type": "array", "items": {"type": "string"}, "description": "permission keys to take away (set)"},
                     "reset": {"type": "boolean", "description": "back to the default role's permissions (set)"},
                     "content_types": {"type": ["array", "null"], "items": {"type": "string"}, "description": "content type uids (limit)"},
                     "name": S("the role's name (create, rename)"), "from": S("the role to copy (create; default contributor)")},
                     "required": ["project"]}},
    {"name": "opencms_languages",
     "description": "A project's languages (defaultLocale and locales: [{code, name, fallback?}]), or change them (settings.manage): "
                    "action add (code such as fr-fr, name, optional fallback: another language), update (name and/or fallback; "
                    "fallback null goes straight to the default language) or remove. Removing a language deletes its translations of "
                    "every entry, published ones too, so it takes two calls: without confirm it only says what would go; show that to "
                    "the user and call again with confirm = the language's code once they agree. The default language is fixed.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "add", "update", "remove"]),
                     "code": S("the language's code, e.g. fr-fr (add, update, remove)"), "name": S("e.g. French (add, update)"),
                     "fallback": {"type": ["string", "null"], "description": "another language's code (add, update)"},
                     "confirm": S("remove: the language's code, as the user confirmed it")},
                     "required": ["project"]}},
    {"name": "opencms_create_project",
     "description": "Create a project in a team (team admins); you become its owner, and it gets the default environments.",
     "inputSchema": {"type": "object", "properties": {"team": S("team id, slug or name"), "name": S("project name"),
                     "description": S("optional")}, "required": ["team", "name"]}},
    {"name": "opencms_taxonomies",
     "description": "Project taxonomies: named vocabularies of hierarchical terms (categories, tags, topics…) referenced by taxonomy fields. "
                    "action list, get (uid: its terms and usedBy), create (definition = {name, uid?, description?, terms?: [{uid, name, parentUid?}]}), "
                    "update (uid, changes = any of name, description, terms) and delete (uid; refused with 409 taxonomy_in_use while any schema uses it).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "get", "create", "update", "delete"]),
                     "uid": S("taxonomy uid (get, update, delete; or read one when action is omitted)"),
                     "definition": OBJ("create: {name, uid?, description?, terms?}"),
                     "changes": OBJ("update: any of name, description, terms")},
                     "required": ["project"]}},
    {"name": "opencms_global_fields",
     "description": "A project's global fields (reusable groups of fields), one with its schema (uid), or change them: action create "
                    "(definition = {title, uid?, description?, schema}) or update (changes = any of title, description, schema; every "
                    "content type using it gets the change, so breaking changes need acknowledge after the user agrees; removed fields "
                    "those content types' block templates print are listed in details.templateFields: ask the user whether to also "
                    "take them out of those templates, remove_from_templates). Read the "
                    "'content-model' reference before writing a schema.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "create", "update"]), "uid": S("the global field (update; or to read one)"),
                     "definition": OBJ("create: the global field"), "changes": OBJ("update: the changes"),
                     "acknowledge": {"type": "boolean", "description": "update: confirm changes that affect existing entries"},
                     "remove_from_templates": {"type": "boolean", "description": "update: also remove removed fields from the document templates that print them"}},
                     "required": ["project"]}},
    {"name": "opencms_translate_entry",
     "description": "Save an entry's translation into one of the project's languages (see opencms_languages): fields = the translatable "
                    "(localized) fields' values in that language. It's an edit of the entry, like saving it.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"), "locale": S("language code, e.g. fr-fr"),
                     "fields": OBJ("translated values by field uid")}, "required": ["project", "entry_id", "locale", "fields"]}},
    {"name": "opencms_move_entry",
     "description": "Move an entry through review: to = in_review (submit; every required field must be filled in), approved (reviewers), "
                    "draft (return to draft, or reopen an approved entry), or one of the project's own stages by name (see "
                    "opencms_workflow_stages; the entry's actions.transitions say where it can go next). Optional comment, kept in "
                    "the history and audit log.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"),
                     "to": S("the stage: in_review, approved, draft, or a stage's name"), "comment": S("optional")},
                     "required": ["project", "entry_id", "to"]}},
    {"name": "opencms_workflow_stages",
     "description": "The project's workflow: workflow lists every stage in order (Draft, In review, the project's own review stages, "
                    "Approved); stages its own, each with enter (roles that may move entries into it), leave (roles that may move "
                    "them out: on to the next stage, or back to draft) and how many entries are in it. Owners always may. Owners "
                    "change them: action add (name, moved_in_by, moved_out_by: role keys or names; before: another stage of its own), "
                    "change (stage; any of name, moved_in_by, moved_out_by, before, last) or remove (stage; only with no entries in it). "
                    "Move entries with opencms_move_entry or opencms_bulk (move).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "add", "change", "remove"]),
                     "stage": S("change / remove: the stage's name or key"), "name": S("add / change: its name"),
                     "moved_in_by": {"type": "array", "items": {"type": "string"}, "description": "add / change: roles that may move entries into it"},
                     "moved_out_by": {"type": "array", "items": {"type": "string"}, "description": "add / change: roles that may move entries out of it"},
                     "before": S("add / change: put it before this stage of its own"), "last": {"type": "boolean", "description": "change: move it last"}},
                     "required": ["project"]}},
    {"name": "opencms_block_groups",
     "description": "Block groups: sets of block options (Text, Image, Table, Diagram…) saved once and offered by many modular blocks "
                    "fields, each field at a version of the group plus options of its own. A group is for every content type of the "
                    "project, or only one's (contentType: e.g. the same options in each step of that content type). action list, get "
                    "(uid: its options, versions and usedBy, the fields using it and at which version), create (definition: {title, uid?, "
                    "description?, contentType?, blocks}; blocks are block types as a blocks field holds them), update (uid, changes: any "
                    "of title, description, contentType, blocks, moves; saves a new version and changes no content type), delete (uid; "
                    "only while no field uses it), use (uid, content_type, blocks_field: the blocks field's uid path; the field gets the "
                    "group's options first and keeps its own), detach (content_type, blocks_field; its options become its own), updates "
                    "(uid: the fields on an older version and what the latest would change) and apply (uid, fields: \"content_type."
                    "field_path\" each, or content_types, default every field on an older version; gives them the latest version, values "
                    "of moved fields move along; changes that could affect entries fail with 409 breaking_changes until acknowledge is "
                    "true: show them to the user first; remove_from_templates also takes removed fields out of the block templates).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "get", "create", "update", "delete", "use", "detach", "updates", "apply"]),
                     "uid": S("the block group's uid"), "definition": OBJ("create: {title, uid?, description?, contentType?, blocks}"),
                     "changes": OBJ("update: any of title, description, contentType, blocks, moves"),
                     "content_type": S("use, detach: the content type's uid"), "blocks_field": S("use, detach: the blocks field's uid path"),
                     "fields": {"type": "array", "items": {"type": "string"}, "description": "apply: content_type.field_path each, e.g. report.intro"},
                     "content_types": {"type": "array", "items": {"type": "string"}, "description": "apply: every outdated field of these content types"},
                     "acknowledge": {"type": "boolean", "description": "apply: confirm changes that could affect existing entries"},
                     "remove_from_templates": {"type": "boolean", "description": "apply: also take removed fields out of the document templates that print them"}},
                     "required": ["project"]}},
    {"name": "opencms_reusable_blocks",
     "description": "Reusable blocks: block types defined once for the project (an image with a caption, a quote…) that the modular "
                    "blocks fields of many content types offer, each place at a version. action list, get (uid: its fields and usedBy, "
                    "the content types using it and at which version), create (definition: {title, uid?, description?, titleField?, "
                    "fields}; the fields of a block type, no blocks, global fields, translatable or unique fields), update (uid, changes: "
                    "any of title, description, titleField, fields, moves; saves a new version and changes no content type), delete "
                    "(uid; only while no content type uses it), add_to_content_type (uid, content_type, blocks_field: the blocks field's "
                    "uid path; optional as_uid, name), updates (uid: what the latest version would change in each content type using an "
                    "older one) and apply (uid, content_types: default all on an older version; gives them the latest version, values of "
                    "moved fields move along; changes that could affect entries fail with 409 breaking_changes until acknowledge is true: "
                    "show them to the user first, with details.templateFields, the removed fields their block templates print, which "
                    "remove_from_templates also takes out of those templates if the user wants).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "get", "create", "update", "delete", "add_to_content_type", "updates", "apply"]),
                     "uid": S("the reusable block's uid"), "definition": OBJ("create: {title, uid?, description?, titleField?, fields}"),
                     "changes": OBJ("update: any of title, description, titleField, fields, moves"),
                     "content_type": S("add_to_content_type: the content type's uid"), "blocks_field": S("add_to_content_type: the blocks field's uid path"),
                     "as_uid": S("add_to_content_type: the block type's uid (default: the block's)"), "name": S("add_to_content_type: its name (default: the block's title)"),
                     "content_types": {"type": "array", "items": {"type": "string"}, "description": "apply: content type uids (default: all on an older version)"},
                     "acknowledge": {"type": "boolean", "description": "apply: confirm changes that could affect existing entries"},
                     "remove_from_templates": {"type": "boolean", "description": "apply: also remove removed fields from the document templates that print them"}},
                     "required": ["project"]}},
    {"name": "opencms_bulk",
     "description": "Do one thing to many entries at once (at most 100), as the app's selection toolbar does: action publish or "
                    "unpublish (environments, default [production]; at: later, ISO 8601 as for opencms_scheduled), submit (for review), "
                    "approve, return_to_draft, move (to: a stage by name, e.g. one of the project's own), trash, or for entries in the Trash restore and delete_forever (can't be undone: only after "
                    "the user has confirmed). Pick the entries with entry_ids, or with content_type plus optional stage and mine (entries "
                    "you created; in the Trash, ones you deleted). Each entry is checked like doing it alone: the result's summary says "
                    "how many were done and skipped, and results say why each skipped one was.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("what to do", enum=["publish", "unpublish", "submit", "approve", "return_to_draft", "move", "trash", "restore", "delete_forever"]),
                     "to": S("move: the stage (in_review, approved, draft, or a stage's name)"),
                     "entry_ids": {"type": "array", "items": {"type": "string"}, "description": "the entries' ids"},
                     "content_type": S("or: every entry of this content type (uid)"), "stage": S("with content_type: draft, in_review, approved, or a stage's name"),
                     "mine": {"type": "boolean", "description": "with content_type: only yours"},
                     "environments": {"type": "array", "items": {"type": "string"}, "description": "publish / unpublish: environment uids"},
                     "at": S("publish / unpublish later, e.g. 2026-12-24T15:00Z")},
                     "required": ["project", "action"]}},
    {"name": "opencms_duplicate_entry",
     "description": "Duplicate a live entry as a new draft of the same content type (appends ' (copy)' unless title is given, clears "
                    "unique fields, copies translations unless copy_translations is false, and drops broken references).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"),
                     "title": S("optional title override for the duplicate"),
                     "copy_translations": {"type": "boolean", "description": "copy translations (default true)"}},
                     "required": ["project", "entry_id"]}},
    {"name": "opencms_where_used",
     "description": "List live entries in the project that reference this entry (\"Where used\"), with their content type, "
                    "workflow stage, published environments, and field paths.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id")},
                     "required": ["project", "entry_id"]}},
    {"name": "opencms_publish_check",
     "description": "Check an entry's outgoing references (up to 3 hops, cycle-safe) before publishing to an environment, "
                    "reporting unpublished, outdated, missing, or trashed references and whether each can be published.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"),
                     "environment": S("target environment uid (default production)")},
                     "required": ["project", "entry_id"]}},
    {"name": "opencms_publish_entry",
     "description": "Publish an entry's saved version to environments (it must pass full validation), so websites get it from the "
                    "Delivery API, or with unpublish true take it off them. Pass locales to publish or unpublish only specific "
                    "languages. Set with_references true (or pass reference_ids) to also publish unpublished or outdated "
                    "referenced entries atomically in one transaction.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"),
                     "environments": {"type": "array", "items": {"type": "string"}, "description": "environment uids (default [production])"},
                     "locales": {"type": "array", "items": {"type": "string"}, "description": "optional locale codes to publish or unpublish (omit for all languages)"},
                     "unpublish": {"type": "boolean"},
                     "with_references": {"type": "boolean", "description": "also publish unpublished/outdated referenced entries atomically"},
                     "reference_ids": {"type": "array", "items": {"type": "string"}, "description": "specific referenced entry ids to publish alongside"}},
                     "required": ["project", "entry_id"]}},
    {"name": "opencms_scheduled",
     "description": "Scheduled publishing. With no action, lists the project's (or with entry_id, one entry's) scheduled actions: "
                    "upcoming (soonest first) and recent (done, failed with the reason in error, or cancelled). action publish or "
                    "unpublish (entry_id, at, environments) schedules the entry to be published (as saved then) or taken off at that "
                    "time: at is ISO 8601, UTC with Z or an offset (without one it's this computer's local time), in the future and "
                    "within a year; one action per environment. action cancel (scheduled_id) cancels one that hasn't run.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "publish", "unpublish", "cancel"]), "entry_id": S("entry id"),
                     "at": S("when, e.g. 2026-12-24T15:00Z"),
                     "environments": {"type": "array", "items": {"type": "string"}, "description": "environment uids (default [production])"},
                     "scheduled_id": S("cancel: the scheduled action's id")}, "required": ["project"]}},
    {"name": "opencms_releases",
     "description": "Content releases: named sets of entries that go out together to one environment, each entry "
                    "published or unpublished with the rest. With no action, lists the project's releases, newest first "
                    "(or with entry_id, the ones holding that entry); get (release_id) shows one, with its items (each "
                    "entry, its action publish / unpublish, and its state: ok, trashed or missing). action create (name, "
                    "environment, description) makes one; update (release_id, any of name, environment, description); "
                    "add (release_id, entry_ids: at most 100, release_action publish or unpublish: what happens to each "
                    "entry; an entry already in it gets the action instead); remove (release_id, entry_id); run "
                    "(release_id) sends it out now: every entry is checked first (the rights, that it's complete and not "
                    "in the Trash) and if any can't go, nothing goes — the error's details.problems say why, entry by "
                    "entry; schedule (release_id, at: ISO 8601, as for opencms_scheduled) sends it out then instead (if "
                    "it can't go, the release is open again with failure saying why); unschedule (release_id) cancels "
                    "that; delete (release_id) deletes the release, leaving its entries alone.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "get", "create", "update", "add", "remove", "run", "schedule", "unschedule", "delete"]),
                     "release_id": S("get / update / add / remove / run / schedule / unschedule / delete: the release's id"),
                     "name": S("create: its name; update: its new name"),
                     "environment": S("create: the environment uid (default production); update: the new one"),
                     "description": S("create / update: what it's for"),
                     "entry_ids": {"type": "array", "items": {"type": "string"}, "description": "add: the entries' ids"},
                     "release_action": S("add: publish (default) or unpublish", enum=["publish", "unpublish"]),
                     "entry_id": S("list: only the releases holding this entry"),
                     "at": S("schedule: when, e.g. 2026-12-24T15:00Z")}, "required": ["project"]}},
    {"name": "opencms_templates",
     "description": "A project's document templates (optionally of one content type), or save a starter file for a content type "
                    "(starter_path: where to save it, .docx for a Word template or .md for a Markdown one; it has every placeholder).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "content_type": S("content type uid"),
                     "starter_path": S("save the starter Word (.docx) or Markdown (.md) file here (needs content_type)")}, "required": ["project"]}},
    {"name": "opencms_blueprints",
     "description": "Blueprints the project can add (built-in ones and the team library's content types and global fields), or with "
                    "install = an id, uid or title, add one to the project as a copy (with its templates and the global fields it needs).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "install": S("the blueprint to add (id, uid or title)")},
                     "required": ["project"]}},
    {"name": "opencms_entry_history",
     "description": "An entry's history (saved versions, newest first; saves by one person within 10 minutes share one), one version "
                    "with its values (version), what changed since a version (compare; with = another version instead of the entry "
                    "as it is now: {from, to, changes: [{label, kind: changed | added | removed, before, after}]}), or restore one "
                    "(restore = the version number): its values are saved as a new version, so nothing is lost; an approved entry "
                    "goes back to draft. Before restoring, compare and show the user what changes.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"),
                     "version": {"type": "integer", "description": "read this version"},
                     "compare": {"type": "integer", "description": "what changed from this version to now (or to with)"},
                     "with": {"type": "integer", "description": "with compare: compare with this version instead of now"},
                     "restore": {"type": "integer", "description": "restore this version"}}, "required": ["project", "entry_id"]}},
    {"name": "opencms_entry_exports",
     "description": "An entry's recent PDF, Word and Markdown exports, or with export_id and out_dir, save a finished export's file on this computer.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id (to list)"),
                     "export_id": S("the export to save"), "out_dir": S("folder to save it in")}, "required": ["project"]}},
    {"name": "opencms_delete",
     "description": "Delete something in a project (only after the user has confirmed it): an entry (what = entry, id = its id; it goes "
                    "to the Trash for 30 days, where opencms_trash can restore it, leaves every environment and links to it show as missing; "
                    "forever = true deletes it for good, with its history, which can't be undone), a content type (what = content_type, "
                    "id = uid; with its templates, refused while it has entries or others link to it), a global field (what = "
                    "global_field, id = uid; refused while used) or an entry's translation (what = translation, id = entry id, locale).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "what": S("what to delete", enum=["entry", "content_type", "global_field", "translation"]),
                     "id": S("entry id or uid"), "locale": S("translation: the language code"),
                     "forever": {"type": "boolean", "description": "entry: delete it for good instead of moving it to the Trash"}},
                     "required": ["project", "what", "id"]}},
    {"name": "opencms_trash",
     "description": "A project's Trash: entries deleted in the last 30 days, newest first (total, retentionDays, canEmpty, items with "
                    "title, contentType, deletedBy, deletedAt, purgeAt, canRestore, canDeleteForever). action restore (entry_id) brings one "
                    "back as a draft with its history; delete_forever (entry_id) deletes one for good; empty deletes everything in it for "
                    "good. delete_forever and empty can't be undone: only after the user has confirmed.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "restore", "delete_forever", "empty"]), "entry_id": S("restore / delete_forever: the entry")},
                     "required": ["project"]}},
    {"name": "opencms_assets",
     "description": "A project's files (images, video, audio, and documents; search, kind, tag, folder), or one of them (asset: id, title or file name) with the "
                    "entries using it, or change one: action update (title, alt, tags, copyright, credit, focal_point {x, y} or null), replace "
                    "(path: a new file of the same kind), download (out_dir; images optionally resized with width / height / fit / fp or converted with format), "
                    "delete (moves to Asset Trash, or permanently deletes from Trash with forever=true), trash (list Asset Trash), restore (restore trashed asset by id), "
                    "empty_trash (permanently delete all trashed files), or move (assets: list of files; folder: id or name, or omit for no folder). "
                    "To add a file, use opencms_upload_file; folders themselves are opencms_asset_folders.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default: list, or get when asset is given", enum=["list", "get", "update", "replace", "download", "delete", "move", "trash", "restore", "empty_trash"]),
                     "asset": S("id, title or file name"), "assets": {"type": "array", "items": {"type": "string"}, "description": "move: files (ids, titles or file names)"},
                     "folder": S("list: only this folder (id or name, or none); move: into this folder"),
                     "search": S("list: words in titles or file names"),
                     "tag": S("list: filter by tag"),
                     "kind": S("list", enum=["image", "video", "audio", "document"]),
                     "title": S("update"), "alt": S("update"),
                     "tags": {"type": "array", "items": {"type": "string"}, "description": "update: tags"},
                     "copyright": S("update: copyright text"), "credit": S("update: credit/attribution"),
                     "focal_point": {"type": ["object", "null"], "properties": {"x": {"type": "number"}, "y": {"type": "number"}}, "description": "update: focal point {x, y} (0..1) or null to clear"},
                     "forever": {"type": "boolean", "description": "delete: permanently delete from Asset Trash"},
                     "path": S("replace: the new file"), "out_dir": S("download: where to save it"),
                     "width": {"type": "integer"}, "height": {"type": "integer"},
                     "fit": S("download: resize fit", enum=["cover", "contain", "inside"]),
                     "fp": S("download: focal point override x,y"),
                     "format": S("download: convert an image", enum=["jpeg", "png", "webp", "avif"])},
                     "required": ["project"]}},
    {"name": "opencms_asset_folders",
     "description": "The project's asset folders (nested up to 5 levels), by name, each with parentId and how many files it holds (assets), plus unfiled (files "
                    "in no folder). action create (name, optional parent), rename (folder: id or name; name and/or parent: id, name or \"\" for top-level) or delete (folder; only an empty one with no files or subfolders).",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "create", "rename", "delete"]),
                     "folder": S("rename / delete: id or name"), "name": S("create / rename: the folder's name"),
                     "parent": S("create / rename: parent folder id or name (empty string for top-level)")},
                     "required": ["project"]}},
    {"name": "opencms_template",
     "description": "One document template (id or name): a block template's layout, theme and page (see the 'templates' reference), "
                    "or a Word or Markdown template's file and placeholders, with warnings. Or change it: action update (changes = any "
                    "of name, layout, theme, page; a Word or Markdown template only takes a name), delete (only once the user has "
                    "confirmed; earlier exports keep their files), download_file (out_dir: save a Word template's .docx or a Markdown "
                    "template's .md) or replace_file (path: a new file of the same kind). List templates with opencms_templates.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "template": S("id or name"),
                     "action": S("default get", enum=["get", "update", "delete", "download_file", "replace_file", "download_word", "replace_word"]),
                     "changes": OBJ("update: the changes"), "out_dir": S("download_file: where to save it"), "path": S("replace_file: the new file")},
                     "required": ["project", "template"]}},
    {"name": "opencms_environments",
     "description": "Where a project's entries can be published (uid, name, optional baseUrl, how many entries are published there), or change "
                    "them: action create (uid like preview, name, optional base_url), update (name and/or base_url; empty string clears base_url), rename, or delete. Deleting unpublishes everything in it and revokes "
                    "its delivery tokens, so it takes two calls: without confirm it only says what would go; show that to the user and "
                    "call again with confirm = its uid once they agree.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "create", "update", "rename", "delete"]), "uid": S("the environment"),
                     "name": S("create, update, rename"), "base_url": S("create, update: optional Site URL (empty string clears it)"),
                     "confirm": S("delete: its uid, as the user confirmed it")},
                     "required": ["project"]}},
    {"name": "opencms_delivery_tokens",
     "description": "A project's Delivery (gdt_) and Preview (gpt_) API tokens (only their first characters), or create one (name, environment, optional "
                    "preview=true for /v1/preview drafts, optional expires_at date) or revoke one (token: id or name; websites using it stop at once). A new token is shown only "
                    "once: create one only when the user asks, give it to them, and don't repeat it later.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "create", "revoke"]), "name": S("create"),
                     "environment": S("create (default production)"), "preview": {"type": "boolean", "description": "create: true for a gpt_ preview token (/v1/preview drafts)"},
                     "expires_at": S("create: e.g. 2027-12-31"),
                     "token": S("revoke: id or name")}, "required": ["project"]}},
    {"name": "opencms_delivery_entries",
     "description": "Query published entries from /v1/delivery (or live drafts from /v1/preview) using a delivery token, with optional full-text search (q) and field projection (only or except).",
     "inputSchema": {"type": "object", "properties": {
                     "delivery_token": S("Delivery (gdt_…) or preview (gpt_…) token"),
                     "content_type": S("Content type uid"),
                     "q": S("Full-text search query"),
                     "only": S("Comma-separated field uids to include"),
                     "except": S("Comma-separated field uids to omit"),
                     "locale": S("Locale code, e.g. fr-fr"),
                     "limit": {"type": "integer", "description": "Max entries (1-100, default 25)"},
                     "preview": {"type": "boolean", "description": "true to query /v1/preview drafts"}},
                     "required": ["delivery_token", "content_type"]}},
    {"name": "opencms_delivery_sync",
     "description": "Initial paginated sync (initial=true) or incremental delta sync (sync_token) against GET /v1/delivery/sync, returning upserted entries and deleted_entry tombstones.",
     "inputSchema": {"type": "object", "properties": {
                     "delivery_token": S("Delivery token (gdt_…)"),
                     "initial": {"type": "boolean", "description": "true for initial sync"},
                     "sync_token": S("Opaque syncToken from a previous sync"),
                     "next_page_token": S("Opaque nextPageToken when hasMore is true"),
                     "content_type": S("Optional content type uid filter for initial sync"),
                     "limit": {"type": "integer", "description": "Max items per page (1-100, default 100)"}},
                     "required": ["delivery_token"]}},
    {"name": "opencms_delivery_graphql",
     "description": "Run a read-only GraphQL query against POST /v1/delivery/graphql (or /v1/preview/graphql).",
     "inputSchema": {"type": "object", "properties": {
                     "delivery_token": S("Delivery (gdt_…) or preview (gpt_…) token"),
                     "query": S("GraphQL query string"),
                     "variables": {"type": "object", "description": "Optional GraphQL variables"},
                     "preview": {"type": "boolean", "description": "true to query /v1/preview/graphql"}},
                     "required": ["delivery_token", "query"]}},
    {"name": "opencms_webhooks",
     "description": "A project's webhooks, or change them: action create (name, url, events such as entry.published, asset.uploaded, "
                    "release.released, optional environments, content_types, headers), update (webhook, changes = any of name, url, "
                    "events, environments, contentTypes, headers, enabled), rotate_secret, delete, test (sends a test event), "
                    "deliveries (how recent ones went) or retry_delivery (webhook, delivery_id: re-queues a past delivery). "
                    "A new webhook's (or rotated) secret is shown only once: create or rotate only when the user asks, and give it to them.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "create", "update", "rotate_secret", "delete", "test", "deliveries", "retry_delivery"]),
                     "webhook": S("id or name"), "name": S("create"), "url": S("create"),
                     "events": {"type": "array", "items": {"type": "string"}, "description": "create"},
                     "environments": {"type": "array", "items": {"type": "string"}, "description": "create: only these (default all)"},
                     "content_types": {"type": "array", "items": {"type": "string"}, "description": "create: only these content types for entry.* events (default all)"},
                     "headers": OBJ("create: custom HTTP headers sent on every delivery"),
                     "delivery_id": S("retry_delivery: the delivery's id"),
                     "changes": OBJ("update")}, "required": ["project"]}},
    {"name": "opencms_notification_channels",
     "description": "A project's outbound Slack or Microsoft Teams notification channels: action list, create (name, type = slack | teams, "
                    "webhook_url, events such as review_requested, entry.published), update (channel, changes), test (sends a test message) or delete.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT,
                     "action": S("default list", enum=["list", "create", "update", "test", "delete"]),
                     "channel": S("id or name"), "name": S("create"),
                     "type": S("create: slack or teams", enum=["slack", "teams"]),
                     "webhook_url": S("create: incoming webhook URL"),
                     "events": {"type": "array", "items": {"type": "string"}, "description": "create: event names"},
                     "changes": OBJ("update")}, "required": ["project"]}},
    {"name": "opencms_types",
     "description": "Save the TypeScript types of what the Delivery API returns for a project's content, as a .ts file for a website's code.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "out_dir": S("where to save it")}, "required": ["project"]}},
    {"name": "opencms_settings",
     "description": "Rename a project or team, or change its description (project: settings.manage; team: team admins), create a "
                    "team (org admins; owner: its first owner's email, default you), or read a project's audit log (audit.read; "
                    "before: the last entry's createdAt, for older ones).",
     "inputSchema": {"type": "object", "properties": {
                     "action": S("what to do", enum=["update_project", "update_team", "create_team", "audit_log"]),
                     "project": PROJECT, "team": S("team id, slug or name (update_team)"), "name": S("new name, or the new team's"),
                     "description": S("optional"), "owner": S("create_team"), "limit": {"type": "integer"}, "before": S("audit_log")},
                     "required": ["action"]}},
    {"name": "opencms_library",
     "description": "A team's library of content types and global fields for its projects, or change it (team admins): action save "
                    "(project, kind content_type or global_field, uid: copies it there, replacing an earlier copy) or remove (team, "
                    "item: id, uid or title; projects keep their copies). Projects add items with opencms_blueprints.",
     "inputSchema": {"type": "object", "properties": {"action": S("default list", enum=["list", "save", "remove"]),
                     "team": S("team id, slug or name (list, remove)"), "project": PROJECT,
                     "kind": S("save", enum=["content_type", "global_field"]), "uid": S("save"), "item": S("remove")}}},
    {"name": "opencms_users",
     "description": "The organization's accounts (org admins): list, create (name, email, a temporary password that meets the rules, "
                    "org_role member or org_admin) or update (person: email, name or id; name, org_role, active false to deactivate or "
                    "true to reactivate; not your own role or account). Deactivated people can't sign in and their tokens stop at once. "
                    "unlock (person) lets someone sign in again at once when too many wrong passwords paused it (list shows "
                    "signInLockedUntil). sign_out (person) signs them out of every browser (audited); their tokens keep working. "
                    "reset_password (person, password: a temporary one that meets the rules, not your own) makes them choose a new "
                    "one at their next sign-in, refusing everything else until then; it signs them out everywhere, lifts a sign-in "
                    "pause and is audited. Accounts made with create start with a temporary password too.",
     "inputSchema": {"type": "object", "properties": {"action": S("default list", enum=["list", "create", "update", "unlock", "sign_out", "reset_password", "reset_mfa"]),
                     "person": S("update, unlock, sign_out, reset_password, reset_mfa"), "name": S("create, update"), "email": S("create"),
                     "password": S("create, reset_password"),
                     "org_role": S("create, update", enum=["member", "org_admin"]), "active": {"type": "boolean"}}}},
    {"name": "opencms_sso",
     "description": "Manage enterprise SSO / OIDC identity providers (org admins: Entra ID, Okta, Google, generic OIDC). "
                    "action list (default), create (data), update (id, data), or delete (id). Client secrets are encrypted at rest and never returned.",
     "inputSchema": {"type": "object", "properties": {
         "action": S("default list", enum=["list", "create", "update", "delete"]),
         "id": S("update, delete: provider id"),
         "data": {"type": "object", "description": "create/update: provider configuration fields"},
     }}},
    {"name": "opencms_mfa",
     "description": "Check your account's two-factor authentication status ({enabled, enabledAt, recoveryCodesRemaining}).",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "opencms_overview",
     "description": "Live project overview dashboard: entry counts by workflow stage, entries waiting for your review "
                    "(respecting your role and content-type scope), stale published entries with unpublished changes, "
                    "upcoming scheduled actions, open releases, and recent activity.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT}, "required": ["project"]}},
    {"name": "opencms_audit",
     "description": "Read or export a project's audit log (audit.read) with server-side filters (action exact or prefix, "
                    "actor_id, target_type, from_date, to_date, query) and cursor pagination (before). Pass export_format "
                    "(csv or json) to write a file to disk instead.",
     "inputSchema": {"type": "object", "properties": {
         "project": PROJECT,
         "action": S("exact action or prefix (e.g. entry or entry.published)"),
         "actor_id": S("actor user id"),
         "target_type": S("target type (entry, content_type, ...)"),
         "from_date": S("start ISO timestamp"),
         "to_date": S("end ISO timestamp"),
         "query": S("search text"),
         "limit": {"type": "integer"},
         "before": S("cursor ISO timestamp"),
         "export_format": S("optional export format", enum=["csv", "json"]),
         "out_path": S("file or folder path when exporting"),
     }, "required": ["project"]}},
    {"name": "opencms_org_audit",
     "description": "Organization-wide audit log (org admins): surfaces org, team, and project events with filtering, "
                    "cursor pagination, and CSV/JSON export.",
     "inputSchema": {"type": "object", "properties": {
         "scope": S("default all", enum=["all", "org", "team", "project"]),
         "project_id": S("optional project id filter"),
         "team_id": S("optional team id filter"),
         "action": S("exact action or prefix"),
         "actor_id": S("actor user id"),
         "target_type": S("target type"),
         "from_date": S("start ISO timestamp"),
         "to_date": S("end ISO timestamp"),
         "query": S("search text"),
         "limit": {"type": "integer"},
         "before": S("cursor ISO timestamp"),
         "export_format": S("optional export format", enum=["csv", "json"]),
         "out_path": S("file or folder path when exporting"),
     }}},
    {"name": "opencms_retention",
     "description": "How long the daily clean-up keeps each kind of record (org admins). Kinds: jobs (finished), webhookDeliveries, "
                    "scheduledActions (finished), exports (their files; an export past its period shows as expired and the entry "
                    "can be exported again), auditLog, entryHistory (each entry always keeps its latest 20 versions), "
                    "notifications. Periods are "
                    "whole days from 1 to 3650, or null to keep forever. action get (default) returns {settings, defaults, "
                    "historyKeptVersions, lastRun}; set (settings: some kinds and their periods; others keep theirs) changes them, "
                    "audited.",
     "inputSchema": {"type": "object", "properties": {"action": S("default get", enum=["get", "set"]),
                     "settings": {"type": "object", "description": "set: kinds → days, or null for forever"}}}},
    {"name": "opencms_notifications",
     "description": "The user's in-app notifications (the bell): the newest 50, newest first, each with type (review_requested, "
                    "approved, returned_to_draft, schedule_failed, added_to_project, added_to_team, mentioned), text, count (entries; more "
                    "than 1 for a bulk action), read, projectId, entryId (one entry) and entryIds. action list (default; unread: "
                    "only unread ones) or read (ids, or all: true) marks them as read and returns {marked}.",
     "inputSchema": {"type": "object", "properties": {"action": S("default list", enum=["list", "read"]),
                     "unread": {"type": "boolean", "description": "list: only unread ones"},
                     "ids": {"type": "array", "items": {"type": "string"}, "description": "read: notification ids"},
                     "all": {"type": "boolean", "description": "read: every one"}}}},
    {"name": "opencms_comments",
     "description": "Comments on an entry: threads on the entry or one of its top-level fields, with replies. action list (default; "
                    "open: only unresolved threads) returns {threads: [{id, field, fieldName, resolved, comments: [{id, body, author, "
                    "mentions, deleted, mine}]}], open, total}; add (text, field?) starts a thread; reply (comment, text) answers in "
                    "that comment's thread; edit / delete (comment) change only the user's own; resolve / reopen (comment) a thread; "
                    "people lists who can be mentioned. \"@Name\" or \"@email\" of a project member in the text mentions them and "
                    "notifies them. add, reply, edit, resolve and reopen return the thread.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id"),
                     "action": S("default list", enum=["list", "add", "reply", "edit", "delete", "resolve", "reopen", "people"]),
                     "text": S("add, reply, edit: the comment"), "field": S("add: the top-level field uid it's about"),
                     "comment": S("reply, edit, delete, resolve, reopen: a comment id"),
                     "open": {"type": "boolean", "description": "list: only unresolved threads"}},
                     "required": ["project", "entry_id"]}},
    {"name": "opencms_presence",
     "description": "Who has an entry open in the app right now: {people: [{id, name, state (viewing, or editing: changed it in "
                    "the last minute), since, seenAt, you}], editing (people other than the user editing)}. Check it before "
                    "changing an entry: saving while someone is editing makes their next save a conflict, so tell the user first.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "entry_id": S("entry id")}, "required": ["project", "entry_id"]}},
    {"name": "opencms_sessions",
     "description": "Where the user is signed in (browsers), newest first: device (e.g. \"Chrome on Windows\"), ip, current, createdAt, "
                    "lastSeenAt. action end (session: its id, or its device when only one has it) signs out of that browser; end_others "
                    "signs out of every browser (a token isn't a session, so none is current). Tokens keep working.",
     "inputSchema": {"type": "object", "properties": {"action": S("default list", enum=["list", "end", "end_others"]),
                     "session": S("end: id or device")}}},
    {"name": "opencms_delete_project",
     "description": "Delete a project and everything in it: its entries, content types, templates, assets and files, environments, delivery "
                    "tokens and webhooks (project owners; can't be undone). Two steps: call without confirm to get what would be deleted, show "
                    "it to the user and ask them to confirm by typing the project's slug; only then call again with confirm = that slug.",
     "inputSchema": {"type": "object", "properties": {"project": PROJECT, "confirm": S("the project's slug, as the user confirmed it")},
                     "required": ["project"]}},
    {"name": "opencms_delete_team",
     "description": "Delete a team and everything in it: all its projects with their entries, content types, templates, assets and files, its "
                    "library and sections (team owners; can't be undone). Two steps: call without confirm to get what would be deleted, show it "
                    "to the user and ask them to confirm by typing the team's slug; only then call again with confirm = that slug.",
     "inputSchema": {"type": "object", "properties": {"team": S("team id, slug or name"), "confirm": S("the team's slug, as the user confirmed it")},
                     "required": ["team"]}},
    {"name": "opencms_api",
     "description": "Any other OpenCMS API call (path under /api, e.g. GET /projects/<id>/members). See the 'api' reference.",
     "inputSchema": {"type": "object", "properties": {"method": S("HTTP method", enum=["GET", "POST", "PUT", "PATCH", "DELETE"]), "path": S("path under /api"),
                     "body": OBJ("JSON body")}, "required": ["method", "path"]}},
]


def call_tool(name: str, a: dict):
    if name == "opencms_reference":
        return REFERENCES[a["topic"]].read_text(encoding="utf-8")
    if name == "opencms_extract_document":
        import extract_document as ex
        tables = local_path(a["tables_dir"]) if a.get("tables_dir") else Path(tempfile.mkdtemp(prefix="opencms-tables-"))
        result = ex.extract(local_path(a["path"]), tables=tables)
        return "\n".join([result["title"], *ex.outline(result["sections"])]) if a.get("outline_only") else result
    if name == "opencms_docx_to_word_template":
        import docx_to_word_template as dt
        return dt.convert(local_path(a["source"]), local_path(a["target"]), a["replacements"])

    g = OpenCMS()
    pid = lambda: g.find_project(a["project"])["id"]  # noqa: E731
    if name == "opencms_whoami":
        return g.me()
    if name == "opencms_list_projects":
        return g.projects()
    if name == "opencms_content_types":
        return g.content_type(pid(), a["uid"]) if a.get("uid") else g.content_types(pid())
    if name == "opencms_create_content_type":
        return g.create_content_type(pid(), a["definition"])
    if name == "opencms_update_content_type":
        return g.update_content_type(pid(), a["uid"], a["changes"], bool(a.get("acknowledge_breaking_changes")), bool(a.get("remove_from_templates")))
    if name == "opencms_content_type_from_entry":
        return g.content_type_from_entry(pid(), a["entry_id"], a["title"], a.get("uid"), a.get("copy_entry", True) is not False)
    if name == "opencms_export_library":
        out = local_path(a["out_dir"]) if a.get("out_dir") else EXPORT_DIR
        out.mkdir(parents=True, exist_ok=True)
        result = g.export_library(g.find_team(a["team"])["id"], out, a.get("ids"), a.get("sections"))
        return {**result, "path": shown_path(Path(result["path"]))}
    if name == "opencms_import_library":
        return g.import_library(g.find_team(a["team"])["id"], local_path(a["path"]), bool(a.get("preview")), a.get("only"),
                                bool(a.get("acknowledge_breaking_changes")))
    if name == "opencms_team_members":
        action = a.get("action") or "list"
        if action == "people":
            return g.people()
        tid = g.find_team(a["team"])["id"]
        if action == "add": g.add_team_member(tid, a["person"], a.get("role") or "member")
        elif action == "set_role": g.set_team_role(tid, a["person"], a["role"])
        elif action == "remove": g.remove_team_member(tid, a["person"])
        return g.team_members(tid)
    if name == "opencms_project_members":
        action, p = a.get("action") or "list", pid()
        if action == "my_access": return g.my_access(p)
        if action == "add": return g.add_project_member(p, a["person"], a.get("role") or "contributor")
        if action == "set_role": return g.set_project_role(p, a["person"], a["role"])
        if action == "remove": return g.remove_project_member(p, a["person"])
        return g.project_members(p)
    if name == "opencms_roles":
        action, p = a.get("action") or "list", pid()
        if action == "set": return g.set_role_permissions(p, a["role"], a.get("grant"), a.get("revoke"), reset=bool(a.get("reset")))
        if action == "limit": return g.limit_role(p, a["role"], a.get("content_types"))
        if action == "create": return g.create_role(p, a["name"], a.get("from") or "contributor")
        if action == "rename": return g.rename_role(p, a["role"], a["name"])
        if action == "delete": return g.delete_role(p, a["role"])
        return g.roles(p)
    if name == "opencms_languages":
        action, p = a.get("action") or "list", pid()
        if action == "add": return g.add_language(p, a["code"], a["name"], a.get("fallback"))
        if action == "update": return g.update_language(p, a["code"], a.get("name"), a["fallback"] if "fallback" in a else ...)
        if action == "remove": return g.remove_language(p, a["code"], a.get("confirm"))
        return g.languages(p)
    if name == "opencms_create_project":
        return g.create_project(a["team"], a["name"], a.get("description") or "")
    if name == "opencms_taxonomies":
        action, p = a.get("action") or ("get" if a.get("uid") else "list"), pid()
        if action == "create": return g.create_taxonomy(p, a["definition"])
        if action == "update": return g.update_taxonomy(p, a["uid"], a["changes"])
        if action == "delete": return g.delete_taxonomy(p, a["uid"])
        if action == "get": return g.taxonomy(p, a["uid"])
        return g.taxonomies(p)
    if name == "opencms_global_fields":
        action, p = a.get("action") or "list", pid()
        if action == "create": return g.create_global_field(p, a["definition"])
        if action == "update": return g.update_global_field(p, a["uid"], a["changes"], bool(a.get("acknowledge")), bool(a.get("remove_from_templates")))
        return g.global_field(p, a["uid"]) if a.get("uid") else g.global_fields(p)
    if name == "opencms_translate_entry":
        return g.translate_entry(pid(), a["entry_id"], a["locale"], a["fields"])
    if name == "opencms_move_entry":
        return g.move_entry(pid(), a["entry_id"], a["to"], a.get("comment"))
    if name == "opencms_workflow_stages":
        p, action = pid(), a.get("action") or "list"
        if action == "list": return g.workflow_stages(p)
        if action == "add": return g.add_stage(p, a.get("name") or "", a.get("moved_in_by"), a.get("moved_out_by"), a.get("before"))
        if not a.get("stage"):
            raise OpenCMSError(400, f"Say which stage to {action}: stage = its name or key")
        if action == "change":
            return g.change_stage(p, a["stage"], a.get("name"), a.get("moved_in_by"), a.get("moved_out_by"), a.get("before"), bool(a.get("last")))
        if action == "remove": return g.remove_stage(p, a["stage"])
        raise OpenCMSError(400, f"Unknown action {action}")
    if name == "opencms_block_groups":
        action, p = a.get("action") or "list", pid()
        if action == "list": return g.block_groups(p)
        if action == "create": return g.create_block_group(p, a.get("definition") or {})
        if action == "detach": return g.detach_block_group(p, a.get("content_type") or "", a.get("blocks_field") or "")
        if not a.get("uid"):
            raise OpenCMSError(400, f"Say which block group to {action}: uid")
        if action == "get": return g.block_group(p, a["uid"])
        if action == "update": return g.update_block_group(p, a["uid"], a.get("changes") or {})
        if action == "delete": return g.delete_block_group(p, a["uid"])
        if action == "use": return g.use_block_group(p, a.get("content_type") or "", a.get("blocks_field") or "", a["uid"])
        if action == "updates": return g.block_group_updates(p, a["uid"])
        if action == "apply":
            return g.apply_block_group(p, a["uid"], a.get("content_types"), a.get("fields"), bool(a.get("acknowledge")), bool(a.get("remove_from_templates")))
        raise OpenCMSError(400, f"Unknown action {action}")
    if name == "opencms_reusable_blocks":
        p, action = pid(), a.get("action") or "list"
        if action == "list": return g.reusable_blocks(p)
        if action == "create": return g.create_reusable_block(p, a.get("definition") or {})
        if not a.get("uid"):
            raise OpenCMSError(400, f"Say which reusable block to {action}: uid")
        if action == "get": return g.reusable_block(p, a["uid"])
        if action == "update": return g.update_reusable_block(p, a["uid"], a.get("changes") or {})
        if action == "delete": return g.delete_reusable_block(p, a["uid"])
        if action == "add_to_content_type":
            return g.add_reusable_block(p, a.get("content_type") or "", a.get("blocks_field") or "", a["uid"], a.get("as_uid"), a.get("name"))
        if action == "updates": return g.reusable_block_updates(p, a["uid"])
        if action == "apply": return g.apply_reusable_block(p, a["uid"], a.get("content_types"), bool(a.get("acknowledge")), bool(a.get("remove_from_templates")))
        raise OpenCMSError(400, f"Unknown action {action}")
    if name == "opencms_bulk":
        if not a.get("entry_ids") and not a.get("content_type"):
            raise OpenCMSError(400, "Give entry_ids, or content_type to pick the entries")
        return g.bulk(pid(), a["action"], a.get("entry_ids"), a.get("content_type"), a.get("stage"), bool(a.get("mine")),
                      a.get("environments"), a.get("at"), a.get("to"))
    if name == "opencms_duplicate_entry":
        return g.duplicate_entry(pid(), a["entry_id"], a.get("title"), copy_translations=a.get("copy_translations", True))
    if name == "opencms_where_used":
        return g.where_used(pid(), a["entry_id"])
    if name == "opencms_publish_check":
        return g.publish_check(pid(), a["entry_id"], a.get("environment") or "production")
    if name == "opencms_publish_entry":
        envs = a.get("environments") or ["production"]
        locales = a.get("locales") or None
        if a.get("unpublish"):
            return g.unpublish(pid(), a["entry_id"], envs, locales=locales)
        return g.publish(pid(), a["entry_id"], envs, include_references=bool(a.get("with_references")),
                         reference_ids=a.get("reference_ids"), locales=locales)
    if name == "opencms_scheduled":
        p, action = pid(), a.get("action") or "list"
        if action == "list": return g.scheduled(p, a.get("entry_id"))
        if action == "cancel":
            if not a.get("scheduled_id"):
                raise OpenCMSError(400, "Give the scheduled_id to cancel")
            return g.cancel_scheduled(p, a["scheduled_id"])
        if action not in ("publish", "unpublish"):
            raise OpenCMSError(400, f"Unknown action {action}")
        if not a.get("entry_id") or not a.get("at"):
            raise OpenCMSError(400, f"Give the entry_id and at to schedule a {action}")
        return g.schedule(p, a["entry_id"], action, a.get("environments") or ["production"], a["at"])
    if name == "opencms_releases":
        p, action = pid(), a.get("action") or ("get" if a.get("release_id") and not a.get("entry_ids") and not a.get("entry_id") else "list")
        if action == "list": return g.releases(p, a.get("entry_id"))
        if action == "create": return g.create_release(p, a["name"], a.get("environment") or "production", a.get("description"))
        if not a.get("release_id"):
            raise OpenCMSError(400, "Give the release_id")
        if action == "get": return g.release(p, a["release_id"])
        if action == "update":
            return g.update_release(p, a["release_id"], a.get("name"), a.get("environment"), a.get("description"))
        if action == "add":
            if not a.get("entry_ids"):
                raise OpenCMSError(400, "Give the entry_ids to add")
            return g.add_to_release(p, a["release_id"], a["entry_ids"], a.get("release_action") or "publish")
        if action == "remove":
            if not a.get("entry_id"):
                raise OpenCMSError(400, "Give the entry_id to remove")
            return g.remove_from_release(p, a["release_id"], a["entry_id"])
        if action == "run": return g.run_release(p, a["release_id"])
        if action == "schedule":
            if not a.get("at"):
                raise OpenCMSError(400, "Give the at to schedule the release for")
            return g.schedule_release(p, a["release_id"], a["at"])
        if action == "unschedule": return g.unschedule_release(p, a["release_id"])
        if action == "delete": return g.delete_release(p, a["release_id"])
        raise OpenCMSError(400, f"Unknown action {action}")
    if name == "opencms_templates":
        if a.get("starter_path"):
            if not a.get("content_type"):
                raise OpenCMSError(400, "starter_path needs content_type")
            starter = g.starter_markdown_file if a["starter_path"].lower().endswith(".md") else g.starter_word_file
            return {"path": shown_path(Path(starter(pid(), a["content_type"], local_path(a["starter_path"]))))}
        return g.templates(pid(), a.get("content_type"))
    if name == "opencms_blueprints":
        return g.install_blueprint(pid(), a["install"]) if a.get("install") else g.blueprints(pid())
    if name == "opencms_entry_history":
        p = pid()
        if a.get("restore") is not None: return g.restore_entry(p, a["entry_id"], int(a["restore"]))
        if a.get("compare") is not None:
            return g.compare_versions(p, a["entry_id"], int(a["compare"]), int(a["with"]) if a.get("with") is not None else None)
        if a.get("version") is not None: return g.entry_version(p, a["entry_id"], int(a["version"]))
        return g.entry_history(p, a["entry_id"])
    if name == "opencms_entry_exports":
        p = pid()
        if a.get("export_id"):
            saved = g.download_export(p, a["export_id"], local_path(a["out_dir"]) if a.get("out_dir") else None)
            return {**saved, "path": shown_path(Path(saved["path"]))}
        if not a.get("entry_id"):
            raise OpenCMSError(400, "Give entry_id to list its exports, or export_id to save one")
        return g.entry_exports(p, a["entry_id"])
    if name == "opencms_delete":
        p, what = pid(), a["what"]
        if what == "entry": return g.delete_entry(p, a["id"], bool(a.get("forever")))
        if what == "content_type": return g.delete_content_type(p, a["id"])
        if what == "global_field": return g.delete_global_field(p, a["id"])
        if what == "translation":
            if not a.get("locale"):
                raise OpenCMSError(400, "Give the translation's locale")
            return g.remove_translation(p, a["id"], a["locale"])
        raise OpenCMSError(400, f"Can't delete a {what}")
    if name == "opencms_trash":
        p, action = pid(), a.get("action") or "list"
        if action == "list": return g.trash(p)
        if action == "empty": return g.empty_trash(p)
        if not a.get("entry_id"):
            raise OpenCMSError(400, f"Give the entry_id to {action.replace('_', ' ')}")
        if action == "restore": return g.restore_from_trash(p, a["entry_id"])
        if action == "delete_forever": return g.delete_entry(p, a["entry_id"], forever=True)
        raise OpenCMSError(400, f"Unknown action {action}")
    if name == "opencms_assets":
        p, ref = pid(), a.get("asset")
        action = a.get("action") or ("get" if ref else "list")
        if action == "list": return g.assets(p, a.get("search"), a.get("kind"), folder=a.get("folder"), tag=a.get("tag"))
        if action == "trash": return g.asset_trash(p)
        if action == "empty_trash": return g.empty_asset_trash(p)
        if action == "move":
            refs = a.get("assets") or ([ref] if ref else [])
            if not refs:
                raise OpenCMSError(400, "Say which files: assets = their ids, titles or file names")
            return g.move_assets(p, refs, a.get("folder"))
        if not ref:
            raise OpenCMSError(400, "Say which file: asset = its id, title or file name")
        if action == "get": return g.asset(p, ref)
        if action == "restore": return g.restore_asset(p, ref)
        if action == "update":
            fp_val = a["focal_point"] if "focal_point" in a else ...
            return g.update_asset(p, ref, a.get("title"), a.get("alt"), a.get("tags"), a.get("copyright"), a.get("credit"), fp_val)
        if action == "replace": return g.replace_asset(p, ref, local_path(a["path"]))
        if action == "delete": return g.delete_asset(p, ref, bool(a.get("forever")))
        if action == "download":
            saved = g.download_asset(p, ref, local_path(a["out_dir"]) if a.get("out_dir") else None, a.get("width"), a.get("height"), a.get("format"), a.get("fit"), a.get("fp"))
            return {**saved, "path": shown_path(Path(saved["path"]))}
        raise OpenCMSError(400, f"Unknown action {action}")
    if name == "opencms_asset_folders":
        p, action = pid(), a.get("action") or "list"
        if action == "list": return g.folders(p)
        if action == "create": return g.create_folder(p, a.get("name") or "", a.get("parent"))
        if not a.get("folder"):
            raise OpenCMSError(400, f"Say which folder to {action}: folder = its id or name")
        if action == "rename":
            parent_val = a["parent"] if "parent" in a else ...
            return g.rename_folder(p, a["folder"], a.get("name"), parent_val)
        if action == "delete": return g.delete_folder(p, a["folder"])
        raise OpenCMSError(400, f"Unknown action {action}")
    if name == "opencms_template":
        p, ref, action = pid(), a["template"], a.get("action") or "get"
        if action == "update": return g.update_template(p, ref, a.get("changes") or {})
        if action == "delete": return g.delete_template(p, ref)
        if action in ("replace_file", "replace_word"): return g.replace_template_file(p, ref, local_path(a["path"]))
        if action in ("download_file", "download_word"):
            saved = g.download_template_file(p, ref, local_path(a["out_dir"]) if a.get("out_dir") else None)
            return {**saved, "path": shown_path(Path(saved["path"]))}
        return g.template(p, ref)
    if name == "opencms_environments":
        action, p = a.get("action") or "list", pid()
        if action == "create": return g.create_environment(p, a["uid"], a["name"], a.get("base_url"))
        if action == "update":
            bu = a.get("base_url")
            return g.update_environment(p, a["uid"], name=a.get("name"), base_url=bu if bu else None, clear_base_url=("base_url" in a and not bu))
        if action == "rename": return g.rename_environment(p, a["uid"], a["name"])
        if action == "delete": return g.delete_environment(p, a["uid"], a.get("confirm"))
        return g.environments(p)
    if name == "opencms_delivery_tokens":
        action, p = a.get("action") or "list", pid()
        if action == "create": return g.create_delivery_token(p, a["name"], a.get("environment") or "production", a.get("expires_at"), bool(a.get("preview")))
        if action == "revoke": return g.revoke_delivery_token(p, a["token"])
        return g.delivery_tokens(p)
    if name == "opencms_delivery_entries":
        return g.delivery_entries(a["delivery_token"], a["content_type"], a.get("q"), a.get("only"), a.get("except"), a.get("locale"), int(a.get("limit") or 25), bool(a.get("preview")))
    if name == "opencms_delivery_sync":
        return g.delivery_sync(a["delivery_token"], bool(a.get("initial")), a.get("sync_token"), a.get("next_page_token"), a.get("content_type"), int(a.get("limit") or 100))
    if name == "opencms_delivery_graphql":
        return g.delivery_graphql(a["delivery_token"], a["query"], a.get("variables"), bool(a.get("preview")))
    if name == "opencms_webhooks":
        action, p = a.get("action") or "list", pid()
        if action == "create":
            return g.create_webhook(p, a["name"], a["url"], a["events"], a.get("environments"), True, a.get("content_types"), a.get("headers"))
        if action == "list": return g.webhooks(p)
        ref = a["webhook"]
        if action == "update": return g.update_webhook(p, ref, a.get("changes") or {})
        if action == "rotate_secret": return g.rotate_webhook_secret(p, ref)
        if action == "delete": return g.delete_webhook(p, ref)
        if action == "test": return g.test_webhook(p, ref)
        if action == "deliveries": return g.webhook_deliveries(p, ref)
        if action == "retry_delivery": return g.retry_webhook_delivery(p, ref, a["delivery_id"])
        raise OpenCMSError(400, f"Unknown action {action}")
    if name == "opencms_notification_channels":
        action, p = a.get("action") or "list", pid()
        if action == "list": return g.notification_channels(p)
        if action == "create": return g.create_notification_channel(p, a["name"], a["type"], a["webhook_url"], a["events"])
        ref = a["channel"]
        if action == "update": return g.update_notification_channel(p, ref, a.get("changes") or {})
        if action == "test": return g.test_notification_channel(p, ref)
        if action == "delete": return g.delete_notification_channel(p, ref)
        raise OpenCMSError(400, f"Unknown action {action}")
    if name == "opencms_types":
        saved = g.types(pid(), local_path(a["out_dir"]) if a.get("out_dir") else None)
        return {**saved, "path": shown_path(Path(saved["path"]))}
    if name == "opencms_settings":
        action = a["action"]
        if action == "update_project": return g.update_project(pid(), a.get("name"), a.get("description"))
        if action == "update_team": return g.update_team(a["team"], a.get("name"), a.get("description"))
        if action == "create_team": return g.create_team(a["name"], a.get("description") or "", a.get("owner"))
        if action == "audit_log": return g.audit_log(pid(), int(a.get("limit") or 50), a.get("before"))
        raise OpenCMSError(400, f"Unknown action {action}")
    if name == "opencms_library":
        action = a.get("action") or "list"
        if action == "save": return g.save_to_library(pid(), a["kind"], a["uid"])
        if action == "remove": return g.remove_from_library(a["team"], a["item"])
        return g.library(a["team"])
    if name == "opencms_users":
        action = a.get("action") or "list"
        if action == "create": return g.create_user(a["name"], a["email"], a["password"], a.get("org_role") or "member")
        if action == "update": return g.update_user(a["person"], a.get("name"), a.get("org_role"), a.get("active"))
        if action == "unlock": return g.unlock_user(a["person"])
        if action == "sign_out": return g.sign_out_user(a["person"])
        if action == "reset_password": return g.reset_password(a["person"], a["password"])
        if action == "reset_mfa": return g.reset_user_mfa(a["person"])
        return g.users()
    if name == "opencms_sso":
        action = a.get("action") or "list"
        if action == "create": return g.create_sso_provider(a["data"])
        if action == "update": return g.update_sso_provider(a["id"], a["data"])
        if action == "delete": return g.delete_sso_provider(a["id"])
        return g.sso_providers()
    if name == "opencms_mfa":
        return g.mfa_status()
    if name == "opencms_overview":
        return g.overview(pid())
    if name == "opencms_audit":
        if a.get("export_format"):
            out = local_path(a["out_path"]) if a.get("out_path") else None
            return g.export_audit_log(pid(), a["export_format"], out, a.get("action"), a.get("actor_id"),
                                      a.get("target_type"), a.get("from_date"), a.get("to_date"), a.get("query"))
        return g.audit_log(pid(), int(a.get("limit") or 50), a.get("before"), a.get("action"), a.get("actor_id"),
                           a.get("target_type"), a.get("from_date"), a.get("to_date"), a.get("query"))
    if name == "opencms_org_audit":
        if a.get("export_format"):
            out = local_path(a["out_path"]) if a.get("out_path") else None
            return g.export_org_audit_log(a["export_format"], out, a.get("scope"), a.get("project_id"), a.get("team_id"),
                                          a.get("action"), a.get("actor_id"), a.get("target_type"), a.get("from_date"),
                                          a.get("to_date"), a.get("query"))
        return g.org_audit_log(a.get("scope"), a.get("project_id"), a.get("team_id"), int(a.get("limit") or 50),
                               a.get("before"), a.get("action"), a.get("actor_id"), a.get("target_type"),
                               a.get("from_date"), a.get("to_date"), a.get("query"))
    if name == "opencms_retention":
        if (a.get("action") or "get") == "set":
            return g.set_retention(a.get("settings") or {})
        return g.retention()
    if name == "opencms_notifications":
        if (a.get("action") or "list") == "read":
            return g.read_notifications(a.get("ids"), bool(a.get("all")))
        return g.notifications(bool(a.get("unread")))
    if name == "opencms_comments":
        p, e, action = pid(), a["entry_id"], a.get("action") or "list"
        if action == "add": return g.comment(p, e, a["text"], a.get("field"))
        if action == "reply": return g.comment(p, e, a["text"], reply_to=a["comment"])
        if action == "edit": return g.edit_comment(p, e, a["comment"], a["text"])
        if action == "delete": return g.delete_comment(p, e, a["comment"])
        if action in ("resolve", "reopen"): return g.resolve_comment(p, e, a["comment"], reopen=action == "reopen")
        if action == "people": return g.mentionable(p, e)
        return g.comments(p, e, bool(a.get("open")))
    if name == "opencms_presence":
        return g.presence(pid(), a["entry_id"])
    if name == "opencms_sessions":
        action = a.get("action") or "list"
        if action == "end": return g.end_session(a["session"])
        if action == "end_others": return g.end_other_sessions()
        return g.sessions()
    if name == "opencms_delete_project":
        return g.delete_project(pid(), a.get("confirm"))
    if name == "opencms_delete_team":
        return g.delete_team(g.find_team(a["team"])["id"], a.get("confirm"))
    if name == "opencms_move_section_field":
        return g.move_section_field(g.find_team(a["team"])["id"], a["section"], a["field"], a.get("into", ""), a.get("after"),
                                    bool(a.get("acknowledge_breaking_changes")))
    if name in ("opencms_sections", "opencms_save_section", "opencms_delete_section"):
        tid = g.find_team(a["team"])["id"]
        ack = bool(a.get("acknowledge_breaking_changes"))
        if name == "opencms_sections":
            return g.section(tid, a["uid"]) if a.get("uid") else g.sections(tid)
        if name == "opencms_delete_section":
            return g.delete_section(tid, a["uid"], ack)
        if a.get("uid") and any(s["uid"] == a["uid"] for s in g.sections(tid)):
            return g.update_section(tid, a["uid"], a["section"], ack)
        return g.create_section(tid, {**a["section"], **({"uid": a["uid"]} if a.get("uid") else {})}, ack)
    if name == "opencms_add_page":
        return g.add_page(pid(), a["entry_id"], a["section"], a.get("values"), a.get("position"))
    if name == "opencms_move_field":
        return g.move_field(pid(), a["content_type"], a["field"], a.get("into", ""), a.get("after"), bool(a.get("acknowledge_breaking_changes")),
                            bool(a.get("global_field")))
    if name == "opencms_copy_field":
        to_pid = g.find_project(a["to_project"])["id"] if a.get("to_project") else None
        return g.copy_field(pid(), a["source"], a["field"], a.get("to"), to_pid, a.get("into", ""), a.get("after"),
                            bool(a.get("acknowledge_breaking_changes")))
    if name == "opencms_markdown_field":
        return g.markdown_field(pid(), a["schema"], a["field"], a.get("markdown", True) is not False)
    if name == "opencms_unique_field":
        return g.unique_field(pid(), a["content_type"], a["field"], a.get("unique", True) is not False)
    if name == "opencms_auto_id_field":
        return g.auto_id_field(pid(), a["content_type"], a["field"], a["prefix"], a.get("digits", 1), a.get("start", 1),
                               a.get("recount", "manual"), bool(a.get("parent")), bool(a.get("children")),
                               bool(a.get("acknowledge_breaking_changes")))
    if name == "opencms_recount_ids":
        return g.recount_ids(pid(), a["entry_id"], a["field"], a.get("mode", "gaps"))
    if name == "opencms_print_as_table":
        return g.print_as_table(pid(), a["content_type"], a["field"], a.get("table", True) is not False)
    if name == "opencms_list_entries":
        return g.entries(pid(), a.get("content_type"), a.get("query"), sort=a.get("sort"),
                         publish_status=a.get("publish_status"), environment=a.get("environment"))
    if name == "opencms_get_entry":
        return g.entry(pid(), a["entry_id"])
    if name == "opencms_create_entry":
        return g.create_entry(pid(), a["content_type"], a["fields"])
    if name == "opencms_update_entry":
        return g.update_entry(pid(), a["entry_id"], a["fields"], merge=not a.get("replace"))
    if name == "opencms_upload_file":
        return g.upload_asset(pid(), local_path(a["path"]), a.get("folder"))
    if name == "opencms_create_template":
        return g.create_template(pid(), a["content_type"], a["name"], a.get("definition"))
    if name == "opencms_upload_word_template":
        return g.upload_word_template(pid(), a["content_type"], a["name"], local_path(a["path"]))
    if name == "opencms_upload_markdown_template":
        return g.upload_markdown_template(pid(), a["content_type"], a["name"], local_path(a["path"]))
    if name == "opencms_export_entry":
        out = local_path(a["out_dir"]) if a.get("out_dir") else EXPORT_DIR
        out.mkdir(parents=True, exist_ok=True)
        result = g.export(pid(), a["entry_id"], a.get("format", "docx"), a.get("template"), a.get("locale"), out)
        return {**result, "path": shown_path(Path(result["path"]))}
    if name == "opencms_read_spreadsheet":
        from opencms import pick_sheet
        sheets = g.read_spreadsheet(pid(), local_path(a["path"]))
        if a.get("sheet"):
            sheets = [pick_sheet(sheets, a["sheet"])]
        n = int(a.get("max_rows") or 50)
        return [{**s, "rowCount": len(s["rows"]), "rows": s["rows"][:n]} for s in sheets]
    if name == "opencms_read_table":
        return g.read_table(pid(), local_path(a["path"]), a.get("sheet"), a.get("range"), a.get("header", True), a.get("columns"))
    if name == "opencms_import_table":
        return g.import_table(pid(), a["entry_id"], a["field"], local_path(a["path"]), a.get("sheet"), a.get("range"),
                              a.get("header", True), bool(a.get("append")))
    if name == "opencms_export_table":
        out = local_path(a["out_dir"]) if a.get("out_dir") else EXPORT_DIR
        out.mkdir(parents=True, exist_ok=True)
        result = g.export_table(pid(), a["entry_id"], a["field"], a.get("format", "xlsx"), out)
        return {**result, "path": shown_path(Path(result["path"]))}
    if name == "opencms_entry_columns":
        return g.entry_columns(pid(), a["content_type"])
    if name == "opencms_export_entries":
        out = local_path(a["out_dir"]) if a.get("out_dir") else EXPORT_DIR
        out.mkdir(parents=True, exist_ok=True)
        result = g.export_entries(pid(), a["content_type"], a.get("entry_ids"), a.get("columns"), a.get("format", "xlsx"), a.get("locale"), out,
                                  a.get("stage"), bool(a.get("mine")), a.get("search"))
        return {**result, "path": shown_path(Path(result["path"]))}
    if name == "opencms_import_entries":
        return g.import_entries(pid(), a["content_type"], local_path(a["path"]), bool(a.get("update")), bool(a.get("preview")), bool(a.get("skip_problems")))
    if name in ("opencms_render_diagram", "opencms_import_diagram"):
        EXPORT_DIR.mkdir(parents=True, exist_ok=True)
        if a.get("path"):
            source = local_path(a["path"])
        elif a.get("xml"):
            source = Path(tempfile.mkdtemp(prefix="opencms-diagram-")) / "diagram.drawio"
            source.write_text(a["xml"], encoding="utf-8")
        else:
            raise OpenCMSError(400, "Give the diagram's xml, or the path of a .drawio file")
        png = EXPORT_DIR / f"{(a.get('field') or source.stem).replace('.', '-')}-diagram.png"
        if name == "opencms_render_diagram":
            result = g.render_diagram(pid(), source, png)
        else:
            result = g.import_diagram(pid(), a["entry_id"], a["field"], source, png, a.get("replace"), a.get("caption"))
        if result.get("png"):
            result["png"] = shown_path(Path(result["png"]))
        return result
    if name == "opencms_set_caption":
        return g.set_caption(pid(), a["entry_id"], a["field"], a["caption"], a.get("number"))
    if name == "opencms_export_diagram":
        out = local_path(a["out_dir"]) if a.get("out_dir") else EXPORT_DIR
        out.mkdir(parents=True, exist_ok=True)
        result = g.export_diagram(pid(), a["entry_id"], a["field"], out, a.get("number"))
        return {**result, "path": shown_path(Path(result["path"]))}
    if name == "opencms_api":
        return g.request(a["method"], a["path"], a.get("body"))
    raise KeyError(name)


# ── JSON-RPC over stdio ───────────────────────────────────────────────────────

def respond(msg_id, result=None, error=None) -> None:
    out = {"jsonrpc": "2.0", "id": msg_id, **({"error": error} if error else {"result": result})}
    sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def handle(msg: dict) -> None:
    method, msg_id, params = msg.get("method"), msg.get("id"), msg.get("params") or {}
    if msg_id is None:   # a notification (e.g. notifications/initialized): no reply
        return
    if method == "initialize":
        wanted = params.get("protocolVersion")
        respond(msg_id, {
            "protocolVersion": wanted if wanted in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0],
            "capabilities": {"tools": {}},
            "serverInfo": SERVER,
            "instructions": "OpenCMS tools. Read opencms_reference('content-model') before writing schemas or entry values. "
                            "Ask before deleting anything, publishing, or confirming breaking changes.",
        })
    elif method == "ping":
        respond(msg_id, {})
    elif method == "tools/list":
        respond(msg_id, {"tools": TOOLS})
    elif method == "tools/call":
        name, arguments = params.get("name"), params.get("arguments") or {}
        if name not in {t["name"] for t in TOOLS}:
            respond(msg_id, error={"code": -32602, "message": f"Unknown tool: {name}"})
            return
        try:
            # Scripts print progress; keep stdout for the protocol.
            with redirect_stdout(io.StringIO()):
                result = call_tool(name, arguments)
            text = result if isinstance(result, str) else json.dumps(result, indent=2, ensure_ascii=False)
            respond(msg_id, {"content": [{"type": "text", "text": text}]})
        except OpenCMSError as e:
            respond(msg_id, {"content": [{"type": "text", "text": json.dumps(e.to_json(), indent=2, ensure_ascii=False)}], "isError": True})
        except SystemExit as e:   # the document scripts exit with a message
            respond(msg_id, {"content": [{"type": "text", "text": str(e.code)}], "isError": True})
        except Exception as e:  # noqa: BLE001 — report, don't crash the server
            traceback.print_exc(file=sys.stderr)
            respond(msg_id, {"content": [{"type": "text", "text": f"{type(e).__name__}: {e}"}], "isError": True})
    else:
        respond(msg_id, error={"code": -32601, "message": f"Method not found: {method}"})


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            respond(None, error={"code": -32700, "message": "Parse error"})
            continue
        handle(msg)


if __name__ == "__main__":
    main()
