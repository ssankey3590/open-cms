#!/usr/bin/env python3
"""OpenCMS API client and command line, for Claude and other scripts.

Talks to the management API (/api/...) with a personal access token, acting as
the person who created it. Standard library only.

Configuration, first match wins:
  --url / --token flags, OPENCMS_URL / OPENCMS_TOKEN, or the file written by
  `opencms.py configure` (~/.opencms/config.json, or OPENCMS_CONFIG).

  python3 opencms.py configure --url http://localhost:3001 --token gpat_...
  python3 opencms.py projects
  python3 opencms.py api GET /projects/<id>/content-types
  python3 opencms.py import-table <project> <entry id> budget costs.xlsx --sheet Q4
  python3 opencms.py export-table <project> <entry id> budget --format xlsx --out ./out/
  python3 opencms.py export-entries <project> product --columns title,price,parts.name --out ./out/
  python3 opencms.py import-entries <project> product products.xlsx --update --preview
  python3 opencms.py import-diagram <project> <entry id> process_flow flow.drawio --out flow.png
  python3 opencms.py export-diagram <project> <entry id> process_flow --out ./out/
  python3 opencms.py import-diagram <project> <entry id> body flow.drawio        # a rich text field: adds it at the end
  python3 opencms.py set-caption <project> <entry id> hero "The new pier at dawn"
  python3 opencms.py auto-id-field <project> tasks --prefix "CAD-" --digits 3 --parent   # items numbered CAD-001, CAD-002…
  python3 opencms.py recount-ids <project> <entry id> tasks --mode order

Every command prints JSON. On an error it prints {"error", "status", "details"}
to stderr and exits 1; details carry validation issues to fix. When OpenCMS asks
to slow down (429 rate_limited, past its requests a minute), a request waits the
seconds it says, at most a minute, and is sent once more.
"""
from __future__ import annotations

import argparse
import copy
import json
import mimetypes
import os
import re
import stat
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DEFAULT_URL = "http://localhost:3001"
CONFIG_PATH = Path(os.environ.get("OPENCMS_CONFIG", Path.home() / ".opencms" / "config.json"))
DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
MARKDOWN_TYPE = "text/markdown"
# Templates uploaded as files: {{placeholders}} in a Word document or a Markdown file.
FILE_TEMPLATES = {"docx": ("Word", DOCX_TYPE, ".docx"), "markdown": ("Markdown", MARKDOWN_TYPE, ".md")}
# Table fields (packages/shared/src/tables.ts): the server refuses tables past these.
TABLE_LIMITS = {"maxColumns": 30, "maxRows": 1000, "maxCellLength": 2000, "maxHeaderLength": 200}


class OpenCMSError(Exception):
    def __init__(self, status: int, message: str, details: Any = None):
        super().__init__(message)
        self.status, self.message, self.details = status, message, details

    def to_json(self) -> dict:
        return {"error": self.message, "status": self.status, **({"details": self.details} if self.details is not None else {})}


# Past its requests a minute, OpenCMS answers 429 rate_limited with Retry-After: the seconds
# until that minute is up. The request did nothing, so it's sent once more after that wait.
MAX_RATE_LIMIT_WAIT = 60


def rate_limit_wait(status: int, headers: Any, err: Any) -> float | None:
    """Seconds to wait before sending a request again, or None to give up on it."""
    details = err.get("details") if isinstance(err, dict) else None
    if status != 429 or not isinstance(details, dict) or details.get("code") != "rate_limited":
        return None
    try:
        seconds = float(headers.get("Retry-After") or "")
    except ValueError:
        return None
    return seconds if 0 <= seconds <= MAX_RATE_LIMIT_WAIT else None


def load_config() -> dict:
    try:
        return json.loads(CONFIG_PATH.read_text())
    except (OSError, ValueError):
        return {}



def utc_time(value: str) -> str:
    """An ISO 8601 time as UTC ("...Z"); without a zone it's this computer's local time."""
    try:
        when = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        raise OpenCMSError(400, f"Not a time: {value!r}; give an ISO 8601 time such as 2026-12-24T09:00 or 2026-12-24T15:00Z")
    if when.tzinfo is None:
        when = when.astimezone()
    return when.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")

# Bulk actions: the command's name → the API's action and, for the workflow, the stage. Kept
# alike with BULK_ACTIONS / bulkVerb / bulkSummary in packages/shared/src/bulk.ts.
BULK_LIMIT = 100
BULK_ACTIONS = {
    "publish": ("publish", None), "unpublish": ("unpublish", None), "submit": ("workflow", "in_review"),
    "approve": ("workflow", "approved"), "return-to-draft": ("workflow", "draft"), "move": ("workflow", None), "trash": ("trash", None),
    "restore": ("restore", None), "delete-forever": ("delete_forever", None),
}
STAGE_VERBS = {"in_review": "submitted for review", "approved": "approved", "draft": "returned to draft"}
BUILT_IN_STAGES = ("draft", "in_review", "approved")


def split_list(value: str | None) -> list[str] | None:
    """"a, b" → ["a", "b"]; None stays None (not given)."""
    return None if value is None else [x.strip() for x in value.split(",") if x.strip()]


def bulk_verb(action: str, to: str | None = None, scheduled: bool = False, stage_name: str | None = None) -> str:
    if action in ("publish", "unpublish"):
        return f"scheduled to {action}" if scheduled else f"{action}ed"
    if action == "workflow":
        return STAGE_VERBS.get(to or "draft") or f"moved to {stage_name or 'another stage'}"
    return {
        "trash": "moved to the Trash", "restore": "restored", "delete_forever": "deleted forever"}[action]


def bulk_summary(results: list, verb: str) -> str:
    done = sum(1 for r in results if r["ok"])
    skipped = len(results) - done
    return f"{done} {verb}, {skipped} skipped" if skipped else f"{done} {verb}"


# Data retention: the command's option → the API's kind and the settings page's label. Kept
# alike with RETENTION_KINDS / RETENTION_LABELS in packages/shared/src/retention.ts.
RETENTION_OPTIONS = (
    ("jobs", "jobs", "finished jobs"), ("webhook-deliveries", "webhookDeliveries", "webhook deliveries"),
    ("scheduled-actions", "scheduledActions", "finished scheduled actions"), ("exports", "exports", "exports and their files"),
    ("audit-log", "auditLog", "audit log"), ("entry-history", "entryHistory", "entry history (each entry keeps its latest 20 versions)"),
    ("notifications", "notifications", "notifications"),
)


def retention_changes(args: argparse.Namespace) -> dict:
    """set-retention's options as the API's settings: whole days, or None for "forever"."""
    changes = {}
    for flag, kind, _ in RETENTION_OPTIONS:
        value = getattr(args, flag.replace("-", "_"))
        if value is None:
            continue
        if value.strip().lower() == "forever":
            changes[kind] = None
        elif value.strip().isdigit():
            changes[kind] = int(value)
        else:
            raise OpenCMSError(400, f'--{flag}: give a number of days or "forever", not "{value}"')
    return changes


class OpenCMS:
    """A client for one OpenCMS, acting as the token's owner."""

    def __init__(self, url: str | None = None, token: str | None = None, timeout: float = 60):
        config = load_config()
        self.url = (url or os.environ.get("OPENCMS_URL") or config.get("url") or DEFAULT_URL).rstrip("/")
        self.token = token or os.environ.get("OPENCMS_TOKEN") or config.get("token")
        self.timeout = timeout
        if not self.token:
            raise OpenCMSError(0, "No personal access token. Create one in OpenCMS (your name in the menu → Access tokens), "
                                 "then run: opencms.py configure --url <address> --token gpat_...")

    # ── HTTP ──────────────────────────────────────────────────────────────────

    def request(self, method: str, path: str, body: Any = None, *, data: bytes | None = None,
                content_type: str | None = None, headers: dict | None = None, query: dict | None = None,
                raw: bool = False, response_headers: dict | None = None) -> Any:
        """Calls /api<path>. JSON in and out, unless data= (a raw body) or raw=True (bytes back).
        response_headers: a dict to fill with the response's headers (lower-case names)."""
        url = f"{self.url}/api{path if path.startswith('/') else '/' + path}"
        if query:
            url += "?" + urllib.parse.urlencode({k: v for k, v in query.items() if v is not None})
        h = {"Authorization": f"Bearer {self.token}", "Accept": "application/json", **(headers or {})}
        if body is not None:
            data = json.dumps(body).encode()
            content_type = "application/json"
        if content_type:
            h["Content-Type"] = content_type
        for attempt in range(2):
            req = urllib.request.Request(url, data=data, method=method.upper(), headers=h)
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as res:
                    payload = res.read()
                    if response_headers is not None:
                        response_headers.update({k.lower(): v for k, v in res.headers.items()})
                    if raw:
                        return payload
                    return json.loads(payload) if payload else None
            except urllib.error.HTTPError as e:
                text = e.read().decode(errors="replace")
                try:
                    err = json.loads(text)
                except ValueError:
                    err = {"error": text[:500] or e.reason}
                wait = rate_limit_wait(e.code, e.headers, err) if attempt == 0 else None
                if wait is not None:
                    time.sleep(wait)
                    continue
                raise OpenCMSError(e.code, err.get("error", str(e.reason)), err.get("details")) from None
            except urllib.error.URLError as e:
                raise OpenCMSError(0, f"Can't reach OpenCMS at {self.url}: {e.reason}. Is it running, and is the address right?") from None

    def get(self, path: str, **query: Any) -> Any:
        return self.request("GET", path, query=query or None)

    def post(self, path: str, body: Any = None) -> Any:
        return self.request("POST", path, body if body is not None else {})

    def put(self, path: str, body: Any) -> Any:
        return self.request("PUT", path, body)

    def patch(self, path: str, body: Any) -> Any:
        return self.request("PATCH", path, body)

    def delete(self, path: str) -> Any:
        return self.request("DELETE", path)

    def upload(self, path: str, file: str | Path, content_type: str | None = None, method: str = "POST", query: dict | None = None) -> Any:
        """Sends a file as the raw request body (assets, Word templates)."""
        p = Path(file)
        ctype = content_type or mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        return self.request(method, path, data=p.read_bytes(), content_type=ctype,
                            headers={"X-Filename": urllib.parse.quote(p.name)}, query=query)

    # ── People, teams, projects ───────────────────────────────────────────────

    def me(self) -> dict:
        return self.get("/auth/me")["user"]

    def teams(self) -> list:
        return self.get("/teams")

    def projects(self, team_id: str | None = None) -> list:
        teams = [t for t in self.teams() if not team_id or t["id"] == team_id]
        return [{**p, "team": {"id": t["id"], "name": t["name"]}} for t in teams for p in self.get(f"/teams/{t['id']}/projects")]

    def create_project(self, team: str, name: str, description: str = "") -> dict:
        """A new project in a team (id, slug or name; team admins), owned by you."""
        return self.post(f"/teams/{self.find_team(team)['id']}/projects", {"name": name, "description": description})

    def delete_project(self, pid: str, confirm: str | None = None) -> dict:
        """Deletes a project and everything in it: entries, content types, templates, assets, files, environments,
        tokens and webhooks (project owners; can't be undone). Two steps: without confirm, only returns what would be
        deleted; with confirm (the project's slug, which the user has typed or agreed to after seeing that summary),
        deletes it."""
        summary = self.get(f"/projects/{pid}/deletion")
        if confirm is None:
            return {"deleted": False, **summary,
                    "next": f'Nothing was deleted. Show this to the user; to delete, confirm with the project\'s slug "{summary["project"]["slug"]}".'}
        self.request("DELETE", f"/projects/{pid}", {"confirm": confirm})
        return {"deleted": True, "project": summary["project"]}

    def find_project(self, ref: str) -> dict:
        """A project by id, slug or name."""
        for p in self.projects():
            if ref in (p["id"], p.get("slug"), p["name"]):
                return p
        raise OpenCMSError(404, f'No project "{ref}" that you can open')

    # ── Content model ─────────────────────────────────────────────────────────

    def content_types(self, pid: str) -> list:
        return self.get(f"/projects/{pid}/content-types")

    def content_type(self, pid: str, uid: str) -> dict:
        return self.get(f"/projects/{pid}/content-types/{uid}")

    def create_content_type(self, pid: str, definition: dict) -> dict:
        return self.post(f"/projects/{pid}/content-types", definition)

    def update_content_type(self, pid: str, uid: str, changes: dict, acknowledge: bool = False, remove_from_templates: bool = False) -> dict:
        """Saves changes over the current version (title, description, titleField, singleton, schema, formLayout). A save that removes
        fields the content type's block templates print lists them in the 409's details.templateFields (path,
        entriesWithValue, templates); remove_from_templates=True (with acknowledge, templates.manage) also takes them out of
        those templates. Ask the user first."""
        cur = self.content_type(pid, uid)
        body = {k: cur.get(k) for k in ("title", "description", "titleField", "singleton", "schema", "formLayout")}
        body.update(changes)
        body["version"] = cur["version"]
        if acknowledge:
            body["acknowledgeBreakingChanges"] = True
        if remove_from_templates:
            body["removeFromTemplates"] = True
        return self.put(f"/projects/{pid}/content-types/{uid}", body)

    def delete_content_type(self, pid: str, uid: str) -> dict:
        """Deletes a content type with its templates (content_types.manage). Refused while it has entries (409 has_entries) or
        other content types link to it (409 referenced). Ask the user first: it can't be undone."""
        self.delete(f"/projects/{pid}/content-types/{uid}")
        return {"deleted": uid}

    def content_type_versions(self, pid: str, uid: str) -> list:
        """[{version, reason, createdBy, createdAt}], newest first: every save of a content type's schema."""
        return self.get(f"/projects/{pid}/content-types/{uid}/versions")

    def delete_global_field(self, pid: str, uid: str) -> dict:
        """Deletes a global field (global_fields.manage). Refused (409) while a content type uses it."""
        self.delete(f"/projects/{pid}/global-fields/{uid}")
        return {"deleted": uid}

    # ── Taxonomies: project-scoped hierarchical term vocabularies ──────────────

    def taxonomies(self, pid: str) -> list:
        """The project's taxonomies: [{uid, name, description, terms, termCount, version}]."""
        return self.get(f"/projects/{pid}/taxonomies")

    def taxonomy(self, pid: str, uid: str) -> dict:
        """One taxonomy with its terms and usedBy."""
        return self.get(f"/projects/{pid}/taxonomies/{uid}")

    def create_taxonomy(self, pid: str, definition: dict) -> dict:
        """Creates a taxonomy from {name, uid?, description?, terms?: [{uid, name, parentUid?}]}."""
        return self.post(f"/projects/{pid}/taxonomies", definition)

    def update_taxonomy(self, pid: str, uid: str, changes: dict) -> dict:
        """Updates a taxonomy (any of name, description, terms) over its current version."""
        cur = self.taxonomy(pid, uid)
        body = {k: cur.get(k) for k in ("name", "description", "terms")}
        body.update(changes)
        body["version"] = cur["version"]
        return self.put(f"/projects/{pid}/taxonomies/{uid}", body)

    def delete_taxonomy(self, pid: str, uid: str) -> dict:
        """Deletes a taxonomy while nothing uses it (409 taxonomy_in_use otherwise)."""
        self.delete(f"/projects/{pid}/taxonomies/{uid}")
        return {"deleted": uid}

    def global_fields(self, pid: str) -> list:
        return self.get(f"/projects/{pid}/global-fields")

    def global_field(self, pid: str, uid: str) -> dict:
        """One global field with its schema and version."""
        return self.get(f"/projects/{pid}/global-fields/{uid}")

    def create_global_field(self, pid: str, definition: dict) -> dict:
        return self.post(f"/projects/{pid}/global-fields", definition)

    def update_global_field(self, pid: str, uid: str, changes: dict, acknowledge: bool = False, remove_from_templates: bool = False) -> dict:
        """Saves changes (title, description, schema, moves); every content type using it gets them. A save that removes fields
        those content types' block templates print lists them in the 409's details.templateFields (contentType, path,
        entriesWithValue, templates); remove_from_templates=True (with acknowledge, templates.manage) also takes them out of
        those templates. Ask the user first."""
        cur = self.get(f"/projects/{pid}/global-fields/{uid}")
        body = {k: cur.get(k) for k in ("title", "description", "schema")}
        body.update(changes)
        body["version"] = cur["version"]
        if acknowledge:
            body["acknowledgeBreakingChanges"] = True
        if remove_from_templates:
            body["removeFromTemplates"] = True
        return self.put(f"/projects/{pid}/global-fields/{uid}", body)

    # ── Reusable blocks: block types defined once, offered by many blocks fields ─

    def reusable_blocks(self, pid: str) -> list:
        """The project's reusable blocks: [{uid, title, description, titleField, fields, version}]."""
        return self.get(f"/projects/{pid}/reusable-blocks")

    def reusable_block(self, pid: str, uid: str) -> dict:
        """One reusable block with its fields, version and usedBy: [{uid, title, version, uses: [{label, version, chain}]}],
        the content types whose blocks fields offer it and the version each place has."""
        return self.get(f"/projects/{pid}/reusable-blocks/{uid}")

    def create_reusable_block(self, pid: str, definition: dict) -> dict:
        """definition: {title, uid?, description?, titleField?, fields}. Its fields are those of a block type: no blocks,
        global fields, translatable or unique fields (reusable_blocks.manage)."""
        return self.post(f"/projects/{pid}/reusable-blocks", definition)

    def update_reusable_block(self, pid: str, uid: str, changes: dict) -> dict:
        """Saves a new version (changes: any of title, description, titleField, fields, moves). No content type changes:
        update them with apply_reusable_block."""
        cur = self.reusable_block(pid, uid)
        body = {k: cur.get(k) for k in ("title", "description", "titleField", "fields")}
        body.update(changes)
        body["version"] = cur["version"]
        return self.put(f"/projects/{pid}/reusable-blocks/{uid}", body)

    def delete_reusable_block(self, pid: str, uid: str) -> dict:
        """Deletes a reusable block (reusable_blocks.manage). Refused (409) while a content type uses it."""
        self.delete(f"/projects/{pid}/reusable-blocks/{uid}")
        return {"deleted": uid}

    def add_reusable_block(self, pid: str, content_type: str, blocks_field: str, block: str, as_uid: str | None = None,
                           name: str | None = None) -> dict:
        """Offers the reusable block `block` (its latest version) as a block type of a content type's modular blocks field
        (blocks_field: its uid path, e.g. body or extra.body), named after it unless `name` is given, with its uid unless
        that's taken there or `as_uid` is given. Returns the content type."""
        ct, rb = self.content_type(pid, content_type), self.reusable_block(pid, block)
        schema = copy.deepcopy(ct["schema"])
        chain = [x for x in blocks_field.split(".") if x]
        items, _ = list_at(schema, chain[:-1])
        target = next((x for x in items or [] if x.get("uid") == chain[-1]), None) if chain else None
        if target is None or target.get("type") != "blocks" or target.get("library"):
            raise OpenCMSError(400, f'"{blocks_field}" isn\'t a modular blocks field of content type "{content_type}" that takes block types')
        new = {"uid": unique_uid(as_uid or rb["uid"], [b["uid"] for b in target["blocks"]]), "displayName": name or rb["title"],
               "type": "group", "fields": rb["fields"], "source": {"uid": rb["uid"], "version": rb["version"]}}
        if rb.get("description"):
            new["helpText"] = rb["description"]
        if rb.get("titleField"):
            new["titleField"] = rb["titleField"]
        target["blocks"].append(new)
        return self.update_content_type(pid, content_type, {"schema": schema})

    def reusable_block_updates(self, pid: str, uid: str) -> dict:
        """What the latest version would change in each content type using an older one: {version, contentTypes: [{uid,
        title, uses, changes: [{path, message, breaking}], entryCount, problem?}]}. Changes nothing."""
        return self.get(f"/projects/{pid}/reusable-blocks/{uid}/updates")

    def apply_reusable_block(self, pid: str, uid: str, content_types: list[str] | None = None, acknowledge: bool = False,
                             remove_from_templates: bool = False) -> dict:
        """Gives the latest version to the content types named (default: all using an older one), each with a new version;
        fields the block's versions moved take their values along. Changes that could affect entries need acknowledge=True
        (409 breaking_changes lists them, and in details.templateFields the removed fields those content types' block
        templates print: show them to the user first); remove_from_templates=True (templates.manage) also takes those out of
        the templates. Returns {version, updated: [{uid, title, version}]}."""
        body: dict = {"acknowledgeBreakingChanges": True} if acknowledge else {}
        if remove_from_templates:
            body["removeFromTemplates"] = True
        if content_types:
            body["contentTypes"] = content_types
        return self.post(f"/projects/{pid}/reusable-blocks/{uid}/apply", body)

    # ── Block groups: sets of block options, offered by many blocks fields ───

    def block_groups(self, pid: str) -> list:
        """The project's block groups: [{uid, title, description, contentType (the content type that owns it, or null:
        every content type), blocks, version, blockCount}]."""
        return self.get(f"/projects/{pid}/block-groups")

    def block_group(self, pid: str, uid: str) -> dict:
        """One block group with its options (blocks), version, versions and usedBy: [{uid, title, version, uses: [{label,
        chain, version, localBlocks}]}], the blocks fields using it, each at its version, with the options of their own."""
        return self.get(f"/projects/{pid}/block-groups/{uid}")

    def create_block_group(self, pid: str, definition: dict) -> dict:
        """definition: {title, uid?, description?, contentType? (only that content type's fields may use it), blocks}. Its
        blocks are block types, as a modular blocks field holds them (reusable_blocks.manage)."""
        return self.post(f"/projects/{pid}/block-groups", definition)

    def update_block_group(self, pid: str, uid: str, changes: dict) -> dict:
        """Saves a new version (changes: any of title, description, contentType, blocks, moves; moves' chains start at an
        option's uid). No content type changes: update the fields with apply_block_group."""
        cur = self.block_group(pid, uid)
        body = {k: cur.get(k) for k in ("title", "description", "contentType", "blocks")}
        body.update(changes)
        body["version"] = cur["version"]
        return self.put(f"/projects/{pid}/block-groups/{uid}", body)

    def delete_block_group(self, pid: str, uid: str) -> dict:
        """Deletes a block group (reusable_blocks.manage). Refused (409 in_use) while a blocks field uses it."""
        self.delete(f"/projects/{pid}/block-groups/{uid}")
        return {"deleted": uid}

    def _blocks_field(self, schema: list, blocks_field: str, content_type: str) -> dict:
        chain = [x for x in blocks_field.split(".") if x]
        items, _ = list_at(schema, chain[:-1])
        target = next((x for x in items or [] if x.get("uid") == chain[-1]), None) if chain else None
        if target is None or target.get("type") != "blocks" or target.get("library"):
            raise OpenCMSError(400, f'"{blocks_field}" isn\'t a modular blocks field of content type "{content_type}" that takes block types')
        return target

    def use_block_group(self, pid: str, content_type: str, blocks_field: str, group: str) -> dict:
        """Makes a content type's modular blocks field (blocks_field: its uid path, e.g. body or details.sections) use the
        block group `group` at its latest version: the group's options first, then the field's own block types whose uid
        isn't one of the group's (as the builder's "Use a block group"). Returns the content type."""
        ct, bg = self.content_type(pid, content_type), self.block_group(pid, group)
        schema = copy.deepcopy(ct["schema"])
        target = self._blocks_field(schema, blocks_field, content_type)
        taken = {b["uid"] for b in bg["blocks"]}
        own = [b for b in target["blocks"] if not b.get("fromGroup") and b["uid"] not in taken]
        target["group"] = {"uid": bg["uid"], "version": bg["version"]}
        target["blocks"] = [{**copy.deepcopy(b), "fromGroup": True} for b in bg["blocks"]] + own
        return self.update_content_type(pid, content_type, {"schema": schema})

    def detach_block_group(self, pid: str, content_type: str, blocks_field: str) -> dict:
        """The field no longer uses its block group: every option becomes its own (as the builder's "Detach from group").
        Returns the content type."""
        ct = self.content_type(pid, content_type)
        schema = copy.deepcopy(ct["schema"])
        target = self._blocks_field(schema, blocks_field, content_type)
        if not target.get("group"):
            raise OpenCMSError(400, f'"{blocks_field}" of content type "{content_type}" doesn\'t use a block group')
        target.pop("group")
        for b in target["blocks"]:
            b.pop("fromGroup", None)
        return self.update_content_type(pid, content_type, {"schema": schema})

    def block_group_updates(self, pid: str, uid: str) -> dict:
        """The fields on an older version and what the latest would change, per content type: {version, contentTypes:
        [{uid, title, fields: [{label, chain, version}], changes: [{path, message, breaking}], entryCount, problem?}]}.
        Changes nothing."""
        return self.get(f"/projects/{pid}/block-groups/{uid}/updates")

    def apply_block_group(self, pid: str, uid: str, content_types: list[str] | None = None, fields: list[str] | None = None,
                          acknowledge: bool = False, remove_from_templates: bool = False) -> dict:
        """Gives the latest version to the fields named (fields: "content_type.field_path", e.g. "report.details.sections"),
        or every outdated field of the content types named, or every outdated field; other fields keep theirs. Each
        content type gets a new version; fields the group's versions moved take their values along. Changes that could
        affect entries need acknowledge=True (409 breaking_changes lists them: show them to the user first);
        remove_from_templates=True (templates.manage) also takes removed fields out of the templates. Returns {version,
        updated: [{uid, title, version, fields}]}."""
        body: dict = {"acknowledgeBreakingChanges": True} if acknowledge else {}
        if remove_from_templates:
            body["removeFromTemplates"] = True
        if content_types:
            body["contentTypes"] = content_types
        if fields:
            chosen = []
            for f in fields:
                ct, _, path = f.partition(".")
                if not ct or not path:
                    raise OpenCMSError(400, f'Name each field as content_type.field_path, e.g. report.intro (got "{f}")')
                chosen.append({"contentType": ct, "chain": path.split(".")})
            body["fields"] = chosen
        return self.post(f"/projects/{pid}/block-groups/{uid}/apply", body)

    # ── Team sections: the pages of flexible documents ───────────────────────

    def find_team(self, ref: str) -> dict:
        """A team by id, slug or name."""
        for t in self.teams():
            if ref in (t["id"], t.get("slug"), t["name"]):
                return t
        raise OpenCMSError(404, f'No team "{ref}" that you belong to')

    # ── Team members and roles ────────────────────────────────────────────────

    def team_members(self, tid: str) -> list:
        """[{user: {id, name, email}, teamRole, joinedAt}]; teamRole is team_owner, team_admin or member."""
        return self.get(f"/teams/{tid}/members")

    def people(self) -> list:
        """The organization's active users, to add to a team (team admins and owners)."""
        return self.get("/users/directory")

    def find_person(self, ref: str) -> dict:
        """An active user of the organization by id, email or name."""
        matches = [u for u in self.people() if ref in (u["id"], u["name"]) or ref.lower() == u["email"]]
        if len(matches) != 1:
            raise OpenCMSError(404, f'No one in the organization is "{ref}"' if not matches else f'More than one person is "{ref}": use their email')
        return matches[0]

    def add_team_member(self, tid: str, person: str, role: str = "member") -> dict:
        """Adds someone from the organization (id, email or name) to the team. Team admins add admins and members;
        only team owners add owners."""
        return self.post(f"/teams/{tid}/members", {"userId": self.find_person(person)["id"], "teamRole": role})

    def set_team_role(self, tid: str, person: str, role: str) -> dict:
        """Changes a member's team role (team_owner, team_admin or member); owners' roles are for owners to change."""
        return self.patch(f"/teams/{tid}/members/{self._team_member(tid, person)}", {"teamRole": role})

    def remove_team_member(self, tid: str, person: str) -> None:
        """Removes someone from the team and all its projects."""
        self.delete(f"/teams/{tid}/members/{self._team_member(tid, person)}")

    def _team_member(self, tid: str, ref: str) -> str:
        matches = [m["user"]["id"] for m in self.team_members(tid) if ref in (m["user"]["id"], m["user"]["name"]) or ref.lower() == m["user"]["email"]]
        if len(matches) != 1:
            raise OpenCMSError(404, f'No team member "{ref}"' if not matches else f'More than one team member is "{ref}": use their email')
        return matches[0]

    # ── Project members and roles ─────────────────────────────────────────────

    def my_access(self, pid: str) -> dict:
        """Your role in the project and what it lets you do: {role, roleName, isTeamAdmin, permissions, contentTypes}
        (contentTypes: the content types your entry permissions are limited to, or null for all)."""
        return self.get(f"/projects/{pid}/me")

    def project_members(self, pid: str) -> list:
        """[{user: {id, name, email}, role, roleName, addedAt}], owners first; role is a default role's key or a custom role's
        (custom:…), roleName what the app shows."""
        return self.get(f"/projects/{pid}/members")

    def add_project_member(self, pid: str, person: str, role: str = "contributor") -> list:
        """Adds a member of the project's team (email, name or id) with a role: owner, admin, publisher, editor, author,
        contributor, subscriber or a custom role (key or name). Needs members.manage; only owners and team admins add owners."""
        tid = self.find_project(pid)["teamId"]
        self.post(f"/projects/{pid}/members", {"userId": self._team_member(tid, person), "role": self.find_role(pid, role)["role"]})
        return self.project_members(pid)

    def set_project_role(self, pid: str, person: str, role: str) -> list:
        """Gives a member another role (key or name). A project always keeps an owner."""
        self.patch(f"/projects/{pid}/members/{self._project_member(pid, person)}", {"role": self.find_role(pid, role)["role"]})
        return self.project_members(pid)

    def remove_project_member(self, pid: str, person: str) -> list:
        """Removes someone from the project (they stay on the team). Members may always remove themselves."""
        self.delete(f"/projects/{pid}/members/{self._project_member(pid, person)}")
        return self.project_members(pid)

    def _project_member(self, pid: str, ref: str) -> str:
        matches = [m["user"]["id"] for m in self.project_members(pid)
                   if ref in (m["user"]["id"], m["user"]["name"]) or ref.lower() == m["user"]["email"]]
        if len(matches) != 1:
            raise OpenCMSError(404, f'No project member "{ref}"' if not matches else f'More than one project member is "{ref}": use their email')
        return matches[0]

    # ── Teams, projects and the organization ──────────────────────────────────

    def create_team(self, name: str, description: str = "", owner: str | None = None) -> dict:
        """A new team (org admins). Its first owner is you, or owner (an active user: email, name or id); it starts with the
        built-in sections."""
        body: dict = {"name": name, "description": description}
        if owner:
            body["ownerId"] = self.find_person(owner)["id"]
        return self.post("/teams", body)

    def update_team(self, team: str, name: str | None = None, description: str | None = None) -> dict:
        """Renames a team or changes its description (team admins); its slug stays."""
        changes = {k: v for k, v in (("name", name), ("description", description)) if v is not None}
        return self.patch(f"/teams/{self.find_team(team)['id']}", changes)

    def update_project(self, pid: str, name: str | None = None, description: str | None = None) -> dict:
        """Renames a project or changes its description (settings.manage); its slug stays."""
        changes = {k: v for k, v in (("name", name), ("description", description)) if v is not None}
        return self.patch(f"/projects/{pid}", changes)

    def overview(self, pid: str) -> dict:
        """Live project overview dashboard: entry counts by workflow stage, entries waiting for your review, stale
        published entries, upcoming scheduled actions, open releases, and recent activity."""
        return self.get(f"/projects/{pid}/overview")

    def audit_log(self, pid: str, limit: int = 50, before: str | None = None, action: str | None = None,
                  actor_id: str | None = None, target_type: str | None = None, from_date: str | None = None,
                  to_date: str | None = None, q: str | None = None) -> list:
        """The project's audit log, newest first (audit.read): [{action, actor, target, details, createdAt}]. Supports
        filtering by action (exact or prefix), actorId, targetType, from/to ISO dates, q, and cursor pagination (before)."""
        return self.get(f"/projects/{pid}/audit", limit=limit, before=before, action=action,
                        actorId=actor_id, targetType=target_type, **({"from": from_date} if from_date else {}),
                        to=to_date, q=q)

    def export_audit_log(self, pid: str, fmt: str = "csv", out: str | Path | None = None, action: str | None = None,
                         actor_id: str | None = None, target_type: str | None = None, from_date: str | None = None,
                         to_date: str | None = None, q: str | None = None) -> dict:
        """Exports the filtered project audit log as CSV or JSON and saves it to disk."""
        if fmt not in ("csv", "json"):
            raise OpenCMSError(400, f'Export as "csv" or "json", not "{fmt}"')
        query = {k: v for k, v in (
            ("format", fmt), ("action", action), ("actorId", actor_id), ("targetType", target_type),
            ("from", from_date), ("to", to_date), ("q", q),
        ) if v is not None}
        headers: dict = {}
        data = self.request("GET", f"/projects/{pid}/audit/export", query=query, raw=True, response_headers=headers)
        filename = f"audit-log.{fmt}"
        path = Path(out) if out else Path(filename)
        if path.is_dir():
            path = path / filename
        path.write_bytes(data)
        return {"path": str(path.resolve()), "filename": path.name, "size": len(data), "count": int(headers.get("x-audit-count", 0))}

    def org_audit_log(self, scope: str | None = None, project_id: str | None = None, team_id: str | None = None,
                      limit: int = 50, before: str | None = None, action: str | None = None, actor_id: str | None = None,
                      target_type: str | None = None, from_date: str | None = None, to_date: str | None = None,
                      q: str | None = None) -> dict:
        """Organization-wide audit log (org admins): {items, hasMore, nextBefore}."""
        return self.get("/audit", scope=scope, projectId=project_id, teamId=team_id, limit=limit, before=before,
                        action=action, actorId=actor_id, targetType=target_type,
                        **({"from": from_date} if from_date else {}), to=to_date, q=q)

    def export_org_audit_log(self, fmt: str = "csv", out: str | Path | None = None, scope: str | None = None,
                             project_id: str | None = None, team_id: str | None = None, action: str | None = None,
                             actor_id: str | None = None, target_type: str | None = None, from_date: str | None = None,
                             to_date: str | None = None, q: str | None = None) -> dict:
        """Exports the filtered organization audit log (org admins) as CSV or JSON and saves it to disk."""
        if fmt not in ("csv", "json"):
            raise OpenCMSError(400, f'Export as "csv" or "json", not "{fmt}"')
        query = {k: v for k, v in (
            ("format", fmt), ("scope", scope), ("projectId", project_id), ("teamId", team_id),
            ("action", action), ("actorId", actor_id), ("targetType", target_type),
            ("from", from_date), ("to", to_date), ("q", q),
        ) if v is not None}
        headers: dict = {}
        data = self.request("GET", "/audit/export", query=query, raw=True, response_headers=headers)
        filename = f"org-audit-log.{fmt}"
        path = Path(out) if out else Path(filename)
        if path.is_dir():
            path = path / filename
        path.write_bytes(data)
        return {"path": str(path.resolve()), "filename": path.name, "size": len(data), "count": int(headers.get("x-audit-count", 0))}

    def library(self, team: str) -> list:
        """The team library: content types (with their templates and global fields) and global fields saved for the
        team's projects to add (opencms.py blueprints / install-blueprint)."""
        return self.get(f"/teams/{self.find_team(team)['id']}/library")

    def save_to_library(self, pid: str, kind: str, uid: str) -> dict:
        """Saves a project's content type (kind content_type, with its templates and global fields) or global field (kind
        global_field) to its team's library, replacing an earlier copy with the same uid (team admins). Word templates
        aren't copied."""
        return self.post(f"/projects/{pid}/library", {"kind": kind, "uid": uid})

    def remove_from_library(self, team: str, ref: str) -> dict:
        """Removes an item (id, uid or title) from the team library (team admins); projects keep their copies."""
        tid = self.find_team(team)["id"]
        found = [i for i in self.library(tid) if ref in (i["id"], i["uid"]) or ref.strip().lower() == i["title"].lower()]
        if len(found) != 1:
            raise OpenCMSError(404, f'No library item "{ref}"' if not found else f'More than one library item is "{ref}": use its id')
        self.delete(f"/teams/{tid}/library/{found[0]['id']}")
        return {"removed": found[0]["id"], "title": found[0]["title"]}

    def users(self) -> list:
        """Everyone in the organization, active or not (org admins): [{id, name, email, orgRole, isActive, createdAt}]."""
        return self.get("/users")

    def _user(self, ref: str) -> dict:
        found = [u for u in self.users() if ref in (u["id"], u["name"]) or ref.lower() == u["email"]]
        if len(found) != 1:
            raise OpenCMSError(404, f'No user "{ref}"' if not found else f'More than one user is "{ref}": use their email')
        return found[0]

    def create_user(self, name: str, email: str, password: str, org_role: str = "member") -> dict:
        """A new account (org admins), with the temporary password the person is given (the password rules apply);
        org_role member or org_admin."""
        return self.post("/users", {"name": name, "email": email, "password": password, "orgRole": org_role})

    def update_user(self, person: str, name: str | None = None, org_role: str | None = None, active: bool | None = None) -> dict:
        """Renames someone, changes their org role (member, org_admin) or deactivates / reactivates their account (org
        admins; not your own role or account). Deactivated people can't sign in, and their tokens stop working at once."""
        changes = {k: v for k, v in (("name", name), ("orgRole", org_role), ("isActive", active)) if v is not None}
        return self.patch(f"/users/{self._user(person)['id']}", changes)

    def unlock_user(self, person: str) -> dict:
        """Lets someone sign in again at once when too many wrong passwords have paused their sign-in (org admins;
        users shows signInLockedUntil). Returns the person, now with signInLockedUntil null."""
        return self.delete(f"/users/{self._user(person)['id']}/sign-in-lock")

    def sign_out_user(self, person: str) -> dict:
        """Signs someone out everywhere: ends every session they have in a browser (org admins; audited). Their personal
        access tokens keep working. Returns {email, ended}: how many sessions ended."""
        u = self._user(person)
        return {"email": u["email"], **self.delete(f"/users/{u['id']}/sessions")}

    def reset_password(self, person: str, password: str) -> dict:
        """Gives someone a temporary password (org admins; not your own: change that in the app's Settings). It must meet
        the password rules; pass it on to them yourself. They have to choose a new one when they next sign in, and until
        then the API refuses everything else, their tokens included (403 password_change_required). Signs them out
        everywhere, lets them sign in at once if wrong passwords had paused it, and is audited. Returns the person with
        mustChangePassword true and endedSessions."""
        return self.post(f"/users/{self._user(person)['id']}/password", {"password": password})

    def reset_user_mfa(self, person: str) -> dict:
        """Resets two-factor authentication for a user (org admins; audited). Returns the user with mfaEnabled false."""
        return self.delete(f"/users/{self._user(person)['id']}/mfa")

    def mfa_status(self) -> dict:
        """Returns the signed-in user's two-factor authentication status ({enabled, enabledAt, recoveryCodesRemaining})."""
        return self.get("/account/mfa")

    # ── Enterprise SSO / OIDC providers (org admins) ──────────────────────────

    def sso_providers(self) -> list:
        """Lists configured OIDC identity providers (org admins; secrets are never returned)."""
        return self.get("/settings/sso")

    def create_sso_provider(self, data: dict) -> dict:
        """Creates an OIDC identity provider (org admins; audited)."""
        return self.post("/settings/sso", data)

    def update_sso_provider(self, provider_id: str, data: dict) -> dict:
        """Updates an OIDC identity provider (org admins; audited)."""
        return self.put(f"/settings/sso/{provider_id}", data)

    def delete_sso_provider(self, provider_id: str) -> dict:
        """Deletes an OIDC identity provider (org admins; audited)."""
        return self.delete(f"/settings/sso/{provider_id}")

    # ── Data retention (org admins) ───────────────────────────────────────────

    def retention(self) -> dict:
        """How long the daily clean-up keeps each kind of record (org admins): {settings, defaults} map jobs (finished),
        webhookDeliveries, scheduledActions (finished), exports (their files), auditLog, entryHistory and notifications to days, null =
        forever; historyKeptVersions (each entry always keeps its latest versions); lastRun {at, removed: counts} or null."""
        return self.get("/settings/retention")

    def set_retention(self, settings: dict) -> dict:
        """Changes some periods (org admins; audited): settings maps kinds (see retention) to whole days from 1 to 3650,
        or None to keep forever; kinds left out keep theirs. An export past its period loses its file and shows as expired.
        Returns what retention returns."""
        if not settings:
            raise OpenCMSError(400, "Give at least one period to change")
        return self.put("/settings/retention", settings)

    # ── Your notifications ────────────────────────────────────────────────────

    def notifications(self, unread: bool = False) -> list:
        """Your newest notifications (at most 50), newest first: [{id, type (review_requested, approved, returned_to_draft,
        schedule_failed, added_to_project, added_to_team, mentioned), text, title, count (entries, more than 1 for a bulk action), read,
        createdAt, actor {id, name} or null, projectId, teamId, entryId (one entry) or null, entryIds}]. unread: only unread
        ones. Ones about projects you can no longer see are left out."""
        return self.get("/notifications", unread="true") if unread else self.get("/notifications")

    def unread_notifications(self) -> int:
        """How many of your notifications are unread."""
        return self.get("/notifications/count")["unread"]

    def read_notifications(self, ids: list | None = None, every: bool = False) -> dict:
        """Marks some of your notifications (their ids) or all of them as read. Returns {marked}."""
        if every:
            return self.post("/notifications/read", {"all": True})
        if not ids:
            raise OpenCMSError(400, "Give the ids of the notifications to mark as read, or --all")
        return self.post("/notifications/read", {"ids": list(ids)})

    # ── Your sessions (where you're signed in) ────────────────────────────────

    def sessions(self) -> list:
        """Where you're signed in, newest first: [{id, device (e.g. "Chrome on Windows"), ip, current, createdAt, lastSeenAt,
        expiresAt}]. Through a token none is current: a token isn't a session."""
        return self.get("/account/sessions")

    def end_session(self, session: str) -> dict:
        """Signs you out of one browser: session is its id or its device name when only one session has it."""
        found = [s for s in self.sessions() if session in (s["id"], s["device"])]
        if len(found) != 1:
            raise OpenCMSError(404, f'No session "{session}"' if not found else f'More than one session is "{session}": use its id')
        self.delete(f"/account/sessions/{found[0]['id']}")
        return {"ended": 1, "id": found[0]["id"], "device": found[0]["device"]}

    def end_other_sessions(self) -> dict:
        """Signs you out of every browser (through a token, every session: none is this one). Tokens keep working. {ended}."""
        return self.delete("/account/sessions?others=true")

    # ── Delivery: environments, tokens, webhooks, types ───────────────────────

    def environments(self, pid: str) -> list:
        """[{uid, name, publishedCount, createdAt}]: where entries can be published."""
        return self.get(f"/projects/{pid}/environments")

    def create_environment(self, pid: str, uid: str, name: str, base_url: str | None = None) -> dict:
        """A new environment (environments.manage): uid like preview (lowercase letters, numbers, hyphens), name like Preview, optional base_url."""
        body: dict = {"uid": uid, "name": name}
        if base_url is not None:
            body["baseUrl"] = base_url
        return self.post(f"/projects/{pid}/environments", body)

    def rename_environment(self, pid: str, uid: str, name: str) -> dict:
        return self.patch(f"/projects/{pid}/environments/{uid}", {"name": name})

    def update_environment(self, pid: str, uid: str, name: str | None = None, base_url: str | None = None, clear_base_url: bool = False) -> dict:
        """Update an environment's name and/or Site URL (baseUrl)."""
        body: dict = {}
        if name is not None:
            body["name"] = name
        if clear_base_url:
            body["baseUrl"] = None
        elif base_url is not None:
            body["baseUrl"] = base_url
        return self.patch(f"/projects/{pid}/environments/{uid}", body)

    def delete_environment(self, pid: str, uid: str, confirm: str | None = None) -> dict:
        """Deletes an environment, which unpublishes everything in it and revokes its delivery tokens (websites using it
        stop getting content). Two steps: without confirm, only says what would go; with confirm (its uid, once the user
        agrees), deletes it."""
        env = next((e for e in self.environments(pid) if e["uid"] == uid), None)
        if not env:
            raise OpenCMSError(404, f'No environment "{uid}"')
        tokens = [t for t in self.delivery_tokens(pid) if t["environment"] == uid]
        if confirm is None:
            return {"deleted": False, "environment": env, "publishedEntries": env["publishedCount"], "deliveryTokens": len(tokens),
                    "next": f'Nothing was deleted. Deleting {env["name"]} unpublishes its {env["publishedCount"]} entries and revokes its '
                            f'{len(tokens)} delivery tokens. Show this to the user; to delete it, confirm with its uid "{uid}".'}
        if confirm != uid:
            raise OpenCMSError(400, f'To delete {env["name"]}, confirm with its uid "{uid}"')
        self.delete(f"/projects/{pid}/environments/{uid}")
        return {"deleted": True, "environment": env, "publishedEntries": env["publishedCount"], "deliveryTokens": len(tokens)}

    def delivery_tokens(self, pid: str) -> list:
        """[{id, name, environment, display, createdBy, createdAt, expiresAt?, lastUsedAt?}]: the tokens websites read
        published content with (display: the token's first characters only)."""
        return self.get(f"/projects/{pid}/tokens")

    def create_delivery_token(self, pid: str, name: str, environment: str = "production", expires_at: str | None = None, preview: bool = False) -> dict:
        """A Delivery API (gdt_…) or Preview API (gpt_…) token for one environment (tokens.manage). The response's token is
        shown only this once: create one only when the user asks, give it to them, and don't repeat it elsewhere."""
        body: dict = {"name": name, "environment": environment}
        if preview:
            body["preview"] = True
        if expires_at:
            body["expiresAt"] = expires_at
        return self.post(f"/projects/{pid}/tokens", body)

    def revoke_delivery_token(self, pid: str, ref: str) -> dict:
        """Revokes a delivery token (id or name) at once: websites using it stop getting content."""
        found = [t for t in self.delivery_tokens(pid) if ref in (t["id"], t["name"])]
        if len(found) != 1:
            raise OpenCMSError(404, f'No delivery token "{ref}"' if not found else f'More than one delivery token is "{ref}": use its id')
        self.delete(f"/projects/{pid}/tokens/{found[0]['id']}")
        return {"revoked": found[0]["id"], "name": found[0]["name"]}

    def _delivery_request(self, method: str, path: str, delivery_token: str, body: dict | None = None) -> dict:
        url = f"{self.url}{path}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Authorization": f"Bearer {delivery_token}", "Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", errors="replace")
            try:
                parsed = json.loads(raw)
                raise OpenCMSError(e.code, parsed.get("error") or raw, parsed.get("details"))
            except json.JSONDecodeError:
                raise OpenCMSError(e.code, raw)

    def delivery_entries(self, delivery_token: str, content_type: str, q: str | None = None, only: str | None = None,
                         except_fields: str | None = None, locale: str | None = None, limit: int = 25, preview: bool = False) -> dict:
        """Queries published entries via /v1/delivery (or drafts via /v1/preview) with optional ?q=, ?only=, ?except=."""
        params: dict[str, str] = {"limit": str(limit)}
        if q: params["q"] = q
        if only: params["only"] = only
        if except_fields: params["except"] = except_fields
        if locale: params["locale"] = locale
        base = "/v1/preview" if preview else "/v1/delivery"
        return self._delivery_request("GET", f"{base}/content-types/{urllib.parse.quote(content_type)}/entries?{urllib.parse.urlencode(params)}", delivery_token)

    def delivery_sync(self, delivery_token: str, initial: bool = False, sync_token: str | None = None,
                      next_page_token: str | None = None, content_type: str | None = None, limit: int = 100) -> dict:
        """Paginated initial sync (?initial=true) or incremental delta sync (?syncToken=) from /v1/delivery/sync."""
        params: dict[str, str] = {"limit": str(limit)}
        if initial: params["initial"] = "true"
        if sync_token: params["syncToken"] = sync_token
        if next_page_token: params["nextPageToken"] = next_page_token
        if content_type: params["contentType"] = content_type
        return self._delivery_request("GET", f"/v1/delivery/sync?{urllib.parse.urlencode(params)}", delivery_token)

    def delivery_graphql(self, delivery_token: str, query: str, variables: dict | None = None, preview: bool = False) -> dict:
        """Runs a GraphQL query against /v1/delivery/graphql (or /v1/preview/graphql)."""
        base = "/v1/preview" if preview else "/v1/delivery"
        payload: dict = {"query": query}
        if variables is not None: payload["variables"] = variables
        return self._delivery_request("POST", f"{base}/graphql", delivery_token, payload)

    def webhooks(self, pid: str) -> list:
        """[{id, name, url, events, environments, enabled}]: URLs OpenCMS POSTs signed events to."""
        return self.get(f"/projects/{pid}/webhooks")

    def _webhook(self, pid: str, ref: str) -> dict:
        found = [w for w in self.webhooks(pid) if ref in (w["id"], w["name"])]
        if len(found) != 1:
            raise OpenCMSError(404, f'No webhook "{ref}"' if not found else f'More than one webhook is "{ref}": use its id')
        return found[0]

    def create_webhook(self, pid: str, name: str, url: str, events: list[str], environments: list[str] | None = None,
                       enabled: bool = True, content_types: list[str] | None = None, headers: dict[str, str] | None = None) -> dict:
        """A webhook (webhooks.manage): url (public https), events (entry.published, entry.unpublished, entry.deleted,
        entry.workflow_changed, export.completed, asset.uploaded, asset.updated, asset.deleted, release.released),
        environments (only their publishes/releases; default all), content_types (only these entry.* types; default all),
        headers (custom HTTP headers sent on every delivery; sensitive values are masked on read). The response's secret,
        for checking signatures, is shown only this once: create one only when the user asks, and give it to them."""
        return self.post(f"/projects/{pid}/webhooks", {
            "name": name, "url": url, "events": events, "environments": environments or [],
            "contentTypes": content_types or [], "headers": headers or {}, "enabled": enabled,
        })

    def update_webhook(self, pid: str, ref: str, changes: dict) -> dict:
        """Changes a webhook: any of name, url, events, environments, contentTypes, headers, enabled."""
        cur = self._webhook(pid, ref)
        body = {k: cur[k] for k in ("name", "url", "events", "environments", "contentTypes", "headers", "enabled") if k in cur}
        body.update(changes)
        return self.put(f"/projects/{pid}/webhooks/{cur['id']}", body)

    def rotate_webhook_secret(self, pid: str, ref: str) -> dict:
        """A new signing secret (the old one stops working); shown only this once, like a new webhook's."""
        return self.post(f"/projects/{pid}/webhooks/{self._webhook(pid, ref)['id']}/rotate-secret")

    def delete_webhook(self, pid: str, ref: str) -> dict:
        w = self._webhook(pid, ref)
        self.delete(f"/projects/{pid}/webhooks/{w['id']}")
        return {"deleted": w["id"], "name": w["name"]}

    def test_webhook(self, pid: str, ref: str) -> dict:
        """Sends a test event (ping) now; see webhook_deliveries for how it went."""
        return self.post(f"/projects/{pid}/webhooks/{self._webhook(pid, ref)['id']}/test")

    def notification_channels(self, pid: str) -> list:
        """[{id, name, type, webhookUrl, events, enabled}]: Slack / Microsoft Teams outbound notification channels."""
        return self.get(f"/projects/{pid}/notification-channels")

    def _notification_channel(self, pid: str, ref: str) -> dict:
        found = [c for c in self.notification_channels(pid) if ref in (c["id"], c["name"])]
        if len(found) != 1:
            raise OpenCMSError(404, f'No notification channel "{ref}"' if not found else f'More than one channel is "{ref}": use its id')
        return found[0]

    def create_notification_channel(self, pid: str, name: str, channel_type: str, webhook_url: str,
                                    events: list[str], enabled: bool = True) -> dict:
        """Creates a Slack or Microsoft Teams outbound notification channel (webhooks.manage or settings.manage)."""
        return self.post(f"/projects/{pid}/notification-channels", {
            "name": name, "type": channel_type, "webhookUrl": webhook_url, "events": events, "enabled": enabled,
        })

    def update_notification_channel(self, pid: str, ref: str, changes: dict) -> dict:
        """Updates a notification channel: any of name, type, webhookUrl, events, enabled."""
        cur = self._notification_channel(pid, ref)
        return self.patch(f"/projects/{pid}/notification-channels/{cur['id']}", changes)

    def test_notification_channel(self, pid: str, ref: str) -> dict:
        """Sends a test message to a Slack or Microsoft Teams notification channel."""
        cur = self._notification_channel(pid, ref)
        return self.post(f"/projects/{pid}/notification-channels/{cur['id']}/test")

    def delete_notification_channel(self, pid: str, ref: str) -> dict:
        """Deletes a notification channel."""
        cur = self._notification_channel(pid, ref)
        self.delete(f"/projects/{pid}/notification-channels/{cur['id']}")
        return {"deleted": cur["id"], "name": cur["name"]}

    def webhook_deliveries(self, pid: str, ref: str) -> list:
        """The webhook's recent deliveries, newest first: [{id, event, status, attempts, responseStatus?, error?, ...}]."""
        return self.get(f"/projects/{pid}/webhooks/{self._webhook(pid, ref)['id']}/deliveries")

    def retry_webhook_delivery(self, pid: str, ref: str, delivery_id: str) -> dict:
        """Re-queues a past webhook delivery with its original event and payload."""
        return self.post(f"/projects/{pid}/webhooks/{self._webhook(pid, ref)['id']}/deliveries/{delivery_id}/retry")

    def types(self, pid: str, out: str | Path | None = None) -> dict:
        """Saves the TypeScript types of what the Delivery API returns for this project's content (a .ts file)."""
        headers: dict = {}
        data = self.request("GET", f"/projects/{pid}/types", raw=True, response_headers=headers)
        m = re.search(r'filename="?([^";]+)"?', headers.get("content-disposition", ""))
        name = m.group(1) if m else "opencms-types.ts"
        path = Path(out) if out else Path(name)
        if path.is_dir():
            path = path / name
        path.write_bytes(data)
        return {"path": str(path.resolve()), "filename": path.name, "size": len(data)}

    # ── Languages ─────────────────────────────────────────────────────────────

    def languages(self, pid: str) -> dict:
        """{defaultLocale, locales: [{code, name, fallback?}]}: the project's languages. The default one is fixed (entries'
        main values are in it); the others are translations, each falling back to another, then to the default."""
        p = self.get(f"/projects/{pid}")
        return {"defaultLocale": p["defaultLocale"], "locales": p["locales"]}

    def _save_languages(self, pid: str, locales: list[dict]) -> dict:
        p = self.put(f"/projects/{pid}/locales", {"locales": locales})
        return {"defaultLocale": p["defaultLocale"], "locales": p["locales"]}

    def add_language(self, pid: str, code: str, name: str, fallback: str | None = None) -> dict:
        """Adds a language (code such as fr-fr, name such as French), optionally falling back to another of the project's
        languages (settings.manage). Returns the languages."""
        current = self.languages(pid)["locales"]
        if any(l["code"] == code.lower() for l in current):
            raise OpenCMSError(409, f'The project already has the language "{code}"')
        return self._save_languages(pid, [*current, {"code": code, "name": name, **({"fallback": fallback} if fallback else {})}])

    def update_language(self, pid: str, code: str, name: str | None = None, fallback: Any = ...) -> dict:
        """Renames a language or changes what it falls back to (fallback None: straight to the default language)."""
        current = self.languages(pid)["locales"]
        if not any(l["code"] == code.lower() for l in current):
            raise OpenCMSError(404, f'The project has no language "{code}"')
        out = []
        for l in current:
            if l["code"] == code.lower():
                l = {**l, **({"name": name} if name is not None else {})}
                if fallback is not ...:
                    l.pop("fallback", None)
                    if fallback:
                        l["fallback"] = fallback
            out.append(l)
        return self._save_languages(pid, out)

    def remove_language(self, pid: str, code: str, confirm: str | None = None) -> dict:
        """Removes a language, which deletes its translations of every entry, published ones too (can't be undone). Two
        steps: without confirm, only says what would go; with confirm (the language's code, which the user has agreed to),
        removes it. The default language can't be removed."""
        langs = self.languages(pid)
        lang = next((l for l in langs["locales"] if l["code"] == code.lower()), None)
        if not lang:
            raise OpenCMSError(404, f'The project has no language "{code}"')
        if lang["code"] == langs["defaultLocale"]:
            raise OpenCMSError(400, "The default language can't be removed")
        if confirm is None:
            return {"removed": False, "language": lang,
                    "next": f'Nothing was removed. Removing {lang["name"]} deletes its translations of every entry, published ones '
                            f'too. Show this to the user; to remove it, confirm with its code "{lang["code"]}".'}
        if confirm.lower() != lang["code"]:
            raise OpenCMSError(400, f'To remove {lang["name"]}, confirm with its code "{lang["code"]}"')
        return {"removed": True, "language": lang, **self._save_languages(pid, [l for l in langs["locales"] if l["code"] != lang["code"]])}

    def roles(self, pid: str) -> dict:
        """{permissionsVersion, maxCustomRoles, roles: [{role, name, custom, customizable, members, defaults, effective,
        contentTypes}]}: the default roles, then the project's custom roles. effective is what the role may do; defaults the
        default role's own set (null for a custom role); contentTypes the content types its entry permissions are limited to
        (null: all; []: none, so entries are read only). The owner role's effective set lists every permission key."""
        return self.get(f"/projects/{pid}/roles")

    def find_role(self, pid: str, ref: str, roles: dict | None = None) -> dict:
        """A role by key (editor, custom:…) or name ("Legal reviewer"), with the project's permissionsVersion."""
        data = roles or self.roles(pid)
        for r in data["roles"]:
            if ref == r["role"] or ref.strip().lower() == r["name"].lower():
                return {**r, "permissionsVersion": data["permissionsVersion"]}
        raise OpenCMSError(404, f'No role "{ref}" in this project: one of {", ".join(r["name"] for r in data["roles"])}')

    def _save_role(self, pid: str, r: dict, permissions: list[str], content_types: Any = ...) -> dict:
        body: dict = {"permissions": sorted(set(permissions)), "permissionsVersion": r["permissionsVersion"]}
        if content_types is not ...:
            body["contentTypes"] = content_types
        return self.find_role(pid, r["role"], self.put(f"/projects/{pid}/roles/{r['role']}", body))

    def set_role_permissions(self, pid: str, role: str, grant: list[str] | None = None, revoke: list[str] | None = None,
                             permissions: list[str] | None = None, reset: bool = False) -> dict:
        """Changes what a role may do (owners; not the owner role, never owner-only permissions): grant and revoke permission
        keys, or give the whole set (permissions), or go back to a default role's defaults (reset). Members get it at once.
        Returns the role."""
        r = self.find_role(pid, role)
        if reset:
            if r["defaults"] is None:
                raise OpenCMSError(400, f'"{r["name"]}" is a custom role: it has no defaults to go back to')
            perms = r["defaults"]
        elif permissions is not None:
            perms = permissions
        else:
            perms = (set(r["effective"]) | set(grant or [])) - set(revoke or [])
        return self._save_role(pid, r, list(perms))

    def limit_role(self, pid: str, role: str, content_types: list[str] | None) -> dict:
        """Limits a role's entry permissions (create, edit, delete, review, publish) to some content types (uids); entries of
        the others stay readable and exportable. None lifts the limit; [] makes its entries read only everywhere (owners)."""
        r = self.find_role(pid, role)
        return self._save_role(pid, r, r["effective"], content_types)

    def create_role(self, pid: str, name: str, from_role: str = "contributor") -> dict:
        """A custom role (owners), starting as a copy of another role's permissions and content type limit (never owner-only
        permissions). Returns the new role; members get it with set_project_role."""
        r = self.find_role(pid, from_role)
        data = self.post(f"/projects/{pid}/roles", {"name": name, "from": r["role"], "permissionsVersion": r["permissionsVersion"]})
        return self.find_role(pid, name, data)

    def rename_role(self, pid: str, role: str, name: str) -> dict:
        """Renames a custom role; its key, and who holds it, stay the same."""
        r = self.find_role(pid, role)
        return self.find_role(pid, r["role"], self.patch(f"/projects/{pid}/roles/{r['role']}", {"name": name, "permissionsVersion": r["permissionsVersion"]}))

    def delete_role(self, pid: str, role: str) -> dict:
        """Deletes a custom role. Refused (409 role_in_use) while members hold it: give them another role first."""
        r = self.find_role(pid, role)
        self.request("DELETE", f"/projects/{pid}/roles/{r['role']}", query={"permissionsVersion": r["permissionsVersion"]})
        return {"deleted": r["role"], "name": r["name"]}

    def team_deletion(self, tid: str) -> dict:
        """What deleting the team would delete: {team, projects, members, entries, contentTypes, ...} (team owners)."""
        return self.get(f"/teams/{tid}/deletion")

    def delete_team(self, tid: str, confirm: str | None = None) -> dict:
        """Deletes a team and everything in it: its projects with all their content and files, its library and sections
        (team owners, and org admins; can't be undone). Two steps: without confirm, only returns what would be deleted; with confirm (the
        team's slug, which the user has typed or agreed to after seeing that summary), deletes it."""
        summary = self.team_deletion(tid)
        if confirm is None:
            return {"deleted": False, **summary,
                    "next": f'Nothing was deleted. Show this to the user; to delete, confirm with the team\'s slug "{summary["team"]["slug"]}".'}
        self.request("DELETE", f"/teams/{tid}", {"confirm": confirm})
        return {"deleted": True, "team": summary["team"], "projects": summary["projects"]}

    def sections(self, tid: str) -> list:
        return self.get(f"/teams/{tid}/sections")

    def section(self, tid: str, uid: str) -> dict:
        return self.get(f"/teams/{tid}/sections/{uid}")

    def create_section(self, tid: str, definition: dict, acknowledge: bool = False) -> dict:
        """A new section {title, uid?, description?, titleField?, fields?} (team admins)."""
        return self.post(f"/teams/{tid}/sections", {**definition, **({"acknowledgeBreakingChanges": True} if acknowledge else {})})

    def update_section(self, tid: str, uid: str, changes: dict, acknowledge: bool = False) -> dict:
        """Saves changes over the current version (title, description, titleField, fields). Updates every flexible content type."""
        cur = self.section(tid, uid)
        body = {k: cur.get(k) for k in ("title", "description", "titleField", "fields")}
        body.update(changes)
        body["version"] = cur["version"]
        if acknowledge:
            body["acknowledgeBreakingChanges"] = True
        return self.put(f"/teams/{tid}/sections/{uid}", body)

    def delete_section(self, tid: str, uid: str, acknowledge: bool = False) -> dict:
        self.request("DELETE", f"/teams/{tid}/sections/{uid}", query={"acknowledgeBreakingChanges": "true"} if acknowledge else None)
        return {"deleted": uid}

    def add_page(self, pid: str, eid: str, section: str, values: dict | None = None, position: int | None = None) -> dict:
        """Adds a page (one of the team's sections) to a flexible document's entry and saves it."""
        cur = self.entry(pid, eid)
        ct = cur["contentType"]
        field = next((f for f in ct["schema"] if f.get("type") == "blocks" and f.get("library")), None)
        if not field:
            raise OpenCMSError(400, f'"{ct["title"]}" isn\'t a flexible document: no blocks field of it uses the team\'s sections')
        if not any(b["uid"] == section for b in field["blocks"]):
            raise OpenCMSError(400, f'No section "{section}". The team\'s sections are: {", ".join(b["uid"] for b in field["blocks"]) or "none"}')
        pages = list(cur["fields"].get(field["uid"]) or [])
        pages.insert(len(pages) if position is None else position, {**(values or {}), "_block": section})
        return self.put(f"/projects/{pid}/entries/{eid}", {"fields": {**cur["fields"], field["uid"]: pages}, "version": cur["version"]})

    def content_type_from_entry(self, pid: str, eid: str, title: str, uid: str | None = None, copy_entry: bool = True) -> dict:
        """A fixed content type shaped like a flexible document's entry: its fixed fields, then one group and form
        step per page; and unless copy_entry=False a draft copy of the entry in it. The entry stays as it is.
        Returns {contentType, entry: {id, title} | None, skippedPages}."""
        body = {"title": title, "copyEntry": copy_entry, **({"uid": uid} if uid else {})}
        return self.post(f"/projects/{pid}/entries/{eid}/content-type", body)

    # ── Team library files (between installations) ────────────────────────────

    def export_library(self, tid: str, out: str | Path | None = None, ids: list[str] | None = None, sections: list[str] | None = None) -> dict:
        """Saves the team's library and sections (or only `ids` of library items / `sections` uids) as a file
        to import into a team elsewhere. out: a file or folder (default: the app's file name, here)."""
        query = {"ids": ",".join(ids) if ids is not None else None, "sections": ",".join(sections) if sections is not None else None}
        data = self.request("GET", f"/teams/{tid}/library/export", query=query, raw=True)
        file = json.loads(data)
        team = next((t for t in self.teams() if t["id"] == tid), {"slug": "team"})
        filename = f'{team.get("slug") or "team"}-library-{file["exportedAt"][:10]}.json'
        path = Path(out) if out else Path(filename)
        if path.is_dir():
            path = path / filename
        path.write_bytes(data)
        return {"path": str(path.resolve()), "items": [f'{i["kind"]}:{i["uid"]}' for i in file["items"]]}

    def import_library(self, tid: str, file: str | Path, preview: bool = False, only: list[str] | None = None, acknowledge: bool = False) -> dict:
        """Imports a library file (team admins): adds new items and replaces changed ones; preview=True only says
        what it would do. only: the items to import, as "kind:uid". Sections that would change existing pages
        are refused (409 breaking_changes) until acknowledge=True."""
        data = json.loads(Path(file).read_text(encoding="utf-8"))
        if only is not None:
            missing = [k for k in only if not any(f'{i.get("kind")}:{i.get("uid")}' == k for i in data.get("items", []))]
            if missing:
                raise OpenCMSError(400, f'Not in the file: {", ".join(missing)}')
            data = {**data, "items": [i for i in data.get("items", []) if f'{i.get("kind")}:{i.get("uid")}' in only]}
        body = json.dumps(data).encode()
        path = f"/teams/{tid}/library/import" + ("/preview" if preview else "")
        return self.request("POST", path, data=body, content_type="text/plain; charset=utf-8",
                            query={"acknowledgeBreakingChanges": "true"} if acknowledge and not preview else None)

    def move_field(self, pid: str, content_type: str, field: str, into: str = "", after: str | None = None, acknowledge: bool = False,
                   global_field: bool = False) -> dict:
        """Moves a field (its uid path, e.g. "phase" or "contacts.email"; through blocks, "sections.hero.heading")
        into a group (`into`, a path; "" for the top level), after the field `after` there (default: last).
        Every entry's values move with it, also its history and published copies. Moving out of a list
        (a multiple group) moves only its first item's value: that needs acknowledge=True. With
        global_field=True, `content_type` is a global field's uid: the move is inside it, and the values
        move in every content type using it, wherever they do."""
        cur = self.get(f"/projects/{pid}/global-fields/{content_type}") if global_field else self.content_type(pid, content_type)
        schema, moves = moved_in_schema(cur["schema"], field, into, after, content_type)
        update = self.update_global_field if global_field else self.update_content_type
        return update(pid, content_type, {"schema": schema, "moves": moves}, acknowledge)

    def move_section_field(self, tid: str, section: str, field: str, into: str = "", after: str | None = None, acknowledge: bool = False) -> dict:
        """Moves a field inside one of the team's sections (paths as for move_field, from the section's fields);
        its values move along in that section's pages, in the entries of every flexible content type of the
        team's projects (team admins)."""
        cur = self.section(tid, section)
        fields, moves = moved_in_schema(cur["fields"], field, into, after, section)
        return self.update_section(tid, section, {"fields": fields, "moves": moves}, acknowledge)

    def copy_field(self, pid: str, source: str, field: str, to: str | None = None, to_pid: str | None = None, into: str = "",
                   after: str | None = None, acknowledge: bool = False) -> dict:
        """Copies a field with everything in it (a group's fields, a blocks field's block types), as the builder's Copy and
        Paste do. source and to name a schema: a content type's uid, "global:<uid>" for a global field, "block:<uid>" for a
        reusable block or "section:<uid>" for one of the project's team's sections; `to` defaults to the source, to_pid to the project. field is a uid path
        (contacts.email; through blocks, sections.hero is a block type and sections.hero.heading a field of it); into is
        the list it goes in ("" the top level, a group's path, or a blocks field's path to paste a group or block type as
        a block type); after, the uid there to put it after (default: last). A taken uid gets a new one, a taken name
        " (copy)". Adding a required field to a content type with entries needs acknowledge=True."""
        src = self._schema_doc(pid, source)
        dst = src if to in (None, source) and to_pid in (None, pid) else self._schema_doc(to_pid or pid, to or source)
        chain = [x for x in field.split(".") if x]
        items, parent = list_at(src["schema"], chain[:-1])
        f = next((x for x in items or [] if x.get("uid") == chain[-1]), None) if chain else None
        if f is None:
            raise OpenCMSError(400, f'There\'s no field "{field}" in {src["name"]}')
        schema = copy.deepcopy(dst["schema"])
        target_chain = [x for x in into.split(".") if x]
        targets, target = list_at(schema, target_chain)
        if targets is None:
            raise OpenCMSError(400, f'"{into}" isn\'t a group or modular blocks field of {dst["name"]}')
        problem = paste_problem(schema, f, target_chain, dst["kind"])
        if problem:
            raise OpenCMSError(400, f'Can\'t paste "{field}" into {into or "the top level"} of {dst["name"]}: {problem}')
        at = len(targets) if after is None else next((i + 1 for i, x in enumerate(targets) if x.get("uid") == after), None)
        if at is None:
            raise OpenCMSError(400, f'There\'s no field "{after}" in "{into or "the top level"}"')
        pasted = pasted_field(targets, f, bool(target_chain), dst["kind"], into_blocks=bool(target) and target["type"] == "blocks")
        targets.insert(at, pasted)
        changes: dict = {dst["key"]: schema}
        # A top-level field put after another joins that one's form step (the server puts unplaced ones in the last).
        layout = dst["doc"].get("formLayout")
        if dst["kind"] == "content-type" and not target_chain and after is not None and layout:
            changes["formLayout"] = {**layout, "steps": [{**st, "fields": [u for x in st["fields"] for u in ([x, pasted["uid"]] if x == after else [x])]}
                                                        for st in layout["steps"]]}
        saved = dst["save"](changes, acknowledge)
        return {"field": ".".join(target_chain + [pasted["uid"]]), "displayName": pasted["displayName"], "type": pasted["type"],
                "into": dst["name"], "version": saved.get("version")}

    def markdown_field(self, pid: str, schema_ref: str, field: str, markdown: bool = True) -> dict:
        """Lets a single-line or multi-line text field hold Markdown (markdown=False: plain text again). schema_ref names
        the schema as for copy_field (a content type's uid, global:<uid>, block:<uid> or section:<uid>); field is a uid path (contacts.name,
        through blocks pages.quote.text). Forms then offer a Markdown preview, and documents print it formatted where the
        template prints formatted text (the default template, a richText block), as plain text in {{placeholders}}. Not for
        a field with a format (email, URL…), a list of values or the title field: the save is refused (400, invalid_schema)."""
        doc = self._schema_doc(pid, schema_ref)
        schema = copy.deepcopy(doc["schema"])
        chain = [x for x in field.split(".") if x]
        items, _ = list_at(schema, chain[:-1])
        f = next((x for x in items or [] if x.get("uid") == chain[-1]), None) if chain else None
        if f is None or f.get("type") not in ("text", "multiline"):
            raise OpenCMSError(400, f'"{field}" isn\'t a single-line or multi-line text field of {doc["name"]}')
        options = {k: v for k, v in (f.get("options") or {}).items() if k != "markdown"}
        if markdown:
            options["markdown"] = True
        if options:
            f["options"] = options
        else:
            f.pop("options", None)
        return doc["save"]({doc["key"]: schema}, False)

    def _schema_doc(self, pid: str, ref: str) -> dict:
        """A content type, global field ("global:<uid>"), reusable block ("block:<uid>") or section of the project's team
        ("section:<uid>"): its fields and how to save them."""
        kind, _, uid = ref.rpartition(":")
        if kind == "global":
            doc = self.get(f"/projects/{pid}/global-fields/{uid}")
            return {"kind": "global-field", "name": f'global field "{uid}"', "doc": doc, "schema": doc["schema"], "key": "schema",
                    "save": lambda changes, ack: self.update_global_field(pid, uid, changes, ack)}
        if kind == "block":
            doc = self.reusable_block(pid, uid)
            return {"kind": "reusable-block", "name": f'reusable block "{uid}"', "doc": doc, "schema": doc["fields"], "key": "fields",
                    "save": lambda changes, ack: self.update_reusable_block(pid, uid, changes)}
        if kind == "section":
            tid = self.find_project(pid)["team"]["id"]
            doc = self.section(tid, uid)
            return {"kind": "section", "name": f'section "{uid}"', "doc": doc, "schema": doc["fields"], "key": "fields",
                    "save": lambda changes, ack: self.update_section(tid, uid, changes, ack)}
        if kind:
            raise OpenCMSError(400, f'"{ref}": use a content type\'s uid, global:<uid>, block:<uid> or section:<uid>')
        doc = self.content_type(pid, uid)
        return {"kind": "content-type", "name": f'content type "{uid}"', "doc": doc, "schema": doc["schema"], "key": "schema",
                "save": lambda changes, ack: self.update_content_type(pid, uid, changes, ack)}

    def unique_field(self, pid: str, content_type: str, field: str, unique: bool = True) -> dict:
        """Makes a top-level single-line text or number field of a content type unique (unique=False: not any more): no two
        entries may then hold the same value (text compared without case or surrounding spaces; empty values don't count;
        entries in the Trash don't hold theirs). Refused while entries share a value (409, duplicate_values, listing them:
        change those first), and for lists, translatable or Markdown text (400, invalid_schema)."""
        cur = self.content_type(pid, content_type)
        schema = copy.deepcopy(cur["schema"])
        f = next((x for x in schema if x.get("uid") == field), None)
        if f is None or f.get("type") not in ("text", "number"):
            raise OpenCMSError(400, f'"{field}" isn\'t a top-level single-line text or number field of content type "{content_type}"')
        if unique:
            f["unique"] = True
        else:
            f.pop("unique", None)
        return self.update_content_type(pid, content_type, {"schema": schema})

    def auto_id_field(self, pid: str, content_type: str, field: str, prefix: str, digits: int = 1, start: int = 1,
                      recount: str = "manual", parent: bool = False, children: bool = False, acknowledge: bool = False) -> dict:
        """Numbers the items of a list of groups (a top-level group with multiple items) automatically: each item gets
        an ID made of the prefix and its number, padded with zeros to `digits` ("CAD-007"), from `start` on. The list
        gets an Auto ID field named "ID" (uid id), its options replaced if it has one already; parent=True also adds a
        Parent ID field (another item's ID, or none) after it and children=True a Child IDs field (worked out from the
        others, never sent) after the Parent ID. recount: "manual" keeps the IDs items have (default), "automatic"
        closes the gaps when an item is removed. Changing the prefix, digits or start of a list that has items rewrites their IDs: refused (409
        breaking_changes) until acknowledge=True. The prefix may hold letters, digits, spaces and - _ . / : only, at
        most 30 characters (400 invalid_schema)."""
        cur = self.content_type(pid, content_type)
        schema = copy.deepcopy(cur["schema"])
        f = next((x for x in schema if x.get("uid") == field), None)
        if f is None or f.get("type") != "group" or not f.get("multiple"):
            raise OpenCMSError(400, f'"{field}" isn\'t a list of groups of content type "{content_type}"')
        fields = f["fields"]
        options = {"prefix": prefix, "digits": digits, "start": start, "recount": "on_remove" if recount == "automatic" else "manual"}
        auto = next((x for x in fields if x.get("type") == "auto_id"), None)
        if auto:
            auto["options"] = options
        else:
            taken = [x.get("uid") for x in fields]
            auto = {"uid": "id" if "id" not in taken else unique_uid("auto_id", taken), "displayName": "ID", "type": "auto_id", "options": options}
            fields.insert(0, auto)
        # A new Parent ID goes right after the ID; new Child IDs right after the Parent ID, or the ID if there's none.
        for wanted, uid, name, kind in ((parent, "parent", "Parent ID", "parent_id"), (children, "children", "Child IDs", "child_ids")):
            if not wanted or any(x.get("type") == kind for x in fields):
                continue
            after = next((x for x in fields if x.get("type") == "parent_id"), auto) if kind == "child_ids" else auto
            fields.insert(fields.index(after) + 1, {"uid": uid if not any(x.get("uid") == uid for x in fields) else unique_uid(kind, [x.get("uid") for x in fields]),
                                                    "displayName": name, "type": kind})
        return self.update_content_type(pid, content_type, {"schema": schema}, acknowledge)

    def print_as_table(self, pid: str, content_type: str, field: str, table: bool = True) -> dict:
        """Shows a group field (uid, or group.uid inside a group) as a table in generated Word and PDF
        documents (table=False: as headings and values again). The entry form doesn't change."""
        cur = self.content_type(pid, content_type)
        schema = json.loads(json.dumps(cur["schema"]))
        f = find_field(schema, field)
        if not f or f.get("type") not in ("group", "global_field"):
            raise OpenCMSError(400, f'"{field}" isn\'t a group or global field of {content_type}')
        if table:
            f["printAs"] = "table"
        else:
            f.pop("printAs", None)
        return self.update_content_type(pid, content_type, {"schema": schema})

    # ── Entries ───────────────────────────────────────────────────────────────

    def entries(self, pid: str, content_type: str | None = None, q: str | None = None, limit: int = 100, offset: int = 0,
                sort: str | None = None, publish_status: str | None = None, environment: str | None = None) -> dict:
        """{items, total}: q finds words in titles and text fields; sort (updated_desc, updated_asc, title_asc,
        title_desc, created_desc, created_asc); publish_status (published, unpublished, stale)."""
        return self.get(f"/projects/{pid}/entries", contentType=content_type, q=q, limit=limit, offset=offset,
                        sort=sort, publishStatus=publish_status, environment=environment)

    def entry(self, pid: str, eid: str) -> dict:
        return self.get(f"/projects/{pid}/entries/{eid}")

    def create_entry(self, pid: str, content_type: str, fields: dict) -> dict:
        return self.post(f"/projects/{pid}/entries", {"contentType": content_type, "fields": fields})

    def update_entry(self, pid: str, eid: str, fields: dict, merge: bool = True) -> dict:
        """Saves field values over the current version; merge=True keeps fields not given."""
        cur = self.entry(pid, eid)
        values = {**cur["fields"], **fields} if merge else fields
        return self.put(f"/projects/{pid}/entries/{eid}", {"fields": values, "version": cur["version"]})

    def recount_ids(self, pid: str, eid: str, field: str, mode: str = "gaps") -> dict:
        """Numbers a list of groups with an Auto ID again (an edit of the entry, as the list's "Recount IDs" does):
        mode "gaps" closes the gaps between the items' numbers, keeping their order (CAD-2, CAD-5 → CAD-1, CAD-2);
        "order" numbers them by their place in the list (CAD-1, CAD-2, CAD-3…). Parent IDs follow their items, Child
        IDs are worked out again. Needs the right to edit the entry (403), and the entry's version (409
        stale_version). Returns {entry, version, field, mode, ids}."""
        if mode not in ("gaps", "order"):
            raise OpenCMSError(400, "mode must be gaps or order")
        cur = self.entry(pid, eid)
        id_uid = auto_id_uid(cur["contentType"]["schema"], field)
        if id_uid is None:
            raise OpenCMSError(400, f'"{field}" isn\'t a list of groups with an Auto ID in content type "{cur["contentType"]["uid"]}"')
        saved = self.post(f"/projects/{pid}/entries/{eid}/recount-ids", {"field": field, "mode": mode, "version": cur["version"]})
        items = get_path(saved["fields"], field) or []
        return {"entry": eid, "version": saved["version"], "field": field, "mode": mode,
                "ids": [x.get(id_uid) for x in items if isinstance(x, dict)]}

    def delete_entry(self, pid: str, eid: str, forever: bool = False) -> dict:
        """Moves an entry to the Trash (entries.delete.own / .any): it leaves every environment at once and links to it show
        as missing, but it can be restored for 30 days (restore_from_trash). forever=True then deletes it for good, with its
        history (entries.delete.any; also for an entry already in the Trash). Ask the user first: forever can't be undone."""
        try:
            title = self.entry(pid, eid)["title"]
            self.delete(f"/projects/{pid}/entries/{eid}")
        except OpenCMSError as e:
            trashed = next((t for t in self.trash(pid)["items"] if t["id"] == eid), None) if forever and e.status == 404 else None
            if trashed is None:
                raise
            title = trashed["title"]
        if not forever:
            return {"trashed": eid, "title": title}
        self.delete(f"/projects/{pid}/trash/{eid}")
        return {"deleted": eid, "title": title}

    def trash(self, pid: str) -> dict:
        """The project's Trash, newest first: {total, retentionDays, canEmpty, items: [{id, title, contentType, deletedBy,
        deletedAt, purgeAt, canRestore, canDeleteForever}]}. Entries are deleted for good at purgeAt."""
        return self.get(f"/projects/{pid}/trash")

    def restore_from_trash(self, pid: str, eid: str) -> dict:
        """Brings an entry back from the Trash as a draft, with its history (not published again). Needs the right to
        delete it."""
        return self.post(f"/projects/{pid}/entries/{eid}/restore")

    def empty_trash(self, pid: str) -> dict:
        """Deletes everything in the Trash forever (entries.delete.any): {deleted}. Ask the user first: it can't be undone."""
        return self.delete(f"/projects/{pid}/trash")

    def entry_history(self, pid: str, eid: str) -> list:
        """[{version, reason, workflowStage, createdBy, createdAt, ...}], newest first: the entry's saved versions (saves by
        one person within 10 minutes share one), stage changes and restores."""
        return self.get(f"/projects/{pid}/entries/{eid}/versions")

    def entry_version(self, pid: str, eid: str, version: int) -> dict:
        """One saved version of an entry, with its field values."""
        return self.get(f"/projects/{pid}/entries/{eid}/versions/{version}")

    def compare_versions(self, pid: str, eid: str, version: int, to: int | None = None) -> dict:
        """What changed from one saved version to another (to), or to the entry as it is now (no to):
        {from, to (current: true for now), changes: [{path, label, kind: changed | added | removed, before, after,
        note?}]}. Values are text: linked entries by title, files by name, list items numbered from 1."""
        return self.request("GET", f"/projects/{pid}/entries/{eid}/versions/compare",
                            query={"from": version, **({"to": to} if to is not None else {})})

    # ── Comments on entries ──────────────────────────────────────────────────

    def comments(self, pid: str, eid: str, open_only: bool = False) -> dict:
        """An entry's comment threads, oldest first: {threads: [{id, field (top-level field uid) or null, fieldName, resolved,
        resolvedBy, comments: [{id, body, author {id, name}, createdAt, editedAt, deleted, mentions [{id, name}], mine}]}],
        open, total}. open_only: only threads that aren't resolved."""
        return self.request("GET", f"/projects/{pid}/entries/{eid}/comments", query={"open": "true"} if open_only else None)

    def mentionable(self, pid: str, eid: str) -> list:
        """The people a comment can mention: [{id, name, email}]. Write "@" and their name (or email) in the text."""
        return self.get(f"/projects/{pid}/entries/{eid}/comments/people")

    def comment(self, pid: str, eid: str, text: str, field: str | None = None, reply_to: str | None = None) -> dict:
        """Starts a thread (on one top-level field: its uid) or replies in the thread of reply_to (any comment id in it).
        "@Name" or "@email" of a project member mentions them: they get a notification. Returns the thread."""
        body: dict = {"body": text}
        if field: body["field"] = field
        if reply_to: body["replyTo"] = reply_to
        return self.post(f"/projects/{pid}/entries/{eid}/comments", body)

    def edit_comment(self, pid: str, eid: str, comment_id: str, text: str) -> dict:
        """Changes one of your own comments (people newly mentioned are told). Returns the thread."""
        return self.patch(f"/projects/{pid}/entries/{eid}/comments/{comment_id}", {"body": text})

    def delete_comment(self, pid: str, eid: str, comment_id: str) -> dict:
        """Deletes one of your own comments (a thread's first comment shows as deleted while it has replies)."""
        self.delete(f"/projects/{pid}/entries/{eid}/comments/{comment_id}")
        return {"deleted": True}

    def resolve_comment(self, pid: str, eid: str, comment_id: str, reopen: bool = False) -> dict:
        """Resolves (or reopens) the thread of a comment. Returns the thread."""
        return self.post(f"/projects/{pid}/entries/{eid}/comments/{comment_id}/{'reopen' if reopen else 'resolve'}", {})

    def presence(self, pid: str, eid: str) -> dict:
        """Who has the entry open in the app right now: {people: [{id, name, state ("viewing" or "editing": changed it in
        the last minute), since, seenAt, you}], editing (people other than you editing)}. Check it before changing an entry:
        saving while someone is editing makes their next save a conflict, and they lose what they typed since."""
        return self.get(f"/projects/{pid}/entries/{eid}/presence")

    def restore_entry(self, pid: str, eid: str, version: int) -> dict:
        """Restores an earlier version: its field values are saved as a new version (as the history panel does), so
        nothing is lost. An approved entry goes back to draft."""
        old = self.entry_version(pid, eid, version)
        cur = self.entry(pid, eid)
        return self.put(f"/projects/{pid}/entries/{eid}", {"fields": old["fields"], "version": cur["version"], "restoredFrom": version})

    def remove_translation(self, pid: str, eid: str, locale: str) -> dict:
        """Removes an entry's translation into one language (an edit of the entry). Returns the entry."""
        cur = self.entry(pid, eid)
        return self.request("DELETE", f"/projects/{pid}/entries/{eid}/translations/{locale}", query={"version": cur["version"]})

    def entry_exports(self, pid: str, eid: str) -> list:
        """The entry's last 20 exports, newest first: [{id, format, status, filename, createdBy, createdAt, ...}]."""
        return self.get(f"/projects/{pid}/entries/{eid}/exports")

    def download_export(self, pid: str, export_id: str, out: str | Path | None = None) -> dict:
        """Saves a finished export's file (out: a file or folder; default: its name here). Returns {path, filename, size}."""
        exp = self.get(f"/projects/{pid}/exports/{export_id}")
        if exp["status"] != "done":
            raise OpenCMSError(409, f"The export isn't ready: it's {exp['status']}")
        data = self.request("GET", f"/projects/{pid}/exports/{export_id}/download", raw=True)
        path = Path(out) if out else Path(exp["filename"])
        if path.is_dir():
            path = path / exp["filename"]
        path.write_bytes(data)
        return {"path": str(path.resolve()), "filename": exp["filename"], "size": len(data)}

    def translate_entry(self, pid: str, eid: str, locale: str, fields: dict) -> dict:
        cur = self.entry(pid, eid)
        return self.put(f"/projects/{pid}/entries/{eid}/translations/{locale}", {"fields": fields, "version": cur["version"]})

    def move_entry(self, pid: str, eid: str, to: str, comment: str | None = None) -> dict:
        """Workflow: to = in_review (submit), approved, draft, or one of the project's own stages (by name or key, see
        workflow_stages). The entry's actions.transitions say where it can go next."""
        cur = self.entry(pid, eid)
        return self.post(f"/projects/{pid}/entries/{eid}/workflow", {"to": self.stage_key(pid, to), "version": cur["version"], **({"comment": comment} if comment else {})})

    # ── Workflow stages ───────────────────────────────────────────────────────

    def workflow_stages(self, pid: str) -> dict:
        """The project's workflow: {workflow: [{stage, name, entries}] (every stage in order: Draft, In review, its own, Approved),
        stages: [{key, name, enter, leave, enterNames, leaveNames, entries}] (its own: enter = the roles that may move entries
        into it, leave = those that may move them out, on or back to draft; owners always may), version, canManage}."""
        return self.get(f"/projects/{pid}/workflow")

    def stage_key(self, pid: str, ref: str) -> str:
        """A stage's key from its key or its name (whatever its case): draft, in_review, approved or stage:…"""
        if ref in BUILT_IN_STAGES or ref.startswith("stage:"):
            return ref
        for s in self.workflow_stages(pid)["workflow"]:
            if s["name"].casefold() == ref.strip().casefold():
                return s["stage"]
        raise OpenCMSError(404, f'No workflow stage "{ref}" in this project')

    def _role_keys(self, pid: str, refs: list[str] | None, roles: dict) -> list[str]:
        return [self.find_role(pid, r, roles)["role"] for r in (refs or [])]

    def _save_stages(self, pid: str, page: dict, stages: list[dict]) -> dict:
        body = [{**({"key": s["key"]} if s.get("key") else {}), "name": s["name"], "enter": s["enter"], "leave": s["leave"]} for s in stages]
        return self.put(f"/projects/{pid}/workflow", {"stages": body, "version": page["version"]})

    def _find_stage(self, page: dict, ref: str) -> int:
        for i, s in enumerate(page["stages"]):
            if ref == s["key"] or ref.strip().casefold() == s["name"].casefold():
                return i
        raise OpenCMSError(404, f'No stage "{ref}" of the project\'s own: {", ".join(s["name"] for s in page["stages"]) or "it has none"}')

    def add_stage(self, pid: str, name: str, moved_in_by: list[str] | None = None, moved_out_by: list[str] | None = None,
                  before: str | None = None) -> dict:
        """Adds a review stage between In review and Approved (owners): last, or before another of the project's own stages.
        moved_in_by / moved_out_by: roles (keys or names) that may move entries into / out of it; owners always may. Returns
        the workflow."""
        page, roles = self.workflow_stages(pid), self.roles(pid)
        stages = list(page["stages"])
        new = {"name": name, "enter": self._role_keys(pid, moved_in_by, roles), "leave": self._role_keys(pid, moved_out_by, roles)}
        stages.insert(self._find_stage(page, before) if before else len(stages), new)
        return self._save_stages(pid, page, stages)

    def change_stage(self, pid: str, stage: str, name: str | None = None, moved_in_by: list[str] | None = None,
                     moved_out_by: list[str] | None = None, before: str | None = None, last: bool = False) -> dict:
        """Renames one of the project's own stages, changes who may move entries into or out of it (the whole list of roles), or
        moves it before another stage (or last). Entries in it stay in it. Returns the workflow."""
        page, roles = self.workflow_stages(pid), self.roles(pid)
        stages = list(page["stages"])
        i = self._find_stage(page, stage)
        s = {**stages[i]}
        if name is not None: s["name"] = name
        if moved_in_by is not None: s["enter"] = self._role_keys(pid, moved_in_by, roles)
        if moved_out_by is not None: s["leave"] = self._role_keys(pid, moved_out_by, roles)
        stages[i] = s
        if before or last:
            stages.pop(i)
            stages.insert(len(stages) if last else self._find_stage({"stages": stages}, before), s)
        return self._save_stages(pid, page, stages)

    def remove_stage(self, pid: str, stage: str) -> dict:
        """Removes one of the project's own stages. Refused (409 stage_in_use) while entries are in it: move them first.
        Returns the workflow."""
        page = self.workflow_stages(pid)
        i = self._find_stage(page, stage)
        return self._save_stages(pid, page, [s for j, s in enumerate(page["stages"]) if j != i])

    def duplicate_entry(self, pid: str, eid: str, title: str | None = None, copy_translations: bool = True) -> dict:
        """Creates a new draft copy of a live entry (appending ' (copy)' to its title unless `title` is given, clearing
        unique fields, and dropping broken references). Returns the new entry plus `clearedUniqueFields` and
        `droppedReferences`."""
        body: dict[str, Any] = {}
        if title is not None: body["title"] = title
        if not copy_translations: body["copyTranslations"] = False
        return self.post(f"/projects/{pid}/entries/{eid}/duplicate", body)

    def where_used(self, pid: str, eid: str) -> dict:
        """Live entries in the project that reference this entry: `{total, items: [{id, title, contentType, workflowStage,
        stageName, publishedIn, paths}]}`."""
        return self.get(f"/projects/{pid}/entries/{eid}/references")

    def publish_check(self, pid: str, eid: str, environment: str = "production") -> dict:
        """Checks outgoing references (up to 3 hops, cycle-safe) before publishing to `environment`: `{environment, items,
        summary: {unpublished, outdated, blocked, publishable}}`."""
        return self.get(f"/projects/{pid}/entries/{eid}/publish-check", environment=environment)

    def publish(self, pid: str, eid: str, environments: list[str], include_references: bool = False,
                reference_ids: list[str] | None = None, locales: list[str] | None = None) -> dict:
        cur = self.entry(pid, eid)
        body: dict[str, Any] = {"environments": environments, "version": cur["version"]}
        if include_references: body["includeReferences"] = True
        if reference_ids: body["referenceIds"] = reference_ids
        if locales: body["locales"] = locales
        return self.post(f"/projects/{pid}/entries/{eid}/publish", body)

    def unpublish(self, pid: str, eid: str, environments: list[str], locales: list[str] | None = None) -> dict:
        body: dict[str, Any] = {"environments": environments}
        if locales: body["locales"] = locales
        return self.post(f"/projects/{pid}/entries/{eid}/unpublish", body)

    def schedule(self, pid: str, eid: str, action: str, environments: list[str], at: str) -> list:
        """Publish (action publish) or unpublish (unpublish) the entry later, at `at`: an ISO 8601 time, in UTC with Z or an
        offset, or without one meaning this computer's local time ("2026-12-24T09:00"). In the future, within a year; the
        same rights as doing it now. One scheduled action per environment: [{id, action, environment, at, status, entry,
        scheduledBy, canCancel}]. When the time comes it publishes the entry as saved then, as you; if it can't (incomplete
        entry, rights gone, environment deleted), nothing is published and the action is failed with an `error`."""
        when = utc_time(at)
        return [self.post(f"/projects/{pid}/entries/{eid}/schedule", {"action": action, "environment": env, "at": when}) for env in environments]

    def scheduled(self, pid: str, eid: str | None = None) -> dict:
        """Scheduled publishing in the project (or for one entry): {upcoming: soonest first, recent: done, failed (with
        `error`, the reason) or cancelled, newest first}."""
        return self.get(f"/projects/{pid}/scheduled", **({"entry": eid} if eid else {}))

    def cancel_scheduled(self, pid: str, scheduled_id: str) -> dict:
        """Cancels a scheduled action that hasn't run (yours, or anyone's if you may publish or unpublish any entry)."""
        return self.delete(f"/projects/{pid}/scheduled/{scheduled_id}")

    def releases(self, pid: str, entry: str | None = None) -> dict:
        """The project's content releases, newest first (or only the ones holding one entry): {releases: [{id, name,
        description, environment, status (open, scheduled or released), at, summary, items, createdBy, failure}]}."""
        return self.get(f"/projects/{pid}/releases", **({"entry": entry} if entry else {}))

    def release(self, pid: str, release_id: str) -> dict:
        """One release: its items ({entry: {id, title, contentType}, action: publish or unpublish, state: ok, trashed
        or missing}), who added each, and its failure, if a scheduled run couldn't send it out."""
        return self.get(f"/projects/{pid}/releases/{release_id}")

    def create_release(self, pid: str, name: str, environment: str, description: str | None = None) -> dict:
        """Makes a release: a named set of entries that go out together to one environment (publishers and up; you
        also need the right to publish or unpublish every entry you put in it)."""
        body: dict = {"name": name, "environment": environment}
        if description is not None:
            body["description"] = description
        return self.post(f"/projects/{pid}/releases", body)

    def update_release(self, pid: str, release_id: str, name: str | None = None, environment: str | None = None,
                       description: str | None = None) -> dict:
        """Changes a release's name, environment or description (only while it's open or scheduled)."""
        body = {k: v for k, v in {"name": name, "environment": environment, "description": description}.items() if v is not None}
        return self.patch(f"/projects/{pid}/releases/{release_id}", body)

    def add_to_release(self, pid: str, release_id: str, entry_ids: list[str], action: str = "publish") -> dict:
        """Adds entries to a release, to be published (default) or unpublished with it. An entry already in it gets the
        action instead; at most 100 at a time. Entries in the Trash (or gone) are flagged, not refused."""
        return self.post(f"/projects/{pid}/releases/{release_id}/items", {"entryIds": entry_ids, "action": action})

    def remove_from_release(self, pid: str, release_id: str, entry_id: str) -> dict:
        """Takes an entry out of a release."""
        return self.delete(f"/projects/{pid}/releases/{release_id}/items/{entry_id}")

    def run_release(self, pid: str, release_id: str) -> dict:
        """Sends a release out now: every entry in it is checked first (the rights, that it's complete and not in the
        Trash), and if any of them can't go, nothing goes: 409 with details.problems, {id, title, code, message} per
        entry. Only once: after it has gone, the release is released."""
        return self.post(f"/projects/{pid}/releases/{release_id}/release")

    def schedule_release(self, pid: str, release_id: str, at: str) -> dict:
        """Sends a release out at `at` instead: an ISO 8601 time, in the future (utc_time's formats). If it can't go
        then, nothing goes and the release is open again with `failure` saying why, entry by entry."""
        return self.post(f"/projects/{pid}/releases/{release_id}/schedule", {"at": utc_time(at)})

    def unschedule_release(self, pid: str, release_id: str) -> dict:
        """Cancels a release's schedule; it stays open for another time (409 not_scheduled if it wasn't scheduled)."""
        return self.delete(f"/projects/{pid}/releases/{release_id}/schedule")

    def delete_release(self, pid: str, release_id: str) -> None:
        """Deletes a release (its entries are untouched; can't be undone)."""
        return self.delete(f"/projects/{pid}/releases/{release_id}")

    def bulk(self, pid: str, action: str, ids: list[str] | None = None, content_type: str | None = None, stage: str | None = None,
             mine: bool = False, environments: list[str] | None = None, at: str | None = None, to: str | None = None) -> dict:
        """Does one thing to many entries at once (at most 100), as the app's selection toolbar does: action publish,
        unpublish (environments, default production; at: later, as for schedule), submit, approve, return-to-draft, move (to: a
        stage by name or key, e.g. one of the project's own; each entry moves if it's that entry's next stage), trash,
        or, for entries in the Trash, restore and delete-forever (can't be undone: ask the user first). Pick the entries by
        id, or with filters: content_type, plus stage and mine (entries you created; in the Trash, ones you deleted). Each
        entry is checked like doing it alone, so the ones that can't be done are skipped with the reason:
        {summary: "2 published, 1 skipped", results: [{id, title, ok, error?: {code, message}}]}."""
        name = action.replace("_", "-")
        if name not in BULK_ACTIONS:
            raise OpenCMSError(400, f"Unknown bulk action {action!r}: one of {', '.join(BULK_ACTIONS)}")
        api_action, fixed_to = BULK_ACTIONS[name]
        if name == "move" and not to:
            raise OpenCMSError(400, "Say which stage to move the entries to (to)")
        to = fixed_to or (self.stage_key(pid, to) if name == "move" else None)
        stage_name = next((s["name"] for s in self.workflow_stages(pid)["workflow"] if s["stage"] == to), None) if to and to.startswith("stage:") else None
        if stage:
            stage = self.stage_key(pid, stage)
        if ids and (content_type or stage or mine):
            raise OpenCMSError(400, "Pick the entries either by id or with filters (content type, stage, mine), not both")
        if not ids:
            if not content_type:
                raise OpenCMSError(400, "Give the entries' ids, or a content type to pick them")
            ids = self._bulk_pick(pid, api_action in ("restore", "delete_forever"), content_type, stage, mine)
            if not ids:
                return {"summary": "No entries match", "results": []}
        body: dict = {"action": api_action, "entryIds": list(ids)}
        if to:
            body["to"] = to
        if api_action in ("publish", "unpublish"):
            body["environments"] = environments or ["production"]
        if at:
            body["at"] = utc_time(at)
        results = self.post(f"/projects/{pid}/entries/bulk", body)["results"]
        return {"summary": bulk_summary(results, bulk_verb(api_action, to, bool(at), stage_name)), "results": results}

    def _bulk_pick(self, pid: str, in_trash: bool, content_type: str, stage: str | None, mine: bool) -> list[str]:
        if in_trash:
            me = self.me()["id"] if mine else None
            items = [t for t in self.trash(pid)["items"] if t["contentType"]["uid"] == content_type
                     and (not stage or t["workflowStage"] == stage) and (not me or t["deletedBy"]["id"] == me)]
        else:
            listed = self.get(f"/projects/{pid}/entries", contentType=content_type, stage=stage, mine="true" if mine else None, limit=BULK_LIMIT + 1)
            items = listed["items"]
            if listed["total"] > BULK_LIMIT:
                raise OpenCMSError(400, f"{listed['total']} entries match: at most {BULK_LIMIT} at a time. Narrow the filters, or give their ids")
        if len(items) > BULK_LIMIT:
            raise OpenCMSError(400, f"{len(items)} entries match: at most {BULK_LIMIT} at a time. Narrow the filters, or give their ids")
        return [t["id"] for t in items]

    # ── Assets ────────────────────────────────────────────────────────────────

    def upload_asset(self, pid: str, file: str | Path, folder: str | None = None) -> dict:
        """Uploads a file to the asset library, into a folder (id or name) or none."""
        return self.upload(f"/projects/{pid}/assets", file, query={"folder": self.find_folder(pid, folder) if folder else None})

    def assets(self, pid: str, q: str | None = None, kind: str | None = None, limit: int = 48, offset: int = 0,
               folder: str | None = None, tag: str | None = None) -> dict:
        """{items: [{id, filename, title, alt, contentType, kind, size, width?, height?, focalPoint, tags, copyright, credit, version, folderId, publicUrl, ...}], total},
        newest first; q searches titles and file names, kind is image/video/audio/document, tag filters by tag, folder a folder (id or name) or "none"."""
        f = None if not folder else "none" if folder == "none" else self.find_folder(pid, folder)
        return self.get(f"/projects/{pid}/assets", q=q, kind=kind, tag=tag, limit=limit, offset=offset, folder=f)

    # ── Asset folders (nested up to 5 levels; sibling names unique whatever their case) ──

    def folders(self, pid: str) -> dict:
        """{items: [{id, parentId, name, assets (how many files it holds)}], total, unfiled (files in no folder)}, by name."""
        return self.get(f"/projects/{pid}/asset-folders")

    def find_folder(self, pid: str, ref: str) -> str:
        """A folder id by id, or by its name (whatever its case)."""
        if re.fullmatch(r"[0-9a-f]{24}", ref):
            return ref
        found = [f for f in self.folders(pid)["items"] if f["name"].casefold() == ref.strip().casefold()]
        if not found:
            raise OpenCMSError(404, f'No folder "{ref}" in this project')
        return found[0]["id"]

    def create_folder(self, pid: str, name: str, parent: str | None = None) -> dict:
        """A new, empty folder (assets.upload), optionally nested under parent (id or name). 409 folder_exists when taken."""
        body: dict = {"name": name}
        if parent is not None:
            body["parentId"] = self.find_folder(pid, parent) if parent else None
        return self.post(f"/projects/{pid}/asset-folders", body)

    def rename_folder(self, pid: str, ref: str, name: str | None = None, parent: str | None = ..., ) -> dict:
        """Renames and/or moves a folder (parent="" or None moves it to top-level); its files stay in it."""
        body: dict = {}
        if name is not None:
            body["name"] = name
        if parent is not ...:
            body["parentId"] = self.find_folder(pid, parent) if parent else None
        return self.patch(f"/projects/{pid}/asset-folders/{self.find_folder(pid, ref)}", body)

    def delete_folder(self, pid: str, ref: str) -> dict:
        """Deletes an empty folder (409 folder_not_empty while it holds files or subfolders)."""
        fid = self.find_folder(pid, ref)
        self.delete(f"/projects/{pid}/asset-folders/{fid}")
        return {"deleted": fid}

    def move_assets(self, pid: str, refs: list[str], folder: str | None) -> dict:
        """Moves files (ids, titles or file names; at most 100) into a folder (id or name), or out of any folder when folder
        is None. Returns {moved}: files already there don't count."""
        ids = [self.find_asset(pid, r) for r in refs]
        return self.post(f"/projects/{pid}/assets/move", {"assetIds": ids, "folderId": self.find_folder(pid, folder) if folder else None})

    def find_asset(self, pid: str, ref: str) -> str:
        """An asset id by id, or by its exact title or file name."""
        if re.fullmatch(r"[0-9a-f]{24}", ref):
            return ref
        found = [a for a in self.assets(pid, q=ref, limit=100)["items"] if ref in (a["title"], a["filename"])]
        if len(found) != 1:
            raise OpenCMSError(404, f'No file "{ref}" in this project' if not found else f'More than one file is "{ref}": use its id')
        return found[0]["id"]

    def asset(self, pid: str, ref: str) -> dict:
        """One asset, with usedBy (entries using it) and publishedUses (published entries using it)."""
        return self.get(f"/projects/{pid}/assets/{self.find_asset(pid, ref)}")

    def update_asset(self, pid: str, ref: str, title: str | None = None, alt: str | None = None,
                     tags: list[str] | None = None, copyright_text: str | None = None, credit: str | None = None,
                     focal_point: dict | None = ...) -> dict:
        """Changes an asset's title, alt text, tags, copyright, credit, and/or focal point ({x, y} or None to clear)."""
        cur = self.asset(pid, ref)
        body: dict = {"title": title if title is not None else cur["title"], "alt": alt if alt is not None else cur["alt"]}
        if tags is not None:
            body["tags"] = tags
        if copyright_text is not None:
            body["copyright"] = copyright_text
        if credit is not None:
            body["credit"] = credit
        if focal_point is not ...:
            body["focalPoint"] = focal_point
        return self.patch(f"/projects/{pid}/assets/{cur['id']}", body)

    def replace_asset(self, pid: str, ref: str, file: str | Path) -> dict:
        """Replaces an asset's file (same kind: image, video, audio, or document): entries using it get the new one,
        and its version goes up."""
        return self.upload(f"/projects/{pid}/assets/{self.find_asset(pid, ref)}/file", file, method="PUT")

    def download_asset(self, pid: str, ref: str, out: str | Path | None = None, width: int | None = None,
                       height: int | None = None, fmt: str | None = None, fit: str | None = None,
                       fp: str | None = None) -> dict:
        """Saves an asset's file (out: a file or folder); for images, optionally resized (width, height, fit, fp) or converted
        (fmt: jpeg, png, webp or avif). Returns {path, filename, size}."""
        a = self.asset(pid, ref)
        headers: dict = {}
        data = self.request("GET", f"/projects/{pid}/assets/{a['id']}/file", raw=True, response_headers=headers,
                            query={"w": width, "h": height, "fit": fit, "format": fmt, "fp": fp})
        name = a["filename"] if not fmt else f"{Path(a['filename']).stem}.{'jpg' if fmt == 'jpeg' else fmt}"
        path = Path(out) if out else Path(name)
        if path.is_dir():
            path = path / name
        path.write_bytes(data)
        return {"path": str(path.resolve()), "filename": path.name, "size": len(data)}

    def asset_trash(self, pid: str) -> dict:
        """Lists soft-deleted files in the project's Asset Trash."""
        return self.get(f"/projects/{pid}/assets/trash")

    def restore_asset(self, pid: str, asset_id: str) -> dict:
        """Restores a trashed asset back to the library."""
        return self.post(f"/projects/{pid}/assets/{asset_id}/restore", {})

    def empty_asset_trash(self, pid: str) -> dict:
        """Permanently deletes all files in the Asset Trash (requires assets.delete.any)."""
        return self.delete(f"/projects/{pid}/assets/trash")

    def delete_asset(self, pid: str, ref: str, forever: bool = False) -> dict:
        """Moves an asset to the Asset Trash (or deletes it forever from Trash when forever=True, requiring assets.delete.any).
        Refused (409 asset_in_use) while published content uses it. Ask the user first."""
        if forever:
            aid = ref if re.fullmatch(r"[0-9a-f]{24}", ref) else next(
                (i["id"] for i in self.asset_trash(pid)["items"] if ref in (i["title"], i["filename"])), None
            )
            if not aid:
                raise OpenCMSError(404, f'No trashed file "{ref}" in this project')
            self.delete(f"/projects/{pid}/assets/trash/{aid}")
            return {"deleted": aid, "forever": True}
        a = self.asset(pid, ref)
        self.delete(f"/projects/{pid}/assets/{a['id']}")
        return {"deleted": a["id"], "title": a["title"], "usedBy": a["usedBy"], "trashed": True}

    # ── Templates and exports ─────────────────────────────────────────────────

    def blueprints(self, pid: str) -> list:
        """[{id, source, kind, uid, title, description, version}]: the built-in blueprints and the team library's items this
        project can add (content_types.manage or global_fields.manage)."""
        return self.get(f"/projects/{pid}/blueprints")

    def install_blueprint(self, pid: str, ref: str) -> dict:
        """Adds a blueprint (id, uid or title) to the project as a copy: a content type with its templates and the global
        fields it needs, or a global field. 409 if the project already has one with that uid. Returns {kind, uid}."""
        found = [b for b in self.blueprints(pid) if ref in (b["id"], b["uid"]) or ref.strip().lower() == b["title"].lower()]
        if len(found) != 1:
            raise OpenCMSError(404, f'No blueprint "{ref}"' if not found else f'More than one blueprint is "{ref}": use its id')
        return self.post(f"/projects/{pid}/blueprints/{found[0]['id']}")

    def templates(self, pid: str, content_type: str | None = None) -> list:
        return self.get(f"/projects/{pid}/templates", contentType=content_type)

    def find_template(self, pid: str, content_type: str, ref: str | None) -> str | None:
        """A template id by id or name; None for the generated default."""
        if not ref or ref.lower() in ("default", "default (all fields)"):
            return None
        for t in self.templates(pid, content_type):
            if ref in (t["id"], t["name"]):
                return t["id"]
        raise OpenCMSError(404, f'No template "{ref}" for content type "{content_type}"')

    def create_template(self, pid: str, content_type: str, name: str, definition: dict | None = None) -> dict:
        """A block template; definition = {layout, theme, page} replaces the starting copy of the default."""
        t = self.post(f"/projects/{pid}/templates", {"contentType": content_type, "name": name})
        if definition:
            t = self.put(f"/projects/{pid}/templates/{t['id']}", {"name": name, **definition, "version": t["version"]})
        return t

    def upload_word_template(self, pid: str, content_type: str, name: str, file: str | Path) -> dict:
        return self.upload(f"/projects/{pid}/templates/docx", file, DOCX_TYPE, query={"contentType": content_type, "name": name})

    def upload_markdown_template(self, pid: str, content_type: str, name: str, file: str | Path) -> dict:
        """A .md with the same {{placeholders}} as Word templates; it makes Markdown exports (the .md, or a zip with its pictures)."""
        return self.upload(f"/projects/{pid}/templates/markdown", file, MARKDOWN_TYPE, query={"contentType": content_type, "name": name})

    def _template_id(self, pid: str, ref: str) -> str:
        found = [t for t in self.templates(pid) if ref in (t["id"], t["name"])]
        if len(found) != 1:
            raise OpenCMSError(404, f'No template "{ref}"' if not found else f'More than one template is "{ref}": use its id')
        return found[0]["id"]

    def template(self, pid: str, ref: str) -> dict:
        """One template (id or name): a block template's {layout, theme, page}, or a Word or Markdown template's file and placeholder
        count, with warnings about paths the content type doesn't have."""
        return self.get(f"/projects/{pid}/templates/{self._template_id(pid, ref)}")

    def update_template(self, pid: str, ref: str, changes: dict) -> dict:
        """Saves changes to a template: any of name, layout, theme, page (block templates; a Word or Markdown template only takes a
        new name: replace its file with replace_word_template / replace_markdown_template)."""
        cur = self.template(pid, ref)
        body = {"name": cur["name"], **({k: cur[k] for k in ("layout", "theme", "page") if k in cur} if cur.get("kind") not in FILE_TEMPLATES else {})}
        body.update(changes)
        body["version"] = cur["version"]
        return self.put(f"/projects/{pid}/templates/{cur['id']}", body)

    def delete_template(self, pid: str, ref: str) -> dict:
        """Deletes a template (templates.manage); earlier exports keep their files. Ask the user first."""
        tid = self._template_id(pid, ref)
        self.delete(f"/projects/{pid}/templates/{tid}")
        return {"deleted": tid}

    def _file_template(self, pid: str, ref: str, kind: str | None) -> dict:
        t = self.template(pid, ref)
        if t.get("kind") not in FILE_TEMPLATES or (kind and t["kind"] != kind):
            raise OpenCMSError(400, f'"{t["name"]}" isn\'t a {FILE_TEMPLATES[kind][0] if kind else "Word or Markdown"} template')
        return t

    def download_template_file(self, pid: str, ref: str, out: str | Path | None = None, kind: str | None = None) -> dict:
        """Saves a Word template's .docx or a Markdown template's .md (out: a file or folder). Returns {path, filename, size}."""
        t = self._file_template(pid, ref, kind)
        data = self.request("GET", f"/projects/{pid}/templates/{t['id']}/file", raw=True)
        name = (t.get("file") or {}).get("filename") or f"{t['name']}{FILE_TEMPLATES[t['kind']][2]}"
        path = Path(out) if out else Path(name)
        if path.is_dir():
            path = path / name
        path.write_bytes(data)
        return {"path": str(path.resolve()), "filename": path.name, "size": len(data)}

    def replace_template_file(self, pid: str, ref: str, file: str | Path, kind: str | None = None) -> dict:
        """Replaces a Word or Markdown template's file (checked like an upload); exports from then on use the new file."""
        t = self._file_template(pid, ref, kind)
        return self.upload(f"/projects/{pid}/templates/{t['id']}/file", file, FILE_TEMPLATES[t["kind"]][1], method="PUT", query={"version": t["version"]})

    def download_word_template(self, pid: str, ref: str, out: str | Path | None = None) -> dict:
        """Saves a Word template's .docx (out: a file or folder). Returns {path, filename, size}."""
        return self.download_template_file(pid, ref, out, "docx")

    def replace_word_template(self, pid: str, ref: str, file: str | Path) -> dict:
        """Replaces a Word template's .docx (checked like an upload); exports from then on use the new file."""
        return self.replace_template_file(pid, ref, file, "docx")

    def download_markdown_template(self, pid: str, ref: str, out: str | Path | None = None) -> dict:
        """Saves a Markdown template's .md (out: a file or folder). Returns {path, filename, size}."""
        return self.download_template_file(pid, ref, out, "markdown")

    def replace_markdown_template(self, pid: str, ref: str, file: str | Path) -> dict:
        """Replaces a Markdown template's .md (checked like an upload); exports from then on use the new file."""
        return self.replace_template_file(pid, ref, file, "markdown")

    def export(self, pid: str, eid: str, fmt: str = "docx", template: str | None = None, locale: str | None = None,
               out: str | Path | None = None, wait: float = 120) -> dict:
        """Exports an entry as PDF, Word or Markdown (fmt pdf, docx or md), waits for it, and saves the file. Returns
        {path, filename, size}. A Markdown export is a .md file when the document shows no pictures, else a zip:
        "<entry>.md" and an "images/" folder of its pictures. The filename says which."""
        entry = self.entry(pid, eid)
        template_id = self.find_template(pid, entry["contentType"]["uid"], template)
        exp = self.post(f"/projects/{pid}/entries/{eid}/exports", {"format": fmt, "templateId": template_id, **({"locale": locale} if locale else {})})
        deadline = time.time() + wait
        while exp["status"] in ("queued", "running"):
            if time.time() > deadline:
                raise OpenCMSError(0, f"The export is still being made after {wait:.0f} s (export {exp['id']})")
            time.sleep(1)
            exp = self.get(f"/projects/{pid}/exports/{exp['id']}")
        if exp["status"] != "done":
            raise OpenCMSError(0, f"The export failed: {exp.get('error', 'unknown error')}")
        data = self.request("GET", f"/projects/{pid}/exports/{exp['id']}/download", raw=True)
        path = Path(out) if out else Path(exp["filename"])
        if path.is_dir():
            path = path / exp["filename"]
        path.write_bytes(data)
        return {"path": str(path.resolve()), "filename": exp["filename"], "size": len(data), "export": exp["id"]}

    # ── Tables and spreadsheets ───────────────────────────────────────────────

    def read_spreadsheet(self, pid: str, file: str | Path) -> list:
        """An .xlsx (every sheet), .csv or .tsv file, read by the server as the app reads it:
        [{name, rows: [[cell text]], hidden?, truncated?}]."""
        return self.upload(f"/projects/{pid}/spreadsheets/read", file)["sheets"]

    def read_table(self, pid: str, file: str | Path, sheet: str | int | None = None, cells: str | None = None,
                   header: bool = True, columns: list[str] | None = None, max_rows: int | None = None) -> dict:
        """A table field value from a spreadsheet: {table: {header, rows} | None, sheet, truncated}.
        sheet: name or 1-based number (default: the first visible sheet with data); cells: a range
        such as "A1:D20" or "B:D"; columns: a field's fixed columns, matched by name."""
        sheets = self.read_spreadsheet(pid, file)
        chosen = pick_sheet(sheets, sheet)
        grid = slice_range(chosen["rows"], cells) if cells else chosen["rows"]
        table, truncated = table_from_grid(grid, header, columns, max_rows)
        if chosen.get("truncated"):
            truncated["sheet"] = True
        return {"table": table, "sheet": chosen["name"], "truncated": truncated}

    def import_table(self, pid: str, eid: str, field: str, file: str | Path, sheet: str | int | None = None,
                     cells: str | None = None, header: bool = True, append: bool = False) -> dict:
        """Reads a spreadsheet into an entry's table field (a uid, or group.uid) and saves the entry.
        append=True adds the rows after the table's own (columns matched by name)."""
        cur = self.entry(pid, eid)
        f = find_field(cur["contentType"]["schema"], field)
        if not f or f.get("type") != "table":
            raise OpenCMSError(400, f'"{field}" isn\'t a table field of this entry\'s content type ({cur["contentType"]["uid"]})')
        options = f.get("options") or {}
        existing = get_path(cur["fields"], field)
        keep = existing if append and isinstance(existing, dict) and existing.get("rows") else None
        max_rows = options.get("maxRows", TABLE_LIMITS["maxRows"]) - (len(keep["rows"]) if keep else 0)
        read = self.read_table(pid, file, sheet, cells, header, options.get("columns") or (keep["header"] if keep and header else None), max_rows)
        if not read["table"]:
            raise OpenCMSError(400, f'There\'s nothing to import in sheet "{read["sheet"]}"' + (f" ({cells})" if cells else ""))
        table = read["table"]
        if keep:
            table = {"header": keep["header"], "rows": keep["rows"] + conform_table(table, keep["header"])["rows"]}
        fields = set_path(dict(cur["fields"]), field, table)
        saved = self.put(f"/projects/{pid}/entries/{eid}", {"fields": fields, "version": cur["version"]})
        return {"entry": eid, "version": saved["version"], "field": field, "sheet": read["sheet"], "columns": table["header"],
                "rows": len(table["rows"]), "truncated": read["truncated"]}

    def export_table(self, pid: str, eid: str, field: str, fmt: str = "xlsx", out: str | Path | None = None) -> dict:
        """Saves an entry's table field (a uid, or group.uid) as an .xlsx or .csv file, written by the
        server exactly as the table's "Export spreadsheet…" makes it. out: a file or a folder (default:
        "<entry title> - <field name>.<fmt>" in the current folder). Returns {path, filename, size, columns, rows}."""
        if fmt not in ("xlsx", "csv"):
            raise OpenCMSError(400, f'Export as "xlsx" or "csv", not "{fmt}"')
        cur = self.entry(pid, eid)
        f = find_field(cur["contentType"]["schema"], field)
        if not f or f.get("type") != "table":
            raise OpenCMSError(400, f'"{field}" isn\'t a table field of this entry\'s content type ({cur["contentType"]["uid"]})')
        table = get_path(cur["fields"], field)
        if not isinstance(table, dict) or not table.get("header"):
            raise OpenCMSError(400, f'The entry\'s "{field}" table is empty: there\'s nothing to export')
        columns = (f.get("options") or {}).get("columns")
        if columns and table["header"] != columns:   # as the editor shows it
            table = conform_table(table, columns)
        data = self.request("POST", f"/projects/{pid}/spreadsheets/write", data=json.dumps({"header": table["header"], "rows": table["rows"]}).encode(),
                            content_type="text/plain; charset=utf-8", query={"format": fmt, "name": f.get("displayName") or field}, raw=True)
        filename = safe_filename(f'{cur.get("title") or "Untitled"} - {f.get("displayName") or field}', fmt)
        path = Path(out) if out else Path(filename)
        if path.is_dir():
            path = path / filename
        path.write_bytes(data)
        return {"path": str(path.resolve()), "filename": path.name, "size": len(data), "columns": table["header"], "rows": len(table["rows"])}

    # ── Entries as a spreadsheet ──────────────────────────────────────────────

    def entry_columns(self, pid: str, content_type: str) -> dict:
        """The columns a content type's entries can be exported with, as the entries list's "Export…" offers them:
        {contentType, columns: [{key, label}], tree}. A field column's key is its uid path (contacts.email; a
        block's fields include the block type: pages.quote.author); $id, $stage, $publishedIn and $updatedAt are
        the entry's own details. Files and images, tables and diagrams have no column."""
        return self.get(f"/projects/{pid}/entries/spreadsheet-columns", contentType=content_type)

    def export_entries(self, pid: str, content_type: str, entry_ids: list[str] | None = None, columns: list[str] | None = None,
                       fmt: str = "xlsx", locale: str | None = None, out: str | Path | None = None,
                       stage: str | None = None, mine: bool = False, search: str | None = None) -> dict:
        """Saves entries of one content type as an .xlsx or .csv file, a row per entry (newest change first), written
        by the server exactly as the entries list's "Export…" / "Export all…" make it. entry_ids: these entries (default:
        all of the content type, up to 1000, or only those matching stage (draft, in_review, approved, or one of the project's own by name), mine (created by
        you) and search (in titles and text fields), the entries list's filters); columns: keys or labels from entry_columns (default:
        every field's); locale: the language to export (default: the project's default). out: a file or a folder
        (default: "<content type>.<fmt>" in the current folder). Returns {path, filename, size, entries, columns}."""
        if fmt not in ("xlsx", "csv"):
            raise OpenCMSError(400, f'Export as "xlsx" or "csv", not "{fmt}"')
        if entry_ids and (stage or mine or search):
            raise OpenCMSError(400, "Give either entry ids or filters (stage, mine, search), not both")
        info = self.entry_columns(pid, content_type)
        by_label = {c["label"]: c["key"] for c in info["columns"]}
        keys = [by_label.get(c, c) for c in columns] if columns else None
        body = {"contentType": content_type, "format": fmt, **({"entryIds": entry_ids} if entry_ids else {}),
                **({"columns": keys} if keys else {}), **({"locale": locale} if locale else {}),
                **({"stage": self.stage_key(pid, stage)} if stage else {}), **({"mine": True} if mine else {}), **({"q": search} if search else {})}
        headers: dict = {}
        data = self.request("POST", f"/projects/{pid}/entries/spreadsheet", body, raw=True, response_headers=headers)
        filename = safe_filename(info["contentType"]["title"], fmt, "entries")
        path = Path(out) if out else Path(filename)
        if path.is_dir():
            path = path / filename
        path.write_bytes(data)
        labels = {c["key"]: c["label"] for c in info["columns"]}
        chosen = keys or [c["key"] for c in info["columns"] if not c["key"].startswith("$")]
        return {"path": str(path.resolve()), "filename": path.name, "size": len(data),
                "entries": int(headers.get("x-entry-count", 0)), "columns": [labels[k] for k in chosen if k in labels]}

    def import_entries(self, pid: str, content_type: str, file: str | Path, update: bool = False, preview: bool = False,
                       skip_problems: bool = False) -> dict:
        """Makes entries of one content type from an .xlsx or .csv file whose columns are the export's (headings or keys
        from entry_columns; "Entry ID" says which entry a row updates), as the entries list's "Import…" does: a draft per row,
        or with update=True, a save of the entry whose Entry ID the row has (the file's columns over the entry's values).
        preview=True saves nothing: {columns: [{heading, key, label, ignored?}], rows: [{row, action, id?, title, problems:
        [{column, message}]}], counts}. Otherwise {created, updated, skipped, rows: [{row, action, ok, id?, title, error?}]};
        rows with problems are never saved, and without skip_problems a file with any is refused (400 import_problems,
        with the preview in details)."""
        query = {"contentType": content_type, **({"update": "true"} if update else {}), **({"skipProblems": "true"} if skip_problems else {})}
        return self.upload(f"/projects/{pid}/entries/import{'/preview' if preview else ''}", file, content_type="application/octet-stream", query=query)

    # ── Diagrams ──────────────────────────────────────────────────────────────

    def render_diagram(self, pid: str, file: str | Path, out: str | Path | None = None) -> dict:
        """Has the server draw a .drawio file as OpenCMS will print it: {id, width, height, url}.
        With out=, also saves the PNG there, to look at before using the diagram."""
        xml = read_diagram(file)
        r = self.request("POST", f"/projects/{pid}/diagrams", data=xml.encode(), content_type="application/xml")
        if out:
            r["png"] = self.save_picture(r["url"], out)
        return r

    def import_diagram(self, pid: str, eid: str, field: str, file: str | Path, out: str | Path | None = None,
                       replace: int | None = None, caption: str | None = None) -> dict:
        """Puts a .drawio file in an entry's diagram field (a uid, or group.uid) and saves the entry.
        In a rich text field, the diagram is added at the end of the text, or replaces the text's
        diagram number `replace` (1 is the first), as the editor's draw.io button does. A diagram
        that's replaced keeps its caption unless `caption` gives another ("" removes it)."""
        cur = self.entry(pid, eid)
        f = diagram_target(cur, field)
        xml = read_diagram(file)
        number = None
        if f["type"] == "rich_text":
            doc = copy.deepcopy(get_path(cur["fields"], field)) or {"type": "doc", "content": []}
            nodes = rich_diagrams(doc)
            if replace is not None:
                if not 1 <= replace <= len(nodes):
                    raise OpenCMSError(400, f'The entry\'s "{field}" has {len(nodes)} diagram(s): there\'s no diagram {replace} to replace')
                old = nodes[replace - 1].get("attrs") or {}
                nodes[replace - 1]["attrs"] = with_caption({"xml": xml}, old.get("caption") if caption is None else caption)
                number = replace
            else:
                doc.setdefault("content", []).append({"type": "diagram", "attrs": with_caption({"xml": xml}, caption)})
                number = len(nodes) + 1
            fields = set_path(dict(cur["fields"]), field, doc)
        else:
            if replace is not None:
                raise OpenCMSError(400, f'"{field}" is a diagram field: it holds one diagram, which an import replaces (leave out replace)')
            old = get_path(cur["fields"], field)
            kept = old.get("caption") if isinstance(old, dict) and caption is None else caption
            fields = set_path(dict(cur["fields"]), field, with_caption({"xml": xml}, kept))
        saved = self.put(f"/projects/{pid}/entries/{eid}", {"fields": fields, "version": cur["version"]})
        value = get_path(saved["fields"], field)
        diagram = rich_diagrams(value)[number - 1]["attrs"] if number else value
        result = {"entry": eid, "version": saved["version"], "field": field,
                  "diagram": {k: diagram[k] for k in ("id", "width", "height")}}
        if number:
            result["number"] = number
        picture = saved.get("diagrams", {}).get(diagram["id"])
        if out and picture:
            result["png"] = self.save_picture(picture["url"], out)
        return result

    def set_caption(self, pid: str, eid: str, field: str, caption: str, number: int | None = None) -> dict:
        """Sets the caption printed under a picture and saves the entry: an image or file field's image
        (a uid, or group.uid; in a list, its picture `number`, 1 is the first), a diagram field's
        diagram, or picture `number` of a rich text field (its images and diagrams, in order).
        "" removes the caption. Returns {entry, version, field, number?, caption}."""
        cur = self.entry(pid, eid)
        f = find_field(cur["contentType"]["schema"], field)
        if not f or f.get("type") not in ("asset", "diagram", "rich_text"):
            raise OpenCMSError(400, f'"{field}" isn\'t an image, diagram or rich text field of this entry\'s content type ({cur["contentType"]["uid"]})')
        value = copy.deepcopy(get_path(cur["fields"], field))
        listed = f["type"] == "rich_text" or (f["type"] == "asset" and f.get("multiple"))
        if number is not None and not listed:
            raise OpenCMSError(400, f'"{field}" holds one picture (leave out number)')
        n = number or 1
        if f["type"] == "diagram":
            if not isinstance(value, dict) or not value.get("xml"):
                raise OpenCMSError(400, f'The entry\'s "{field}" has no diagram to caption')
            value = with_caption(value, caption)
        elif f["type"] == "rich_text":
            pictures = rich_pictures(value)
            if not 1 <= n <= len(pictures):
                raise OpenCMSError(400, f'The entry\'s "{field}" has {len(pictures)} picture(s): there\'s no picture {n}')
            pictures[n - 1]["attrs"] = with_caption(dict(pictures[n - 1].get("attrs") or {}), caption)
        else:
            items = value if f.get("multiple") else [value]
            items = [x for x in (items or []) if x]
            if not 1 <= n <= len(items):
                raise OpenCMSError(400, f'The entry\'s "{field}" has {len(items)} pictures: there\'s no picture {n}' if listed
                                   else f'The entry\'s "{field}" has no image to caption')
            asset_id = items[n - 1]["assetId"] if isinstance(items[n - 1], dict) else items[n - 1]
            items[n - 1] = {"assetId": asset_id, "caption": caption} if caption.strip() else asset_id
            value = items if f.get("multiple") else items[0]
        saved = self.put(f"/projects/{pid}/entries/{eid}", {"fields": set_path(dict(cur["fields"]), field, value), "version": cur["version"]})
        result = {"entry": eid, "version": saved["version"], "field": field, "caption": " ".join(caption.split())}
        if listed:
            result["number"] = n
        return result

    def export_diagram(self, pid: str, eid: str, field: str, out: str | Path | None = None, number: int | None = None) -> dict:
        """Saves an entry's diagram field (a uid, or group.uid) as a .drawio file, as the field's
        "Export .drawio file" does: the saved draw.io XML, unchanged. In a rich text field, diagram
        `number` of the text (default 1; the result's "count" says how many there are). out: a file
        or a folder (default: "<entry title> - <field name>.drawio" in the current folder, "<field
        name> diagram" for rich text). Returns {path, filename, size, diagram}."""
        cur = self.entry(pid, eid)
        f = diagram_target(cur, field)
        name = f.get("displayName") or field
        extra = {}
        if f["type"] == "rich_text":
            nodes = rich_diagrams(get_path(cur["fields"], field))
            n = number or 1
            if not 1 <= n <= len(nodes):
                raise OpenCMSError(400, f'The entry\'s "{field}" has {len(nodes)} diagram(s): there\'s no diagram {n} to export')
            diagram = nodes[n - 1]["attrs"]
            name = f"{name} diagram" + (f" {n}" if len(nodes) > 1 else "")
            extra = {"number": n, "count": len(nodes)}
        else:
            diagram = get_path(cur["fields"], field)
            if not isinstance(diagram, dict) or not diagram.get("xml"):
                raise OpenCMSError(400, f'The entry\'s "{field}" diagram is empty: there\'s nothing to export')
        filename = safe_filename(f'{cur.get("title") or "Untitled"} - {name}', "drawio", "diagram")
        path = Path(out) if out else Path(filename)
        if path.is_dir():
            path = path / filename
        data = diagram["xml"].encode("utf-8")
        path.write_bytes(data)
        return {"path": str(path.resolve()), "filename": path.name, "size": len(data), "diagram": diagram.get("id"), **extra}

    def save_picture(self, url: str, out: str | Path) -> str:
        """Downloads a signed picture URL (it needs no token) to out."""
        try:
            with urllib.request.urlopen(f"{self.url}{url}", timeout=self.timeout) as res:
                Path(out).write_bytes(res.read())
        except urllib.error.URLError as e:
            raise OpenCMSError(0, f"Couldn't download the picture: {e}") from None
        return str(Path(out).resolve())

    def starter_word_file(self, pid: str, content_type: str, out: str | Path) -> str:
        data = self.request("GET", f"/projects/{pid}/templates/starter", query={"contentType": content_type}, raw=True)
        Path(out).write_bytes(data)
        return str(Path(out).resolve())

    def starter_markdown_file(self, pid: str, content_type: str, out: str | Path) -> str:
        """A .md with every placeholder of a content type, which fills in as it is: a start for a Markdown template."""
        data = self.request("GET", f"/projects/{pid}/templates/starter", query={"contentType": content_type, "format": "md"}, raw=True)
        Path(out).write_bytes(data)
        return str(Path(out).resolve())


# ── Tables ────────────────────────────────────────────────────────────────────
# The same rules as the app's import (tableFromGrid in packages/shared/src/tables.ts).

def pick_sheet(sheets: list, sheet: str | int | None) -> dict:
    if sheet is None or sheet == "":
        return next((s for s in sheets if not s.get("hidden") and s["rows"]), sheets[0])
    if isinstance(sheet, int) or str(sheet).isdigit():
        n = int(sheet)
        if 1 <= n <= len(sheets):
            return sheets[n - 1]
    for s in sheets:
        if s["name"] == sheet or s["name"].lower() == str(sheet).lower():
            return s
    raise OpenCMSError(400, f'No sheet "{sheet}"; the file has: {", ".join(s["name"] for s in sheets)}')


def column_index(letters: str) -> int:
    n = 0
    for ch in letters.upper():
        n = n * 26 + ord(ch) - 64
    return n - 1


def slice_range(rows: list, cells: str) -> list:
    """The cells of an A1-style range: "B2:E40", "B:E" (whole columns), "B2:E" (to the last row)."""
    m = re.fullmatch(r"\s*([A-Za-z]{1,3})(\d*)\s*:\s*([A-Za-z]{1,3})(\d*)\s*", cells)
    if not m:
        raise OpenCMSError(400, f'"{cells}" isn\'t a range like A1:D20 or B:D')
    c0, c1 = sorted((column_index(m[1]), column_index(m[3])))
    r0 = int(m[2]) - 1 if m[2] else 0
    r1 = int(m[4]) if m[4] else len(rows)
    return [[(r[c] if c < len(r) else "") for c in range(c0, c1 + 1)] for r in rows[r0:r1]]


def conform_table(table: dict, columns: list[str]) -> dict:
    """The table with exactly these columns: cells by column name (ignoring case), or in order when no name matches."""
    key = lambda s: s.strip().lower()  # noqa: E731
    src = [next((i for i, h in enumerate(table["header"]) if key(h) == key(c)), -1) for c in columns]
    by_position = all(i < 0 for i in src)
    def cell(row: list, i: int) -> str:
        at = i if by_position else src[i]
        return row[at] if 0 <= at < len(row) else ""
    return {"header": list(columns), "rows": [[cell(r, i) for i in range(len(columns))] for r in table["rows"]]}


def table_from_grid(grid: list, header: bool = True, columns: list[str] | None = None, max_rows: int | None = None) -> tuple[dict | None, dict]:
    """Rows of cells as a table value: blank rows and trailing blank columns dropped, rows padded."""
    max_rows = min(max_rows if max_rows is not None else TABLE_LIMITS["maxRows"], TABLE_LIMITS["maxRows"])
    cleaned = [[str(c if c is not None else "").strip("\r\n")[:TABLE_LIMITS["maxCellLength"]] for c in r] for r in grid]
    cleaned = [r for r in cleaned if any(c.strip() for c in r)]
    width = 0
    for r in cleaned:
        last = len(r)
        while last and not r[last - 1].strip():
            last -= 1
        width = max(width, last)
    if not width:
        return None, {"rows": 0, "columns": 0}
    padded = [[r[i] if i < len(r) else "" for i in range(width)] for r in cleaned]
    if header:
        head, rows = [h.strip()[:TABLE_LIMITS["maxHeaderLength"]] for h in padded[0]], padded[1:]
    else:
        head, rows = [f"Column {i + 1}" for i in range(width)], padded
    dropped_columns = 0
    if columns:
        dropped_columns = max(0, width - len(columns))
        t = conform_table({"header": head, "rows": rows}, columns)
        head, rows = t["header"], t["rows"]
    elif width > TABLE_LIMITS["maxColumns"]:
        dropped_columns = width - TABLE_LIMITS["maxColumns"]
        head, rows = head[:TABLE_LIMITS["maxColumns"]], [r[:TABLE_LIMITS["maxColumns"]] for r in rows]
    dropped_rows = max(0, len(rows) - max_rows)
    return {"header": head, "rows": rows[:max_rows]}, {"rows": dropped_rows, "columns": dropped_columns}


def safe_filename(name: str, ext: str, fallback: str = "table") -> str:
    """A file name without characters Windows refuses (as safeFilename in packages/shared/src/tableExport.ts)."""
    base = re.sub(r'[\\/:*?"<>|\x00-\x1f\x7f]', "_", name).strip(" .")[:100] or fallback
    return f"{base}.{ext}"


# ── Diagrams ──────────────────────────────────────────────────────────────────
# The same check as the app's (diagramXmlProblem in packages/shared/src/diagrams.ts).

DIAGRAM_MAX_XML = 1_000_000
DRAWIO_ROOT = re.compile(r"^(?:\ufeff)?\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--.*?-->\s*)*<(mxfile|mxGraphModel)[\s>]", re.S)


def diagram_target(entry: dict, field: str) -> dict:
    """The field a diagram goes in or comes from: a diagram field, or a rich text field (whose
    text holds diagrams as {"type": "diagram", "attrs": {"xml": …}} nodes)."""
    f = find_field(entry["contentType"]["schema"], field)
    if not f or f.get("type") not in ("diagram", "rich_text"):
        raise OpenCMSError(400, f'"{field}" isn\'t a diagram or rich text field of this entry\'s content type ({entry["contentType"]["uid"]})')
    return f


def rich_diagrams(doc) -> list[dict]:
    """The diagram nodes of a rich text document, in order (the objects themselves)."""
    out: list[dict] = []
    def walk(nodes):
        for n in nodes or []:
            if isinstance(n, dict):
                if n.get("type") == "diagram" and isinstance(n.get("attrs"), dict):
                    out.append(n)
                walk(n.get("content"))
    if isinstance(doc, dict):
        walk(doc.get("content"))
    return out


def rich_pictures(doc) -> list[dict]:
    """The image and diagram nodes of a rich text document, in order (the objects themselves)."""
    out: list[dict] = []
    def walk(nodes):
        for n in nodes or []:
            if isinstance(n, dict):
                if n.get("type") in ("image", "diagram"):
                    out.append(n)
                walk(n.get("content"))
    if isinstance(doc, dict):
        walk(doc.get("content"))
    return out


def with_caption(value: dict, caption: str | None) -> dict:
    """A diagram value or a rich text picture's attributes with `caption` (none when it's empty)."""
    out = {k: v for k, v in value.items() if k != "caption"}
    if caption and caption.strip():
        out["caption"] = caption
    return out


def read_diagram(file: str | Path) -> str:
    xml = Path(file).read_text(encoding="utf-8")
    if not DRAWIO_ROOT.match(xml):
        raise OpenCMSError(400, f"{file} isn't a draw.io diagram (it should start with <mxfile> or <mxGraphModel>)")
    if len(xml) > DIAGRAM_MAX_XML:
        raise OpenCMSError(400, f"{file} is too big: a diagram can be at most {DIAGRAM_MAX_XML:,} characters of XML")
    return xml


def fields_at(schema: list, chain: list[str]) -> list | None:
    """The field list a uid chain leads to ([] is the top level): a group's fields, or through a
    blocks field, a block type's (the step after the blocks field is the block type's uid)."""
    fields, i = schema, 0
    while i < len(chain):
        f = next((x for x in fields if x.get("uid") == chain[i]), None)
        if f is None:
            return None
        if f.get("type") == "blocks":
            bt = next((b for b in f.get("blocks", []) if i + 1 < len(chain) and b.get("uid") == chain[i + 1]), None)
            if bt is None:
                return None
            fields, i = bt["fields"], i + 2
        elif f.get("type") == "group":
            fields, i = f["fields"], i + 1
        else:
            return None
    return fields


def moved_in_schema(schema: list, field: str, into: str, after: str | None, name: str) -> tuple[list, list]:
    """A copy of `schema` with the field at path `field` moved into the group at path `into` ("" for the top
    level), after the field `after` there (default: last), and the move to send with it."""
    schema = json.loads(json.dumps(schema))
    src = field.split(".")
    dst = [p for p in into.split(".") if p]
    source, target = fields_at(schema, src[:-1]), fields_at(schema, dst)
    f = next((x for x in source or [] if x.get("uid") == src[-1]), None)
    if f is None:
        raise OpenCMSError(400, f'There\'s no field "{field}" in {name}')
    if target is None:
        raise OpenCMSError(400, f'"{into}" isn\'t a group of {name}')
    if any(x.get("uid") == f["uid"] for x in target) and source is not target:
        raise OpenCMSError(400, f'"{into or "the top level"}" already has a field "{f["uid"]}"')
    if dst[:len(src)] == src:
        raise OpenCMSError(400, "A field can't go into itself")
    source.remove(f)
    at = len(target) if after is None else next((i + 1 for i, x in enumerate(target) if x.get("uid") == after), None)
    if at is None:
        raise OpenCMSError(400, f'There\'s no field "{after}" in "{into or "the top level"}"')
    target.insert(at, f)
    return schema, ([] if dst + [f["uid"]] == src else [{"from": src, "to": dst + [f["uid"]]}])


def list_at(schema: list, chain: list[str]) -> tuple[list | None, dict | None]:
    """The list a uid chain leads to ([] is the top level) and the field holding it (None at the top level), as the
    builder's field tree has them: a group's or block type's fields, or a blocks field's block types. (None, None)
    when it leads nowhere else."""
    items, holder = schema, None
    for uid in chain:
        holder = next((x for x in items if x.get("uid") == uid), None)
        if holder is None or holder.get("type") not in ("group", "blocks"):
            return None, None
        items = holder["fields"] if holder["type"] == "group" else holder["blocks"]
    return items, holder


def _contains(f: dict, test) -> bool:
    return test(f) or any(_contains(c, test) for c in (f.get("fields") or f.get("blocks") or []))


def paste_problem(schema: list, field: dict, chain: list[str], kind: str) -> str | None:
    """Why `field` can't be pasted into the list at `chain` of a schema of that kind ("content-type", "global-field",
    "section", "reusable-block"), or None. The client's pasteProblem (client/src/utils/schemaTree.ts): keep the two alike."""
    _, target = list_at(schema, chain)
    if any((list_at(schema, chain[:i + 1])[1] or {}).get("source") for i in range(len(chain))):
        return "the fields of a reusable block are changed in the reusable block"
    if any((list_at(schema, chain[:i + 1])[1] or {}).get("fromGroup") for i in range(len(chain))):
        return "the options of a block group are changed in the block group"
    if target and target["type"] == "blocks":
        if target.get("library"):
            return "the block types of this field are the team's sections"
        if field.get("type") != "group":
            return "only a group or a block type can be pasted as a block type"
    id_field = lambda x: x.get("type") in ("auto_id", "parent_id", "child_ids")  # noqa: E731
    holders = [list_at(schema, chain[:i + 1])[1] for i in range(len(chain))]
    in_list = lambda hs: any(h["type"] == "blocks" or h.get("multiple") for h in hs)  # noqa: E731
    if id_field(field):
        if kind != "content-type":
            return "Auto ID fields belong to a content type"
        if not target or target.get("type") != "group" or not target.get("multiple") or in_list(holders[:-1]):
            return "an Auto ID, Parent ID or Child IDs field goes directly in a list of groups"
        if any(x.get("type") == field["type"] for x in target.get("fields") or []):
            return {"auto_id": "a list of groups has one Auto ID", "parent_id": "a list of groups has one Parent ID",
                    "child_ids": "a list of groups has one Child IDs field"}[field["type"]]
    elif _contains(field, id_field):
        # A field holding a list with ID fields: that list must still sit at the top level or in single groups (a group
        # pasted into modular blocks becomes a block type), never translatable.
        if kind != "content-type":
            return "Auto ID fields belong to a content type"
        if in_list(holders):
            return "a list with Auto IDs can't go inside another list or modular blocks"
        if holders and holders[0].get("localized"):
            return "a list with Auto IDs can't be translatable"
    has = lambda t: _contains(field, lambda x: x.get("type") == t)  # noqa: E731
    what = {"section": "a section", "reusable-block": "a reusable block"}.get(kind, "a global field")
    if kind != "content-type" and has("blocks"):
        return f"{what} can't contain a modular blocks field"
    if kind != "content-type" and has("global_field"):
        return f"{what} can't contain a global field"
    if kind == "section" and has("reference"):
        return "a section is shared by the team's projects, so it can't link to one project's entries"
    if has("blocks") and any(list_at(schema, chain[:i + 1])[1]["type"] == "blocks" for i in range(len(chain))):
        return "a block can't contain another modular blocks field"
    if field.get("type") == "blocks" and field.get("library"):
        if chain:
            return "only a top-level field can use the team's sections"
        if any(x.get("type") == "blocks" and x.get("library") for x in schema):
            return "only one field can use the team's sections"
    return None


def to_uid(name: str) -> str:
    """A uid from a name, as the app makes them (toUid in packages/shared/src/fields.ts)."""
    base = re.sub(r"^_+|_+$", "", re.sub(r"[^a-z0-9]+", "_", name.lower()))[:64]
    if not base:
        return "field"
    return base if re.match(r"[a-z]", base) else f"f_{base}"[:64]


def unique_uid(base: str, taken: list[str]) -> str:
    if base not in taken:
        return base
    n = 2
    while f"{base[:60]}_{n}" in taken:
        n += 1
    return f"{base[:60]}_{n}"


def pasted_field(siblings: list, field: dict, nested: bool, kind: str, into_blocks: bool) -> dict:
    """The copy of `field` that goes among `siblings`, as the client's pasteField makes it: a block type in a blocks
    field (no required, multiple, printAs), a group elsewhere (no titleField), translatable only at the top level of a
    content type or global field, unique only at a content type's top level; a taken uid gets a new one, a taken name
    " (copy)". A reusable block pasted is a block type (or group) of its own: it no longer follows the reusable block, nor a
    block group's option its group; a blocks field pasted keeps its options as its own, without the group."""
    f = copy.deepcopy(field)
    f.pop("source", None)
    f.pop("fromGroup", None)
    if f.get("type") == "blocks" and f.pop("group", None):
        for b in f["blocks"]:
            b.pop("fromGroup", None)
    kept = {k: f.pop(k) for k in ("titleField", "startsSection", "required", "multiple", "printAs", "localized", "unique") if k in f}
    for k in (("titleField", "startsSection") if into_blocks else ("required", "multiple", "printAs")):
        if k in kept:
            f[k] = kept[k]
    if "localized" in kept and not into_blocks and not nested and kind not in ("section", "reusable-block"):
        f["localized"] = kept["localized"]
    if "unique" in kept and not nested and kind == "content-type":
        f["unique"] = kept["unique"]
    taken = [x.get("uid") for x in siblings]
    name_taken = any(x.get("displayName") == f.get("displayName") for x in siblings)
    if f["uid"] in taken or name_taken:
        base = to_uid(f.get("displayName") or f["type"])
        followed = f["uid"] == base or re.fullmatch(rf"{base}_\d+", f["uid"]) is not None
        if name_taken:
            f["displayName"] = f'{f["displayName"]} (copy)'
        f["uid"] = unique_uid(to_uid(f["displayName"]) if followed else f["uid"], taken)
    return f


def find_field(schema: list, path: str) -> dict | None:
    """A field by uid, or through groups by group.uid."""
    fields, f = schema, None
    for part in path.split("."):
        f = next((x for x in fields if x.get("uid") == part), None)
        if f is None:
            return None
        fields = f.get("fields") or []
    return f


def auto_id_uid(schema: list, path: str) -> str | None:
    """The uid of the Auto ID field of the list of groups at `path` (a group with multiple items), or None when
    there's no such list there or it has no Auto ID."""
    f = find_field(schema, path)
    if not f or f.get("type") != "group" or not f.get("multiple"):
        return None
    auto = next((x for x in f.get("fields") or [] if x.get("type") == "auto_id"), None)
    return auto["uid"] if auto else None


def get_path(values: dict, path: str):
    for part in path.split("."):
        if not isinstance(values, dict):
            return None
        values = values.get(part)
    return values


def set_path(values: dict, path: str, value) -> dict:
    *groups, last = path.split(".")
    target = values
    for part in groups:
        target[part] = dict(target.get(part) or {})
        target = target[part]
    target[last] = value
    return values


# ── Command line ──────────────────────────────────────────────────────────────

def read_json(value: str) -> Any:
    """JSON from a string, '@file', or '-' (stdin)."""
    if value == "-":
        return json.load(sys.stdin)
    if value.startswith("@"):
        return json.loads(Path(value[1:]).read_text())
    return json.loads(value)


def configure(args: argparse.Namespace) -> dict:
    client = OpenCMS(getattr(args, "url", None), getattr(args, "token", None))
    user = client.me()   # check the address and token before saving them
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_PATH.write_text(json.dumps({"url": client.url, "token": client.token}, indent=2))
    CONFIG_PATH.chmod(stat.S_IRUSR | stat.S_IWUSR)
    return {"saved": str(CONFIG_PATH), "url": client.url, "signedInAs": user}


def main(argv: list[str] | None = None) -> int:
    # --url and --token work before or after the command (`opencms.py configure --url … --token …`).
    # SUPPRESS keeps a value given in one place from being reset by the other's default.
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--url", default=argparse.SUPPRESS, help=f"address of OpenCMS (default: OPENCMS_URL, the saved config, or {DEFAULT_URL})")
    common.add_argument("--token", default=argparse.SUPPRESS, help="personal access token (default: OPENCMS_TOKEN or the saved config)")
    ap = argparse.ArgumentParser(prog="opencms.py", description="OpenCMS from the command line (prints JSON).", parents=[common])
    sub = ap.add_subparsers(dest="cmd", required=True)

    def cmd(name: str, help_: str, *arguments: tuple):
        p = sub.add_parser(name, help=help_, parents=[common])
        for flags, kwargs in arguments:
            p.add_argument(*flags, **kwargs)
        return p

    pid = (("project",), {"help": "project id, slug or name"})
    cmd("configure", "save the address and token (checks them first)")
    cmd("whoami", "the token's owner")
    cmd("teams", "your teams")
    cmd("projects", "projects you can open", (("--team",), {}))
    cmd("create-project", "a new project (team admins)", (("team",), {"help": "team id, slug or name"}), (("name",), {}), (("--description",), {"default": ""}))
    cmd("delete-project", "delete a project and everything in it (owners; can't be undone). Without --confirm, only shows what "
        "would be deleted", pid, (("--confirm",), {"metavar": "SLUG", "help": "the project's slug, to really delete it"}))
    cmd("content-types", "a project's content types", pid)
    cmd("content-type", "one content type with its schema", pid, (("uid",), {}))
    cmd("create-content-type", "from JSON {title, uid?, description?, titleField?, singleton?, schema, formLayout?}", pid, (("definition",), {"help": "JSON, @file or -"}),
        (("--singleton",), {"action": "store_true", "help": "mark as a singleton content type (one entry only)"}))
    cmd("update-content-type", "save changes (JSON with any of title, description, titleField, singleton, schema, formLayout)", pid, (("uid",), {}),
        (("changes",), {"help": "JSON, @file or -"}), (("--acknowledge",), {"action": "store_true", "help": "confirm changes that affect existing entries"}),
        (("--remove-from-templates",), {"action": "store_true", "help": "also take removed fields out of the document templates that print them"}),
        (("--singleton",), {"action": "store_true", "default": None, "help": "enable singleton mode (one entry only)"}),
        (("--no-singleton",), {"dest": "singleton", "action": "store_false", "help": "disable singleton mode"}))
    cmd("delete-content-type", "delete a content type with its templates (none of its entries may be left); can't be undone", pid, (("uid",), {}))
    cmd("content-type-history", "every save of a content type's schema, newest first", pid, (("uid",), {}))
    cmd("delete-global-field", "delete a global field no content type uses", pid, (("uid",), {}))
    cmd("move-field", "move a field into a group (or to the top level); entries' values move with it", pid,
        (("content_type",), {}), (("field",), {"help": "its uid path, e.g. phase or contacts.email"}),
        (("--into",), {"default": "", "help": "the group's uid path (default: the top level)"}),
        (("--after",), {"help": "the field there to put it after (default: last)"}),
        (("--acknowledge",), {"action": "store_true", "help": "confirm a move out of a list (only its first item's value moves)"}),
        (("--global",), {"action": "store_true", "dest": "global_field", "help": "the content type is a global field's uid: move inside it"}))
    cmd("copy-field", "copy a field (with its fields or block types) and paste it into the same or another schema, as the builder does", pid,
        (("source",), {"help": "content type uid, global:<uid>, block:<uid> or section:<uid> (a section of the project's team)"}),
        (("field",), {"help": "its uid path, e.g. phase, contacts.email or sections.hero (a block type)"}),
        (("--to",), {"help": "the schema to paste into, named like source (default: the source)"}),
        (("--to-project",), {"help": "the project of --to (default: the same)"}),
        (("--into",), {"default": "", "help": "a group's or blocks field's uid path (default: the top level)"}),
        (("--after",), {"help": "the field there to put it after (default: last)"}),
        (("--acknowledge",), {"action": "store_true", "help": "confirm adding a required field to a content type with entries"}))
    cmd("markdown-field", "let a single-line or multi-line text field hold Markdown: previewed in forms, printed formatted in documents", pid,
        (("schema",), {"help": "a content type's uid, global:<uid>, block:<uid> or section:<uid>"}),
        (("field",), {"help": "its uid path, e.g. summary or contacts.note"}),
        (("--off",), {"action": "store_true", "help": "back to plain text"}))
    cmd("unique-field", "make a top-level text or number field unique: no two entries may share a value", pid,
        (("content_type",), {}), (("field",), {"help": "the field's uid"}),
        (("--off",), {"action": "store_true", "help": "values may repeat again"}))
    cmd("auto-id-field", "number a list's items automatically (CAD-7), optionally with a Parent ID and Child IDs field", pid,
        (("content_type",), {}), (("field",), {"help": "the list's uid: a top-level group with multiple items"}),
        (("--prefix",), {"required": True, "help": "before the number, e.g. \"CAD-\" (letters, digits, spaces and - _ . / : only, at most 30)"}),
        (("--digits",), {"type": int, "default": 1, "help": "how many digits the number has, padded with zeros (default 1)"}),
        (("--start",), {"type": int, "default": 1, "help": "the number the list starts at (default 1)"}),
        (("--recount",), {"choices": ["manual", "automatic"], "default": "manual",
                          "help": "manual: keep the IDs items have (default); automatic: close the gaps when an item is removed"}),
        (("--parent",), {"action": "store_true", "help": "also add a Parent ID field (another item's ID, or none)"}),
        (("--children",), {"action": "store_true", "help": "also add a Child IDs field (worked out from the parents)"}),
        (("--acknowledge",), {"action": "store_true", "help": "confirm a change that rewrites the IDs items already have"}))
    cmd("print-as-table", "show a group field as a table in Word and PDF documents (the form stays the same)", pid,
        (("content_type",), {}), (("field",), {"help": "the group's uid (group.uid inside a group)"}),
        (("--off",), {"action": "store_true", "help": "back to headings and values"}))
    cmd("global-fields", "a project's global fields", pid)
    cmd("reusable-blocks", "a project's reusable blocks (block types defined once, for many blocks fields)", pid)
    cmd("reusable-block", "one reusable block with its fields and the content types using it, at which version", pid, (("uid",), {}))
    cmd("create-reusable-block", "from JSON {title, uid?, description?, titleField?, fields}", pid, (("definition",), {"help": "JSON, @file or -"}))
    cmd("update-reusable-block", "save a new version (JSON with any of title, description, titleField, fields, moves); content types keep theirs", pid,
        (("uid",), {}), (("changes",), {"help": "JSON, @file or -"}))
    cmd("delete-reusable-block", "delete a reusable block no content type uses", pid, (("uid",), {}))
    cmd("add-reusable-block", "offer a reusable block (its latest version) as a block type of a content type's blocks field", pid,
        (("content_type",), {}), (("blocks_field",), {"help": "the blocks field's uid path, e.g. body"}), (("block",), {"help": "the reusable block's uid"}),
        (("--as",), {"dest": "as_uid", "help": "the block type's uid (default: the block's)"}), (("--name",), {"help": "its name (default: the block's title)"}))
    cmd("reusable-block-updates", "what the latest version would change in each content type using an older one", pid, (("uid",), {}))
    cmd("apply-reusable-block", "give the latest version to content types (default: all using an older one)", pid, (("uid",), {}),
        (("--content-types",), {"help": "comma-separated uids"}),
        (("--acknowledge",), {"action": "store_true", "help": "confirm changes that affect existing entries"}),
        (("--remove-from-templates",), {"action": "store_true", "help": "also take removed fields out of the document templates that print them"}))
    cmd("block-groups", "a project's block groups (sets of block options, for many blocks fields)", pid)
    cmd("block-group", "one block group with its options, versions and the fields using it, at which version", pid, (("uid",), {}))
    cmd("create-block-group", "from JSON {title, uid?, description?, contentType?, blocks}", pid, (("definition",), {"help": "JSON, @file or -"}))
    cmd("update-block-group", "save a new version (JSON with any of title, description, contentType, blocks, moves); fields keep theirs", pid,
        (("uid",), {}), (("changes",), {"help": "JSON, @file or -"}))
    cmd("delete-block-group", "delete a block group no field uses", pid, (("uid",), {}))
    cmd("use-block-group", "make a content type's blocks field use a block group (its latest version), keeping its own options", pid,
        (("content_type",), {}), (("blocks_field",), {"help": "the blocks field's uid path, e.g. body"}), (("group",), {"help": "the block group's uid"}))
    cmd("detach-block-group", "stop a blocks field using its block group; its options become its own", pid,
        (("content_type",), {}), (("blocks_field",), {"help": "the blocks field's uid path, e.g. body"}))
    cmd("block-group-updates", "the fields on an older version and what the latest would change", pid, (("uid",), {}))
    cmd("apply-block-group", "give the latest version to fields (default: every field on an older one)", pid, (("uid",), {}),
        (("--fields",), {"help": "comma-separated content_type.field_path, e.g. report.intro,report.findings"}),
        (("--content-types",), {"help": "comma-separated uids: every outdated field of those"}),
        (("--acknowledge",), {"action": "store_true", "help": "confirm changes that affect existing entries"}),
        (("--remove-from-templates",), {"action": "store_true", "help": "also take removed fields out of the document templates that print them"}))
    cmd("taxonomies", "a project's taxonomies and their terms", pid)
    cmd("taxonomy", "one taxonomy with its terms and where it's used", pid, (("uid",), {}))
    cmd("create-taxonomy", "from JSON {name, uid?, description?, terms?}", pid, (("definition",), {"help": "JSON, @file or -"}))
    cmd("update-taxonomy", "save changes (JSON with any of name, description, terms)", pid, (("uid",), {}), (("changes",), {"help": "JSON, @file or -"}))
    cmd("delete-taxonomy", "delete a taxonomy that nothing uses", pid, (("uid",), {}))
    cmd("create-global-field", "from JSON {title, uid?, description?, schema}", pid, (("definition",), {"help": "JSON, @file or -"}))
    cmd("global-field", "one global field with its schema", pid, (("uid",), {}))
    cmd("update-global-field", "save changes (JSON with any of title, description, schema); content types using it get them too", pid,
        (("uid",), {}), (("changes",), {"help": "JSON, @file or -"}), (("--acknowledge",), {"action": "store_true", "help": "confirm changes that affect existing entries"}),
        (("--remove-from-templates",), {"action": "store_true", "help": "also take removed fields out of the document templates that print them"}))
    team = (("team",), {"help": "team id, slug or name"})
    ack = (("--acknowledge",), {"action": "store_true", "help": "confirm changes that affect existing entries"})
    cmd("sections", "a team's sections (the pages of flexible documents)", team)
    cmd("section", "one section with its fields (and, for team admins, the content types using the sections)", team, (("uid",), {}))
    cmd("create-section", "from JSON {title, uid?, description?, titleField?, fields?} (team admins)", team, (("definition",), {"help": "JSON, @file or -"}), ack)
    cmd("update-section", "save changes (JSON with any of title, description, titleField, fields)", team, (("uid",), {}),
        (("changes",), {"help": "JSON, @file or -"}), ack)
    cmd("delete-section", "remove a section from the team's library", team, (("uid",), {}), ack)
    roles = {"choices": ["team_owner", "team_admin", "member"]}
    cmd("team-members", "a team's members and their team roles", team)
    cmd("people", "the organization's users, to add to teams (team admins)")
    cmd("add-team-member", "add someone from the organization to a team", team, (("person",), {"help": "email, name or id"}),
        (("--role",), {"default": "member", **roles}))
    cmd("set-team-role", "change a member's team role (only owners appoint or change owners)", team, (("person",), {"help": "email, name or id"}),
        (("role",), roles))
    cmd("remove-team-member", "remove someone from a team and all its projects", team, (("person",), {"help": "email, name or id"}))
    person = (("person",), {"help": "email, name or id"})
    role = (("role",), {"help": "role key (editor, custom:…) or name"})
    cmd("my-access", "your role in a project and what it lets you do", pid)
    cmd("project-members", "a project's members and their roles", pid)
    cmd("add-project-member", "add someone from the project's team to it (members.manage)", pid, person,
        (("--role",), {"default": "contributor", "help": "owner, admin, publisher, editor, author, contributor, subscriber or a custom role "
                                                       "(default: contributor)"}))
    cmd("set-project-role", "give a project member another role (a project always keeps an owner)", pid, person, role)
    cmd("remove-project-member", "remove someone from a project (they stay on the team)", pid, person)
    cmd("create-team", "a new team (org admins)", (("name",), {}), (("--description",), {"default": ""}),
        (("--owner",), {"help": "its first owner (email, name or id; default: you)"}))
    cmd("update-team", "rename a team or change its description (team admins)", team, (("--name",), {}), (("--description",), {}))
    cmd("update-project", "rename a project or change its description", pid, (("--name",), {}), (("--description",), {}))
    audit_flags = (
        (("--action",), {"help": "exact action (entry.published) or prefix (entry)"}),
        (("--actor",), {"dest": "actor_id", "help": "actor user id"}),
        (("--target-type",), {"help": "target type (entry, content_type, user, ...)"}),
        (("--from",), {"dest": "from_date", "help": "start ISO date/timestamp"}),
        (("--to",), {"dest": "to_date", "help": "end ISO date/timestamp"}),
        (("--search", "--q"), {"dest": "q", "help": "search text in action, title, actor"}),
    )
    cmd("overview", "live project overview dashboard (stage counts, review queue, stale published, scheduled, releases)", pid)
    cmd("audit-log", "a project's audit log, newest first", pid, (("--limit",), {"type": int, "default": 50}),
        (("--before",), {"help": "createdAt of the last entry seen, for older ones"}), *audit_flags)
    cmd("audit", "a project's audit log with filters (alias for audit-log)", pid, (("--limit",), {"type": int, "default": 50}),
        (("--before",), {"help": "createdAt of the last entry seen, for older ones"}), *audit_flags)
    cmd("export-audit", "export a project's filtered audit log as CSV or JSON", pid,
        (("--format",), {"choices": ["csv", "json"], "default": "csv"}), (("--out",), {"help": "output file or folder"}), *audit_flags)
    cmd("org-audit", "organization-wide audit log (org admins)",
        (("--scope",), {"choices": ["all", "org", "team", "project"], "default": "all"}),
        (("--project-id",), {}), (("--team-id",), {}),
        (("--limit",), {"type": int, "default": 50}),
        (("--before",), {"help": "createdAt of the last entry seen, for older ones"}), *audit_flags)
    cmd("export-org-audit", "export the organization-wide audit log as CSV or JSON (org admins)",
        (("--format",), {"choices": ["csv", "json"], "default": "csv"}), (("--out",), {"help": "output file or folder"}),
        (("--scope",), {"choices": ["all", "org", "team", "project"], "default": "all"}),
        (("--project-id",), {}), (("--team-id",), {}), *audit_flags)
    cmd("library", "a team's library of content types and global fields", team)
    cmd("save-to-library", "save a project's content type or global field to its team's library (team admins)", pid,
        (("kind",), {"choices": ["content_type", "global_field"]}), (("uid",), {}))
    cmd("remove-from-library", "remove an item from a team's library (projects keep their copies)", team, (("item",), {"help": "id, uid or title"}))
    cmd("users", "everyone in the organization (org admins)")
    cmd("create-user", "a new account with a temporary password (org admins)", (("name",), {}), (("email",), {}), (("password",), {}),
        (("--org-admin",), {"action": "store_true"}))
    cmd("update-user", "rename someone, change their org role, or (de)activate their account (org admins)", (("person",), {"help": "email, name or id"}),
        (("--name",), {}), (("--org-role",), {"choices": ["member", "org_admin"]}),
        (("--deactivate",), {"action": "store_true"}), (("--activate",), {"action": "store_true"}))
    cmd("unlock-user", "let someone sign in again after too many wrong passwords paused it (org admins)", (("person",), {"help": "email, name or id"}))
    cmd("sign-out-user", "sign someone out of every browser; their tokens keep working (org admins)", (("person",), {"help": "email, name or id"}))
    cmd("reset-password", "give someone a temporary password they must change when they next sign in (org admins)",
        (("person",), {"help": "email, name or id"}), (("password",), {"help": "the temporary password; the password rules apply"}))
    cmd("reset-user-mfa", "reset two-factor authentication for a locked-out user (org admins)", (("person",), {"help": "email, name or id"}))
    cmd("mfa-status", "show your two-factor authentication status")
    cmd("sso-providers", "list configured OIDC identity providers (org admins)")
    cmd("create-sso-provider", "create an OIDC identity provider from JSON or - (org admins)", (("json",), {"help": "provider JSON or - for stdin"}))
    cmd("update-sso-provider", "update an OIDC identity provider from JSON or - (org admins)", (("id",), {"help": "provider id"}), (("json",), {"help": "update JSON or - for stdin"}))
    cmd("delete-sso-provider", "delete an OIDC identity provider (org admins)", (("id",), {"help": "provider id"}))
    cmd("retention", "how long the daily clean-up keeps each kind of record (org admins)")
    cmd("set-retention", "change how long some records are kept: days, or forever (org admins; audited)",
        *[((f"--{flag}",), {"metavar": "DAYS|forever", "help": label}) for flag, _, label in RETENTION_OPTIONS])
    cmd("notifications", "your newest notifications, newest first", (("--unread",), {"action": "store_true", "help": "only unread ones"}))
    cmd("read-notifications", "mark some or all of your notifications as read", (("ids",), {"nargs": "*", "help": "notification ids"}),
        (("--all",), {"action": "store_true", "help": "every one"}))
    cmd("sessions", "where you're signed in (browsers), newest first")
    cmd("end-session", "sign out of one browser", (("session",), {"help": "its id, or its device (e.g. \"Chrome on Windows\") when only one has it"}))
    cmd("end-other-sessions", "sign out of every browser (tokens keep working)")
    cmd("environments", "where a project's entries can be published", pid)
    cmd("add-environment", "a new environment", pid, (("uid",), {"help": "e.g. preview"}), (("name",), {"help": "e.g. Preview"}),
        (("--base-url",), {"help": "optional Site URL, e.g. https://staging.example.com"}))
    cmd("rename-environment", "rename an environment", pid, (("uid",), {}), (("name",), {}))
    cmd("set-environment-url", "set or clear an environment's Site URL (baseUrl)", pid, (("uid",), {}),
        (("site_url",), {"nargs": "?", "help": "http(s) URL, e.g. https://staging.example.com"}),
        (("--clear",), {"action": "store_true", "help": "remove the Site URL"}))
    cmd("delete-environment", "delete an environment, unpublishing its content and revoking its tokens. Without --confirm, only says "
        "what would go", pid, (("uid",), {}), (("--confirm",), {"metavar": "UID"}))
    cmd("delivery-tokens", "a project's Delivery & Preview API tokens (first characters only)", pid)
    cmd("create-delivery-token", "a Delivery (gdt_) or Preview (gpt_) API token (shown once: only when the user asks)", pid, (("name",), {}),
        (("--env",), {"default": "production"}), (("--expires",), {"help": "date, e.g. 2027-12-31"}),
        (("--preview",), {"action": "store_true", "help": "mint a read-only preview token (gpt_) for /v1/preview drafts"}))
    # Not "token" / "url": those are the global --token and --url.
    cmd("revoke-delivery-token", "revoke a delivery token at once", pid, (("delivery_token",), {"metavar": "token", "help": "id or name"}))
    cmd("delivery-entries", "query published entries via /v1/delivery (with --search, --only, --except)",
        (("content_type",), {}), (("--delivery-token",), {"required": True}),
        (("--search",), {"help": "full-text search (?q=)"}), (("--only",), {"help": "comma-separated field uids to include"}),
        (("--except",), {"dest": "except_fields", "help": "comma-separated field uids to omit"}),
        (("--locale",), {}), (("--limit",), {"type": int, "default": 25}), (("--preview",), {"action": "store_true"}))
    cmd("delivery-sync", "initial or incremental delta sync via /v1/delivery/sync",
        (("--delivery-token",), {"required": True}), (("--initial",), {"action": "store_true"}),
        (("--sync-token",), {}), (("--next-page-token",), {}), (("--content-type",), {}), (("--limit",), {"type": int, "default": 100}))
    cmd("delivery-graphql", "run a GraphQL query against /v1/delivery/graphql",
        (("--delivery-token",), {"required": True}), (("--query",), {"required": True}),
        (("--variables",), {"help": "JSON object"}), (("--preview",), {"action": "store_true"}))
    cmd("webhooks", "a project's webhooks", pid)
    cmd("create-webhook", "a webhook (its secret is shown once: only when the user asks)", pid, (("name",), {}), (("webhook_url",), {"metavar": "url"}),
        (("--events",), {"required": True, "help": "comma-separated, e.g. entry.published,asset.uploaded,release.released"}),
        (("--env",), {"default": "", "help": "only these environments (comma-separated; default all)"}),
        (("--content-types",), {"default": "", "help": "only these content types for entry.* events (comma-separated; default all)"}),
        (("--headers",), {"help": "custom HTTP headers as JSON object, @file or -"}),
        (("--disabled",), {"action": "store_true"}))
    cmd("update-webhook", "change a webhook (JSON with any of name, url, events, environments, contentTypes, headers, enabled)", pid,
        (("webhook",), {"help": "id or name"}), (("changes",), {"help": "JSON, @file or -"}))
    cmd("rotate-webhook-secret", "a new signing secret (shown once)", pid, (("webhook",), {}))
    cmd("delete-webhook", "delete a webhook", pid, (("webhook",), {}))
    cmd("test-webhook", "send a test event now", pid, (("webhook",), {}))
    cmd("webhook-deliveries", "a webhook's recent deliveries", pid, (("webhook",), {}))
    cmd("retry-webhook-delivery", "re-queue a past webhook delivery", pid, (("webhook",), {}), (("delivery_id",), {}))
    cmd("notification-channels", "a project's Slack / Microsoft Teams notification channels", pid)
    cmd("create-notification-channel", "add a Slack or Microsoft Teams notification channel", pid,
        (("name",), {}), (("--type",), {"required": True, "choices": ["slack", "teams"], "dest": "channel_type"}),
        (("webhook_url",), {"metavar": "url"}),
        (("--events",), {"required": True, "help": "comma-separated, e.g. review_requested,entry.published"}),
        (("--disabled",), {"action": "store_true"}))
    cmd("update-notification-channel", "update a notification channel (JSON with any of name, type, webhookUrl, events, enabled)", pid,
        (("channel",), {"help": "id or name"}), (("changes",), {"help": "JSON, @file or -"}))
    cmd("test-notification-channel", "send a test notification to a Slack or Teams channel", pid, (("channel",), {}))
    cmd("delete-notification-channel", "delete a notification channel", pid, (("channel",), {}))
    cmd("types", "save the TypeScript types of the Delivery API's content", pid, (("--out",), {"help": "file or folder"}))
    cmd("languages", "a project's languages (the default one first)", pid)
    cmd("add-language", "add a language to a project (settings.manage)", pid, (("code",), {"help": "e.g. fr-fr"}), (("name",), {"help": "e.g. French"}),
        (("--fallback",), {"help": "the language whose values show where it has none (default: the default language)"}))
    cmd("set-language", "rename a language or change its fallback", pid, (("code",), {}), (("--name",), {}),
        (("--fallback",), {"help": "another language's code"}), (("--no-fallback",), {"action": "store_true", "help": "fall back to the default language"}))
    cmd("remove-language", "remove a language and its translations (can't be undone). Without --confirm, only says what would go", pid,
        (("code",), {}), (("--confirm",), {"metavar": "CODE", "help": "the language's code, to really remove it"}))
    cmd("roles", "a project's roles: what each may do, its content type limit, how many hold it", pid)
    cmd("set-role", "change what a role may do (owners): grant or revoke permission keys, or reset a default role", pid, role,
        (("--grant",), {"action": "append", "default": [], "help": "permission keys, comma-separated (repeatable)"}),
        (("--revoke",), {"action": "append", "default": [], "help": "permission keys, comma-separated (repeatable)"}),
        (("--reset",), {"action": "store_true", "help": "back to the default role's permissions"}))
    cmd("limit-role", "limit a role's entry permissions to some content types; the others' entries stay read only (owners)", pid, role,
        (("content_types",), {"nargs": "*", "metavar": "content_type", "help": "content type uids"}),
        (("--all",), {"action": "store_true", "help": "lift the limit: all content types"}),
        (("--none",), {"action": "store_true", "help": "no content types: entries are read only everywhere"}))
    cmd("create-role", "a custom role, copying another role's permissions (owners)", pid, (("name",), {}),
        (("--from",), {"dest": "from_role", "default": "contributor", "help": "the role to copy (default: contributor)"}))
    cmd("rename-role", "rename a custom role (its key stays)", pid, role, (("name",), {}))
    cmd("delete-role", "delete a custom role nobody holds", pid, role)
    cmd("delete-team", "delete a team and everything in it (team owners; can't be undone). Without --confirm, only shows what "
        "would be deleted", team, (("--confirm",), {"metavar": "SLUG", "help": "the team's slug, to really delete it"}))
    cmd("move-section-field", "move a field inside a section; its pages' values move with it in every project", team,
        (("section",), {"help": "section uid"}), (("field",), {"help": "its uid path, e.g. owner or details.note"}),
        (("--into",), {"default": "", "help": "the group's uid path (default: the section's top level)"}),
        (("--after",), {"help": "the field there to put it after (default: last)"}), ack)
    cmd("content-type-from-entry", "a fixed content type shaped like a flexible document's entry (and a copy of the entry)", pid,
        (("entry",), {}), (("title",), {"help": "the new content type's name"}), (("--uid",), {}),
        (("--no-copy",), {"action": "store_true", "help": "only the content type, not a copy of the entry"}))
    cmd("export-library", "save the team library and sections as a file for another installation", team,
        (("--out",), {"help": "file or folder"}), (("--ids",), {"help": "only these library item ids, comma-separated"}),
        (("--sections",), {"help": "only these section uids, comma-separated"}))
    cmd("import-library", "import a library file into a team (team admins)", team, (("file",), {}),
        (("--preview",), {"action": "store_true", "help": "only show what it would add or replace"}),
        (("--only",), {"help": "items to import, comma-separated kind:uid (e.g. section:risks)"}), ack)
    cmd("add-page", "add a page (a section) to a flexible document's entry", pid, (("entry",), {}), (("section",), {"help": "section uid"}),
        (("--values",), {"help": "JSON of the page's field values, @file or -"}), (("--position",), {"type": int, "help": "where to put it (0 = first; default last)"}))
    cmd("entries", "a project's entries, with optional sort and publish-status filter", pid, (("--content-type",), {}),
        (("--search", "--q"), {"dest": "q", "help": "words in the title or any text field (each found entry's match says where)"}),
        (("--sort",), {"choices": ["updated_desc", "updated_asc", "title_asc", "title_desc", "created_desc", "created_asc"]}),
        (("--publish-status",), {"choices": ["published", "unpublished", "stale"]}),
        (("--environment",), {"help": "environment uid to combine with --publish-status"}),
        (("--limit",), {"type": int, "default": 100}))
    cmd("entry", "one entry", pid, (("entry",), {}))
    cmd("create-entry", "a new draft entry", pid, (("content_type",), {}), (("fields",), {"help": "JSON object of field values, @file or -"}))
    cmd("update-entry", "save field values (merged into the current ones unless --replace)", pid, (("entry",), {}),
        (("fields",), {"help": "JSON, @file or -"}), (("--replace",), {"action": "store_true"}))
    cmd("recount-ids", "number a list's items with Auto IDs again: close the gaps, or number them in list order", pid,
        (("entry",), {}), (("field",), {"help": "the list's uid"}),
        (("--mode",), {"choices": ["gaps", "order"], "default": "gaps",
                       "help": "gaps: close the gaps between the numbers, keeping their order (default); order: number them by their place in the list"}))
    cmd("translate-entry", "save a translation's field values", pid, (("entry",), {}), (("locale",), {}), (("fields",), {"help": "JSON, @file or -"}))
    cmd("remove-translation", "remove an entry's translation into one language", pid, (("entry",), {}), (("locale",), {}))
    cmd("delete-entry", "move an entry to the Trash (it leaves every environment; restorable for 30 days)", pid, (("entry",), {}),
        (("--forever",), {"action": "store_true", "help": "delete it for good, with its history (can't be undone)"}))
    cmd("trash", "the project's Trash: deleted entries, when each is purged", pid)
    cmd("restore-entry", "bring an entry back from the Trash, as a draft", pid, (("entry",), {}))
    cmd("empty-trash", "delete everything in the Trash forever (can't be undone)", pid)
    cmd("history", "an entry's saved versions, newest first", pid, (("entry",), {}))
    cmd("entry-version", "one saved version of an entry, with its values", pid, (("entry",), {}), (("version",), {"type": int}))
    cmd("compare-versions", "what changed from a saved version to now (or to another version)", pid, (("entry",), {}),
        (("version",), {"type": int}), (("--to",), {"type": int, "help": "compare with this version instead of the entry as it is now"}))
    cmd("comments", "an entry's comment threads, oldest first", pid, (("entry",), {}),
        (("--open",), {"action": "store_true", "help": "only threads that aren't resolved"}))
    cmd("mentionable", "the people a comment on the entry can mention with @name", pid, (("entry",), {}))
    cmd("comment", "comment on an entry (\"@Name\" mentions a project member), or reply in a thread", pid, (("entry",), {}),
        (("text",), {}), (("--field",), {"help": "the top-level field uid the comment is about"}),
        (("--reply-to",), {"help": "a comment id: reply in its thread"}))
    cmd("edit-comment", "change one of your comments", pid, (("entry",), {}), (("comment",), {"help": "comment id"}), (("text",), {}))
    cmd("delete-comment", "delete one of your comments", pid, (("entry",), {}), (("comment",), {"help": "comment id"}))
    cmd("resolve-comment", "resolve a comment's thread", pid, (("entry",), {}), (("comment",), {"help": "comment id"}),
        (("--reopen",), {"action": "store_true", "help": "reopen it instead"}))
    cmd("presence", "who has the entry open in the app right now, viewing or editing", pid, (("entry",), {}))
    cmd("restore", "save an earlier version's values as the entry's newest version", pid, (("entry",), {}), (("version",), {"type": int}))
    cmd("exports", "an entry's recent exports", pid, (("entry",), {}))
    cmd("download-export", "save a finished export's file", pid, (("export",), {"help": "export id"}), (("--out",), {"help": "file or folder"}))
    cmd("workflow", "move an entry: in_review, approved, draft or one of the project's own stages", pid, (("entry",), {}),
        (("to",), {"help": "the stage: in_review, approved, draft, or a stage's name (see stages)"}), (("--comment",), {}))
    roles_arg = {"help": "roles (keys or names), comma-separated; owners always may"}
    cmd("stages", "a project's workflow: every stage in order, and its own stages with who may move entries in and out", pid)
    cmd("add-stage", "add a review stage between In review and Approved (owners)", pid, (("name",), {}),
        (("--moved-in-by",), roles_arg), (("--moved-out-by",), roles_arg), (("--before",), {"help": "before this stage of its own (default: last)"}))
    cmd("change-stage", "rename one of the project's own stages, change who may move entries in or out, or move it", pid,
        (("stage",), {"help": "its name or key"}), (("--name",), {}), (("--moved-in-by",), roles_arg), (("--moved-out-by",), roles_arg),
        (("--before",), {"help": "move it before this stage of its own"}), (("--last",), {"action": "store_true", "help": "move it last"}))
    cmd("remove-stage", "remove one of the project's own stages (no entries may be in it)", pid, (("stage",), {"help": "its name or key"}))
    cmd("duplicate-entry", "duplicate a live entry as a new draft", pid, (("entry",), {}),
        (("--title",), {"help": "override the copy's title"}),
        (("--no-translations",), {"action": "store_true", "help": "skip copying translations"}))
    cmd("where-used", "list live entries that reference this entry", pid, (("entry",), {}))
    cmd("publish-check", "check outgoing references before publishing", pid, (("entry",), {}),
        (("--env",), {"default": "production", "help": "target environment uid"}))
    cmd("publish", "publish the saved entry", pid, (("entry",), {}),
        (("--env",), {"default": "production", "help": "comma-separated environment uids"}),
        (("--locales",), {"help": "comma-separated locale codes to publish (default: all languages)"}),
        (("--with-references",), {"action": "store_true", "help": "also publish unpublished or outdated referenced entries atomically"}))
    cmd("unpublish", "take an entry off environments", pid, (("entry",), {}),
        (("--env",), {"default": "production"}),
        (("--locales",), {"help": "comma-separated locale codes to unpublish (default: all languages)"}))
    at = (("--at",), {"required": True, "help": "when: ISO 8601, e.g. 2026-12-24T09:00 (local time) or 2026-12-24T15:00Z"})
    cmd("schedule-publish", "publish the entry later, as saved then", pid, (("entry",), {}), at, (("--env",), {"default": "production", "help": "comma-separated environment uids"}))
    cmd("schedule-unpublish", "take the entry off environments later", pid, (("entry",), {}), at, (("--env",), {"default": "production", "help": "comma-separated environment uids"}))
    cmd("scheduled", "scheduled publishing: upcoming and recent", pid, (("--entry",), {"help": "only this entry's"}))
    cmd("cancel-scheduled", "cancel a scheduled publish or unpublish", pid, (("scheduled",), {"help": "scheduled action id"}))
    rid = (("release",), {"help": "release id"})
    cmd("releases", "the project's content releases, newest first", pid, (("--entry",), {"help": "only the ones holding this entry"}))
    cmd("release", "one release, with the entries in it", pid, rid)
    cmd("create-release", "a named set of entries that go out together to one environment", pid, (("name",), {}),
        (("--env",), {"default": "production", "help": "the environment uid"}), (("--description",), {"default": ""}))
    cmd("update-release", "change a release's name, environment or description", pid, rid,
        (("--name",), {}), (("--env",), {"help": "the environment uid"}), (("--description",), {}))
    cmd("add-to-release", "add entries to a release, to be published (default) or unpublished with it", pid, rid,
        (("entries",), {"nargs": "+", "help": "entry ids"}), (("--unpublish",), {"action": "store_true", "help": "unpublish them with the release instead"}))
    cmd("remove-from-release", "take an entry out of a release", pid, rid, (("entry",), {}))
    cmd("run-release", "send a release out now; if an entry can't go, nothing goes and the problems come back", pid, rid)
    cmd("schedule-release", "send a release out at a time instead", pid, rid,
        (("--at",), {"required": True, "help": "when: ISO 8601, e.g. 2026-12-24T09:00 (local time) or 2026-12-24T15:00Z"}))
    cmd("unschedule-release", "cancel a release's schedule; it stays open", pid, rid)
    cmd("delete-release", "delete a release (its entries are untouched)", pid, rid)
    cmd("bulk", "do one thing to many entries at once (at most 100); skipped ones say why", pid,
        (("action",), {"choices": list(BULK_ACTIONS)}),
        (("--ids",), {"help": "comma-separated entry ids"}), (("--content-type",), {"help": "or pick every entry of this content type..."}),
        (("--stage",), {"help": "...in this stage (draft, in_review, approved, or a stage's name)"}),
        (("--mine",), {"action": "store_true", "help": "...that you created (in the Trash: that you deleted)"}),
        (("--to",), {"help": "move: the stage to move them to (its name, or in_review, approved, draft)"}),
        (("--env",), {"default": "production", "help": "publish / unpublish: comma-separated environment uids"}),
        (("--at",), {"help": "publish / unpublish later: ISO 8601, e.g. 2026-12-24T09:00 (local time)"}))
    cmd("upload", "upload a file to the asset library", pid, (("file",), {}), (("--folder",), {"help": "into this folder (id or name)"}))
    cmd("assets", "a project's files, newest first", pid, (("--search",), {}),
        (("--kind",), {"choices": ["image", "video", "audio", "document"]}),
        (("--tag",), {"help": "filter by tag"}),
        (("--folder",), {"help": "only this folder's files (id or name), or none: files in no folder"}),
        (("--limit",), {"type": int, "default": 48}))
    cmd("folders", "a project's asset folders, with how many files each holds", pid)
    cmd("create-folder", "make an asset folder", pid, (("name",), {}), (("--parent",), {"help": "parent folder id or name"}))
    cmd("rename-folder", "rename or move an asset folder (its files stay in it)", pid, (("folder",), {"help": "id or name"}),
        (("name",), {"nargs": "?"}), (("--parent",), {"help": "new parent folder id or name"}),
        (("--top-level",), {"action": "store_true", "help": "move folder to top level"}))
    cmd("delete-folder", "delete an empty asset folder", pid, (("folder",), {"help": "id or name"}))
    cmd("move-assets", "move files into a folder, or out of their folder", pid, (("assets",), {"nargs": "+", "help": "ids, titles or file names"}),
        (("--folder",), {"help": "id or name"}), (("--no-folder",), {"action": "store_true", "help": "out of any folder"}))
    cmd("asset", "one file, with the entries using it", pid, (("asset",), {"help": "id, title or file name"}))
    cmd("update-asset", "change a file's title, alt text, tags, copyright, credit, or focal point", pid, (("asset",), {}),
        (("--title",), {}), (("--alt",), {}), (("--tags",), {"help": "comma-separated tags"}),
        (("--copyright",), {"dest": "copyright_text"}), (("--credit",), {}),
        (("--focal-point",), {"help": "x,y between 0 and 1 (images only)"}),
        (("--clear-focal-point",), {"action": "store_true"}))
    cmd("replace-asset", "replace a file (entries using it get the new one)", pid, (("asset",), {}), (("file",), {}))
    cmd("download-asset", "save a file; images optionally resized or converted", pid, (("asset",), {}), (("--out",), {"help": "file or folder"}),
        (("--width",), {"type": int}), (("--height",), {"type": int}), (("--fit",), {"choices": ["cover", "contain", "inside"]}),
        (("--fp",), {"help": "focal point override x,y"}), (("--format",), {"choices": ["jpeg", "png", "webp", "avif"]}))
    cmd("delete-asset", "move a file to Asset Trash, or permanently delete from Trash with --forever", pid,
        (("asset",), {}), (("--forever",), {"action": "store_true", "help": "permanently delete from Asset Trash"}))
    cmd("asset-trash", "list files in the project's Asset Trash", pid)
    cmd("restore-asset", "restore a file from the Asset Trash", pid, (("asset_id",), {"help": "trashed asset id"}))
    cmd("empty-asset-trash", "permanently delete all files in the Asset Trash", pid)
    cmd("templates", "a project's document templates", pid, (("--content-type",), {}))
    cmd("create-template", "a block template (optionally from JSON {layout, theme, page})", pid, (("content_type",), {}), (("name",), {}),
        (("--definition",), {"help": "JSON, @file or -"}))
    cmd("upload-word-template", "upload a .docx with {{placeholders}} as a template", pid, (("content_type",), {}), (("name",), {}), (("file",), {}))
    cmd("upload-markdown-template", "upload a .md with {{placeholders}} as a template (makes Markdown exports)", pid, (("content_type",), {}),
        (("name",), {}), (("file",), {}))
    cmd("template", "one template, with its layout (block) or placeholders (Word, Markdown)", pid, (("template",), {"help": "id or name"}))
    cmd("update-template", "save changes to a template (JSON with any of name, layout, theme, page)", pid, (("template",), {}),
        (("changes",), {"help": "JSON, @file or -"}))
    cmd("delete-template", "delete a template (earlier exports keep their files)", pid, (("template",), {}))
    cmd("download-word-template", "save a Word template's .docx", pid, (("template",), {}), (("--out",), {"help": "file or folder"}))
    cmd("replace-word-template", "replace a Word template's .docx", pid, (("template",), {}), (("file",), {}))
    cmd("starter-word-file", "download a .docx with every placeholder of a content type", pid, (("content_type",), {}), (("out",), {}))
    cmd("download-markdown-template", "save a Markdown template's .md", pid, (("template",), {}), (("--out",), {"help": "file or folder"}))
    cmd("replace-markdown-template", "replace a Markdown template's .md", pid, (("template",), {}), (("file",), {}))
    cmd("starter-markdown-file", "download a .md with every placeholder of a content type", pid, (("content_type",), {}), (("out",), {}))
    cmd("export", "export an entry and save the file (md: the .md, or a zip with its pictures when it shows any)", pid, (("entry",), {}),
        (("--format",), {"choices": ["docx", "pdf", "md"], "default": "docx"}),
        (("--template",), {"help": "template id or name (default: the generated one)"}), (("--locale",), {}), (("--out",), {"help": "file or folder"}))
    table_args = ((("--sheet",), {"help": "sheet name or number (default: the first with data)"}),
                  (("--range",), {"dest": "cells", "help": "cells to use, e.g. A1:D20 or B:D"}),
                  (("--no-header",), {"action": "store_true", "help": "the first row is data, not column names"}))
    cmd("read-spreadsheet", "the sheets of an .xlsx, .csv or .tsv file, as the app reads them", pid, (("file",), {}),
        (("--sheet",), {"help": "only this sheet (name or number)"}), (("--max-rows",), {"type": int, "default": 50, "help": "rows to show per sheet (default 50)"}))
    cmd("read-table", "a spreadsheet as a table field value {header, rows} (for create-entry values)", pid, (("file",), {}), *table_args,
        (("--columns",), {"help": "a field's fixed columns, comma-separated, matched by name"}))
    cmd("import-table", "read a spreadsheet into an entry's table field and save it", pid, (("entry",), {}),
        (("field",), {"help": "the table field's uid (group.uid inside a group)"}), (("file",), {}), *table_args,
        (("--append",), {"action": "store_true", "help": "add the rows after the table's own instead of replacing it"}))
    cmd("export-table", "save an entry's table field as an Excel (.xlsx) or CSV file", pid, (("entry",), {}),
        (("field",), {"help": "the table field's uid (group.uid inside a group)"}),
        (("--format",), {"choices": ["xlsx", "csv"], "default": "xlsx"}), (("--out",), {"help": "file or folder"}))
    cmd("entry-columns", "the columns a content type's entries can be exported to a spreadsheet with", pid, (("content_type",), {}))
    cmd("export-entries", "save entries of one content type as an Excel (.xlsx) or CSV file, a row per entry", pid,
        (("content_type",), {}), (("--ids",), {"help": "only these entry ids, comma-separated (default: all of the content type)"}),
        (("--columns",), {"help": "column keys or labels from entry-columns, comma-separated (default: every field's)"}),
        (("--format",), {"choices": ["xlsx", "csv"], "default": "xlsx"}), (("--locale",), {}), (("--out",), {"help": "file or folder"}),
        (("--stage",), {"help": "without --ids: only entries at this stage (draft, in_review, approved, or a stage's name)"}),
        (("--mine",), {"action": "store_true", "help": "without --ids: only entries you created"}),
        (("--search",), {"help": "without --ids: only entries with this in their title or text fields"}))
    cmd("import-entries", "make (or, with --update, update) entries of one content type from an Excel (.xlsx) or CSV file in the export's columns", pid,
        (("content_type",), {}), (("file",), {}),
        (("--update",), {"action": "store_true", "help": "rows with an Entry ID update that entry (default: such rows are a problem)"}),
        (("--preview",), {"action": "store_true", "help": "only say what each row would do and what's wrong with it; save nothing"}),
        (("--skip-problems",), {"action": "store_true", "help": "import the other rows when some have problems"}))
    cmd("render-diagram", "draw a .drawio file as OpenCMS prints it (checks it; --out saves the PNG)", pid, (("file",), {}),
        (("--out",), {"help": "save the rendered PNG here"}))
    cmd("import-diagram", "put a .drawio file in an entry's diagram field, or add it to a rich text field, and save it", pid, (("entry",), {}),
        (("field",), {"help": "the diagram or rich text field's uid (group.uid inside a group)"}), (("file",), {}),
        (("--out",), {"help": "save the rendered PNG here"}),
        (("--replace",), {"type": int, "help": "rich text: replace the text's diagram number N (1 is the first) instead of adding one at the end"}),
        (("--caption",), {"help": "the caption printed under it (a replaced diagram keeps its own unless given; \"\" removes it)"}))
    cmd("set-caption", "set the caption printed under an image, a diagram, or a picture in rich text, and save the entry", pid, (("entry",), {}),
        (("field",), {"help": "the image, file, diagram or rich text field's uid (group.uid inside a group)"}),
        (("caption",), {"help": "the caption (\"\" removes it)"}),
        (("--number",), {"type": int, "help": "a list of images, or rich text: which picture (default 1; rich text counts images and diagrams)"}))
    cmd("export-diagram", "save an entry's diagram field, or a diagram in a rich text field, as a .drawio file", pid, (("entry",), {}),
        (("field",), {"help": "the diagram or rich text field's uid (group.uid inside a group)"}), (("--out",), {"help": "file or folder"}),
        (("--number",), {"type": int, "help": "rich text: which of the text's diagrams (default 1)"}))
    cmd("blueprints", "blueprints a project can add", pid)
    cmd("install-blueprint", "add a blueprint to a project, as a copy", pid, (("blueprint",), {"help": "its id, uid or title"}))
    cmd("api", "any other API call: METHOD /path (under /api)", (("method",), {}), (("path",), {}),
        (("--data",), {"help": "JSON body, @file or -"}), (("--file",), {"help": "send this file as the raw body"}),
        (("--content-type",), {"dest": "ctype"}), (("--query",), {"action": "append", "default": [], "help": "key=value (repeatable)"}),
        (("--out",), {"help": "save a binary response here"}))
    args = ap.parse_args(argv)

    try:
        if args.cmd == "configure":
            result: Any = configure(args)
        else:
            g = OpenCMS(getattr(args, "url", None), getattr(args, "token", None))
            project = lambda: g.find_project(args.project)["id"]  # noqa: E731
            c = args.cmd
            if c == "whoami": result = g.me()
            elif c == "teams": result = g.teams()
            elif c == "projects": result = g.projects(args.team)
            elif c == "create-project": result = g.create_project(args.team, args.name, args.description)
            elif c == "delete-project": result = g.delete_project(project(), args.confirm)
            elif c == "content-types": result = g.content_types(project())
            elif c == "content-type": result = g.content_type(project(), args.uid)
            elif c == "create-content-type":
                defn = read_json(args.definition)
                if args.singleton:
                    defn = {**defn, "singleton": True}
                result = g.create_content_type(project(), defn)
            elif c == "update-content-type":
                changes = read_json(args.changes)
                if args.singleton is not None:
                    changes = {**changes, "singleton": args.singleton}
                result = g.update_content_type(project(), args.uid, changes, args.acknowledge, args.remove_from_templates)
            elif c == "move-field":
                result = g.move_field(project(), args.content_type, args.field, args.into, args.after, args.acknowledge, args.global_field)
            elif c == "copy-field":
                to_pid = g.find_project(args.to_project)["id"] if args.to_project else None
                result = g.copy_field(project(), args.source, args.field, args.to, to_pid, args.into, args.after, args.acknowledge)
            elif c == "markdown-field": result = g.markdown_field(project(), args.schema, args.field, not args.off)
            elif c == "unique-field": result = g.unique_field(project(), args.content_type, args.field, not args.off)
            elif c == "auto-id-field":
                result = g.auto_id_field(project(), args.content_type, args.field, args.prefix, args.digits, args.start, args.recount,
                                         args.parent, args.children, args.acknowledge)
            elif c == "print-as-table": result = g.print_as_table(project(), args.content_type, args.field, not args.off)
            elif c == "taxonomies": result = g.taxonomies(project())
            elif c == "taxonomy": result = g.taxonomy(project(), args.uid)
            elif c == "create-taxonomy": result = g.create_taxonomy(project(), read_json(args.definition))
            elif c == "update-taxonomy": result = g.update_taxonomy(project(), args.uid, read_json(args.changes))
            elif c == "delete-taxonomy": result = g.delete_taxonomy(project(), args.uid)
            elif c == "global-fields": result = g.global_fields(project())
            elif c == "create-global-field": result = g.create_global_field(project(), read_json(args.definition))
            elif c == "global-field": result = g.global_field(project(), args.uid)
            elif c == "reusable-blocks": result = g.reusable_blocks(project())
            elif c == "reusable-block": result = g.reusable_block(project(), args.uid)
            elif c == "create-reusable-block": result = g.create_reusable_block(project(), read_json(args.definition))
            elif c == "update-reusable-block": result = g.update_reusable_block(project(), args.uid, read_json(args.changes))
            elif c == "delete-reusable-block": result = g.delete_reusable_block(project(), args.uid)
            elif c == "add-reusable-block": result = g.add_reusable_block(project(), args.content_type, args.blocks_field, args.block, args.as_uid, args.name)
            elif c == "reusable-block-updates": result = g.reusable_block_updates(project(), args.uid)
            elif c == "apply-reusable-block":
                result = g.apply_reusable_block(project(), args.uid, [x.strip() for x in (args.content_types or "").split(",") if x.strip()] or None, args.acknowledge,
                                                args.remove_from_templates)
            elif c == "block-groups": result = g.block_groups(project())
            elif c == "block-group": result = g.block_group(project(), args.uid)
            elif c == "create-block-group": result = g.create_block_group(project(), read_json(args.definition))
            elif c == "update-block-group": result = g.update_block_group(project(), args.uid, read_json(args.changes))
            elif c == "delete-block-group": result = g.delete_block_group(project(), args.uid)
            elif c == "use-block-group": result = g.use_block_group(project(), args.content_type, args.blocks_field, args.group)
            elif c == "detach-block-group": result = g.detach_block_group(project(), args.content_type, args.blocks_field)
            elif c == "block-group-updates": result = g.block_group_updates(project(), args.uid)
            elif c == "apply-block-group":
                split = lambda v: [x.strip() for x in (v or "").split(",") if x.strip()] or None  # noqa: E731
                result = g.apply_block_group(project(), args.uid, split(args.content_types), split(args.fields), args.acknowledge, args.remove_from_templates)
            elif c == "update-global-field": result = g.update_global_field(project(), args.uid, read_json(args.changes), args.acknowledge, args.remove_from_templates)
            elif c == "content-type-from-entry":
                result = g.content_type_from_entry(project(), args.entry, args.title, args.uid, not args.no_copy)
            elif c == "delete-team": result = g.delete_team(g.find_team(args.team)["id"], args.confirm)
            elif c == "people": result = g.people()
            elif c in ("team-members", "add-team-member", "set-team-role", "remove-team-member"):
                tid = g.find_team(args.team)["id"]
                if c == "add-team-member": g.add_team_member(tid, args.person, args.role)
                elif c == "set-team-role": g.set_team_role(tid, args.person, args.role)
                elif c == "remove-team-member": g.remove_team_member(tid, args.person)
                result = g.team_members(tid)
            elif c == "my-access": result = g.my_access(project())
            elif c == "project-members": result = g.project_members(project())
            elif c == "add-project-member": result = g.add_project_member(project(), args.person, args.role)
            elif c == "set-project-role": result = g.set_project_role(project(), args.person, args.role)
            elif c == "remove-project-member": result = g.remove_project_member(project(), args.person)
            elif c == "create-team": result = g.create_team(args.name, args.description, args.owner)
            elif c == "update-team": result = g.update_team(args.team, args.name, args.description)
            elif c == "update-project": result = g.update_project(project(), args.name, args.description)
            elif c == "overview": result = g.overview(project())
            elif c in ("audit-log", "audit"):
                result = g.audit_log(project(), args.limit, args.before, args.action, args.actor_id, args.target_type, args.from_date, args.to_date, args.q)
            elif c == "export-audit":
                result = g.export_audit_log(project(), args.format, args.out, args.action, args.actor_id, args.target_type, args.from_date, args.to_date, args.q)
            elif c == "org-audit":
                result = g.org_audit_log(args.scope, args.project_id, args.team_id, args.limit, args.before, args.action, args.actor_id, args.target_type, args.from_date, args.to_date, args.q)
            elif c == "export-org-audit":
                result = g.export_org_audit_log(args.format, args.out, args.scope, args.project_id, args.team_id, args.action, args.actor_id, args.target_type, args.from_date, args.to_date, args.q)
            elif c == "library": result = g.library(args.team)
            elif c == "save-to-library": result = g.save_to_library(project(), args.kind, args.uid)
            elif c == "remove-from-library": result = g.remove_from_library(args.team, args.item)
            elif c == "users": result = g.users()
            elif c == "create-user": result = g.create_user(args.name, args.email, args.password, "org_admin" if args.org_admin else "member")
            elif c == "update-user":
                if args.activate and args.deactivate:
                    raise OpenCMSError(400, "Give --activate or --deactivate, not both")
                result = g.update_user(args.person, args.name, args.org_role, True if args.activate else False if args.deactivate else None)
            elif c == "unlock-user": result = g.unlock_user(args.person)
            elif c == "sign-out-user": result = g.sign_out_user(args.person)
            elif c == "reset-password": result = g.reset_password(args.person, args.password)
            elif c == "reset-user-mfa": result = g.reset_user_mfa(args.person)
            elif c == "mfa-status": result = g.mfa_status()
            elif c == "sso-providers": result = g.sso_providers()
            elif c == "create-sso-provider": result = g.create_sso_provider(read_json(args.json))
            elif c == "update-sso-provider": result = g.update_sso_provider(args.id, read_json(args.json))
            elif c == "delete-sso-provider": result = g.delete_sso_provider(args.id)
            elif c == "retention": result = g.retention()
            elif c == "set-retention": result = g.set_retention(retention_changes(args))
            elif c == "notifications": result = g.notifications(args.unread)
            elif c == "read-notifications": result = g.read_notifications(args.ids, args.all)
            elif c == "sessions": result = g.sessions()
            elif c == "end-session": result = g.end_session(args.session)
            elif c == "end-other-sessions": result = g.end_other_sessions()
            elif c == "environments": result = g.environments(project())
            elif c == "add-environment": result = g.create_environment(project(), args.uid, args.name, args.base_url)
            elif c == "rename-environment": result = g.rename_environment(project(), args.uid, args.name)
            elif c == "set-environment-url": result = g.update_environment(project(), args.uid, base_url=args.site_url, clear_base_url=args.clear)
            elif c == "delete-environment": result = g.delete_environment(project(), args.uid, args.confirm)
            elif c == "delivery-tokens": result = g.delivery_tokens(project())
            elif c == "create-delivery-token": result = g.create_delivery_token(project(), args.name, args.env, args.expires, args.preview)
            elif c == "revoke-delivery-token": result = g.revoke_delivery_token(project(), args.delivery_token)
            elif c == "delivery-entries":
                result = g.delivery_entries(args.delivery_token, args.content_type, args.search, args.only, args.except_fields, args.locale, args.limit, args.preview)
            elif c == "delivery-sync":
                result = g.delivery_sync(args.delivery_token, args.initial, args.sync_token, args.next_page_token, args.content_type, args.limit)
            elif c == "delivery-graphql":
                result = g.delivery_graphql(args.delivery_token, args.query, read_json(args.variables) if args.variables else None, args.preview)
            elif c == "webhooks": result = g.webhooks(project())
            elif c == "create-webhook":
                csv = lambda v: [x.strip() for x in v.split(",") if x.strip()]  # noqa: E731
                hdrs = read_json(args.headers) if args.headers else None
                result = g.create_webhook(project(), args.name, args.webhook_url, csv(args.events), csv(args.env), not args.disabled, csv(args.content_types), hdrs)
            elif c == "update-webhook": result = g.update_webhook(project(), args.webhook, read_json(args.changes))
            elif c == "rotate-webhook-secret": result = g.rotate_webhook_secret(project(), args.webhook)
            elif c == "delete-webhook": result = g.delete_webhook(project(), args.webhook)
            elif c == "test-webhook": result = g.test_webhook(project(), args.webhook)
            elif c == "webhook-deliveries": result = g.webhook_deliveries(project(), args.webhook)
            elif c == "retry-webhook-delivery": result = g.retry_webhook_delivery(project(), args.webhook, args.delivery_id)
            elif c == "notification-channels": result = g.notification_channels(project())
            elif c == "create-notification-channel":
                csv = lambda v: [x.strip() for x in v.split(",") if x.strip()]  # noqa: E731
                result = g.create_notification_channel(project(), args.name, args.channel_type, args.webhook_url, csv(args.events), not args.disabled)
            elif c == "update-notification-channel": result = g.update_notification_channel(project(), args.channel, read_json(args.changes))
            elif c == "test-notification-channel": result = g.test_notification_channel(project(), args.channel)
            elif c == "delete-notification-channel": result = g.delete_notification_channel(project(), args.channel)
            elif c == "types": result = g.types(project(), args.out)
            elif c == "languages": result = g.languages(project())
            elif c == "add-language": result = g.add_language(project(), args.code, args.name, args.fallback)
            elif c == "set-language":
                if args.fallback and args.no_fallback:
                    raise OpenCMSError(400, "Give --fallback or --no-fallback, not both")
                fallback: Any = None if args.no_fallback else args.fallback if args.fallback else ...
                result = g.update_language(project(), args.code, args.name, fallback)
            elif c == "remove-language": result = g.remove_language(project(), args.code, args.confirm)
            elif c == "roles": result = g.roles(project())
            elif c == "set-role":
                keys = lambda vs: [k.strip() for v in vs for k in v.split(",") if k.strip()]  # noqa: E731
                result = g.set_role_permissions(project(), args.role, keys(args.grant), keys(args.revoke), reset=args.reset)
            elif c == "limit-role":
                if sum([bool(args.content_types), args.all, args.none]) != 1:
                    raise OpenCMSError(400, "Give content type uids, --all or --none (one of them)")
                result = g.limit_role(project(), args.role, None if args.all else args.content_types)
            elif c == "create-role": result = g.create_role(project(), args.name, args.from_role)
            elif c == "rename-role": result = g.rename_role(project(), args.role, args.name)
            elif c == "delete-role": result = g.delete_role(project(), args.role)
            elif c in ("export-library", "import-library"):
                tid = g.find_team(args.team)["id"]
                split = lambda v: [x.strip() for x in v.split(",") if x.strip()] if v is not None else None  # noqa: E731
                if c == "export-library": result = g.export_library(tid, args.out, split(args.ids), split(args.sections))
                else: result = g.import_library(tid, args.file, args.preview, split(args.only), args.acknowledge)
            elif c in ("sections", "section", "create-section", "update-section", "delete-section", "move-section-field"):
                tid = g.find_team(args.team)["id"]
                if c == "sections": result = g.sections(tid)
                elif c == "section": result = g.section(tid, args.uid)
                elif c == "create-section": result = g.create_section(tid, read_json(args.definition), args.acknowledge)
                elif c == "update-section": result = g.update_section(tid, args.uid, read_json(args.changes), args.acknowledge)
                elif c == "move-section-field":
                    result = g.move_section_field(tid, args.section, args.field, args.into, args.after, args.acknowledge)
                else: result = g.delete_section(tid, args.uid, args.acknowledge)
            elif c == "add-page":
                result = g.add_page(project(), args.entry, args.section, read_json(args.values) if args.values else None, args.position)
            elif c == "entries": result = g.entries(project(), args.content_type, args.q, args.limit, 0, args.sort, args.publish_status, args.environment)
            elif c == "entry": result = g.entry(project(), args.entry)
            elif c == "create-entry": result = g.create_entry(project(), args.content_type, read_json(args.fields))
            elif c == "update-entry": result = g.update_entry(project(), args.entry, read_json(args.fields), merge=not args.replace)
            elif c == "recount-ids": result = g.recount_ids(project(), args.entry, args.field, args.mode)
            elif c == "translate-entry": result = g.translate_entry(project(), args.entry, args.locale, read_json(args.fields))
            elif c == "remove-translation": result = g.remove_translation(project(), args.entry, args.locale)
            elif c == "delete-entry": result = g.delete_entry(project(), args.entry, args.forever)
            elif c == "trash": result = g.trash(project())
            elif c == "restore-entry": result = g.restore_from_trash(project(), args.entry)
            elif c == "empty-trash": result = g.empty_trash(project())
            elif c == "history": result = g.entry_history(project(), args.entry)
            elif c == "entry-version": result = g.entry_version(project(), args.entry, args.version)
            elif c == "comments": result = g.comments(project(), args.entry, args.open)
            elif c == "mentionable": result = g.mentionable(project(), args.entry)
            elif c == "comment": result = g.comment(project(), args.entry, args.text, args.field, args.reply_to)
            elif c == "edit-comment": result = g.edit_comment(project(), args.entry, args.comment, args.text)
            elif c == "delete-comment": result = g.delete_comment(project(), args.entry, args.comment)
            elif c == "resolve-comment": result = g.resolve_comment(project(), args.entry, args.comment, args.reopen)
            elif c == "presence": result = g.presence(project(), args.entry)
            elif c == "compare-versions": result = g.compare_versions(project(), args.entry, args.version, args.to)
            elif c == "restore": result = g.restore_entry(project(), args.entry, args.version)
            elif c == "exports": result = g.entry_exports(project(), args.entry)
            elif c == "download-export": result = g.download_export(project(), args.export, args.out)
            elif c == "delete-content-type": result = g.delete_content_type(project(), args.uid)
            elif c == "content-type-history": result = g.content_type_versions(project(), args.uid)
            elif c == "delete-global-field": result = g.delete_global_field(project(), args.uid)
            elif c == "workflow": result = g.move_entry(project(), args.entry, args.to, args.comment)
            elif c == "stages": result = g.workflow_stages(project())
            elif c == "add-stage": result = g.add_stage(project(), args.name, split_list(args.moved_in_by), split_list(args.moved_out_by), args.before)
            elif c == "change-stage":
                result = g.change_stage(project(), args.stage, args.name, split_list(args.moved_in_by), split_list(args.moved_out_by), args.before, args.last)
            elif c == "remove-stage": result = g.remove_stage(project(), args.stage)
            elif c == "duplicate-entry":
                result = g.duplicate_entry(project(), args.entry, args.title, copy_translations=not args.no_translations)
            elif c == "where-used":
                result = g.where_used(project(), args.entry)
            elif c == "publish-check":
                result = g.publish_check(project(), args.entry, args.env)
            elif c == "publish":
                result = g.publish(project(), args.entry, args.env.split(","), include_references=bool(args.with_references), locales=split_list(args.locales))
            elif c == "unpublish": result = g.unpublish(project(), args.entry, args.env.split(","), locales=split_list(args.locales))
            elif c in ("schedule-publish", "schedule-unpublish"):
                result = g.schedule(project(), args.entry, c.removeprefix("schedule-"), args.env.split(","), args.at)
            elif c == "scheduled": result = g.scheduled(project(), args.entry)
            elif c == "cancel-scheduled": result = g.cancel_scheduled(project(), args.scheduled)
            elif c == "releases": result = g.releases(project(), args.entry)
            elif c == "release": result = g.release(project(), args.release)
            elif c == "create-release":
                result = g.create_release(project(), args.name, args.env, args.description or None)
            elif c == "update-release":
                result = g.update_release(project(), args.release, args.name, args.env, args.description)
            elif c == "add-to-release":
                result = g.add_to_release(project(), args.release, args.entries, "unpublish" if args.unpublish else "publish")
            elif c == "remove-from-release": result = g.remove_from_release(project(), args.release, args.entry)
            elif c == "run-release": result = g.run_release(project(), args.release)
            elif c == "schedule-release": result = g.schedule_release(project(), args.release, args.at)
            elif c == "unschedule-release": result = g.unschedule_release(project(), args.release)
            elif c == "delete-release": result = g.delete_release(project(), args.release)
            elif c == "bulk":
                result = g.bulk(project(), args.action, args.ids.split(",") if args.ids else None, args.content_type, args.stage,
                                args.mine, args.env.split(","), args.at, args.to)
            elif c == "upload": result = g.upload_asset(project(), args.file, args.folder)
            elif c == "folders": result = g.folders(project())
            elif c == "create-folder": result = g.create_folder(project(), args.name, args.parent)
            elif c == "rename-folder":
                parent_arg = "" if args.top_level else (args.parent if args.parent is not None else ...)
                result = g.rename_folder(project(), args.folder, args.name, parent_arg)
            elif c == "delete-folder": result = g.delete_folder(project(), args.folder)
            elif c == "move-assets":
                if bool(args.folder) == bool(args.no_folder):
                    raise OpenCMSError(400, "Give --folder <folder> or --no-folder")
                result = g.move_assets(project(), args.assets, args.folder)
            elif c == "templates": result = g.templates(project(), args.content_type)
            elif c == "template": result = g.template(project(), args.template)
            elif c == "update-template": result = g.update_template(project(), args.template, read_json(args.changes))
            elif c == "delete-template": result = g.delete_template(project(), args.template)
            elif c == "download-word-template": result = g.download_word_template(project(), args.template, args.out)
            elif c == "replace-word-template": result = g.replace_word_template(project(), args.template, args.file)
            elif c == "assets": result = g.assets(project(), args.search, args.kind, args.limit, folder=args.folder, tag=args.tag)
            elif c == "asset": result = g.asset(project(), args.asset)
            elif c == "update-asset":
                tags_arg = [t.strip() for t in args.tags.split(",") if t.strip()] if args.tags is not None else None
                fp_arg: dict | None = ...
                if args.clear_focal_point:
                    fp_arg = None
                elif args.focal_point:
                    parts = args.focal_point.split(",")
                    if len(parts) != 2:
                        raise OpenCMSError(400, "focal-point must be x,y (e.g. 0.5,0.3)")
                    fp_arg = {"x": float(parts[0]), "y": float(parts[1])}
                result = g.update_asset(project(), args.asset, args.title, args.alt, tags_arg, args.copyright_text, args.credit, fp_arg)
            elif c == "replace-asset": result = g.replace_asset(project(), args.asset, args.file)
            elif c == "download-asset": result = g.download_asset(project(), args.asset, args.out, args.width, args.height, args.format, args.fit, args.fp)
            elif c == "delete-asset": result = g.delete_asset(project(), args.asset, args.forever)
            elif c == "asset-trash": result = g.asset_trash(project())
            elif c == "restore-asset": result = g.restore_asset(project(), args.asset_id)
            elif c == "empty-asset-trash": result = g.empty_asset_trash(project())
            elif c == "create-template":
                result = g.create_template(project(), args.content_type, args.name, read_json(args.definition) if args.definition else None)
            elif c == "upload-word-template": result = g.upload_word_template(project(), args.content_type, args.name, args.file)
            elif c == "starter-word-file": result = {"path": g.starter_word_file(project(), args.content_type, args.out)}
            elif c == "upload-markdown-template": result = g.upload_markdown_template(project(), args.content_type, args.name, args.file)
            elif c == "download-markdown-template": result = g.download_markdown_template(project(), args.template, args.out)
            elif c == "replace-markdown-template": result = g.replace_markdown_template(project(), args.template, args.file)
            elif c == "starter-markdown-file": result = {"path": g.starter_markdown_file(project(), args.content_type, args.out)}
            elif c == "export": result = g.export(project(), args.entry, args.format, args.template, args.locale, args.out)
            elif c == "read-spreadsheet":
                sheets = g.read_spreadsheet(project(), args.file)
                if args.sheet:
                    sheets = [pick_sheet(sheets, args.sheet)]
                result = [{**s, "rowCount": len(s["rows"]), "rows": s["rows"][:args.max_rows]} for s in sheets]
            elif c == "read-table":
                columns = [x.strip() for x in args.columns.split(",")] if args.columns else None
                result = g.read_table(project(), args.file, args.sheet, args.cells, not args.no_header, columns)
            elif c == "import-table":
                result = g.import_table(project(), args.entry, args.field, args.file, args.sheet, args.cells, not args.no_header, args.append)
            elif c == "export-table": result = g.export_table(project(), args.entry, args.field, args.format, args.out)
            elif c == "entry-columns": result = g.entry_columns(project(), args.content_type)
            elif c == "export-entries":
                split = lambda v: [x.strip() for x in v.split(",") if x.strip()] if v else None  # noqa: E731
                result = g.export_entries(project(), args.content_type, split(args.ids), split(args.columns), args.format, args.locale, args.out,
                                          args.stage, args.mine, args.search)
            elif c == "import-entries":
                result = g.import_entries(project(), args.content_type, args.file, args.update, args.preview, args.skip_problems)
            elif c == "render-diagram": result = g.render_diagram(project(), args.file, args.out)
            elif c == "import-diagram": result = g.import_diagram(project(), args.entry, args.field, args.file, args.out, args.replace, args.caption)
            elif c == "set-caption": result = g.set_caption(project(), args.entry, args.field, args.caption, args.number)
            elif c == "export-diagram": result = g.export_diagram(project(), args.entry, args.field, args.out, args.number)
            elif c == "blueprints": result = g.blueprints(project())
            elif c == "install-blueprint": result = g.install_blueprint(project(), args.blueprint)
            else:  # api
                query = dict(q.split("=", 1) for q in args.query)
                if args.file:
                    result = g.upload(args.path, args.file, args.ctype, method=args.method.upper(), query=query or None)
                else:
                    raw = bool(args.out)
                    result = g.request(args.method, args.path, read_json(args.data) if args.data else None, query=query or None, raw=raw)
                    if raw:
                        Path(args.out).write_bytes(result)
                        result = {"path": str(Path(args.out).resolve()), "size": len(result)}
    except OpenCMSError as e:
        print(json.dumps(e.to_json(), indent=2, ensure_ascii=False), file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
