---
name: opencms
description: Work in a OpenCMS instance through its API - list teams and projects, create projects, define content types and global fields (schemas), create, edit, translate, review and publish entries, upload files, manage document templates, and export entries as Word, PDF or Markdown. Use whenever the user asks to do something in OpenCMS or with its content.
---

# OpenCMS

OpenCMS is a headless CMS: **teams** have **projects**; a project has **content types**
(schemas of fields), **entries** (content written against a content type), **document templates**
(how an entry prints as PDF / Word / Markdown), **assets** (files and images) and publishing environments.

Use `scripts/opencms.py` (Python 3, standard library only) for everything. It calls the API with a
**personal access token** and acts as the person who made it, with exactly their permissions.

## Setup (once)

1. The user creates a token in OpenCMS: their name in the top menu → **Access tokens** →
   **Create token**. It's shown once.
2. Ask for the token and the app's address. Local installs: `http://localhost:3001` (dev server)
   or `http://localhost:8080` (containers). Then save both:

   ```bash
   python3 scripts/opencms.py configure --url http://localhost:3001 --token gpat_...
   ```

   This checks them and saves `~/.opencms/config.json` (readable only by the user). Alternatively
   set `OPENCMS_URL` and `OPENCMS_TOKEN`. Never print the token back or write it into other files.

## Working

Every command prints JSON; errors go to stderr as `{"error", "status", "details"}` with exit code 1.
Run `python3 scripts/opencms.py --help` (or `<command> --help`) for all commands. Projects can be
given by id, slug or name.

```bash
python3 scripts/opencms.py projects
python3 scripts/opencms.py content-types "Demo Project"
python3 scripts/opencms.py content-type "Demo Project" meeting_notes        # schema and form steps
python3 scripts/opencms.py create-content-type "Demo Project" @press_release.json
python3 scripts/opencms.py create-project "Demo Team" "Intranet"           # team admins; you own it
python3 scripts/opencms.py update-global-field "Demo Project" address @address.json   # content types using it get it too
python3 scripts/opencms.py taxonomies "Demo Project"                       # project taxonomies and hierarchical terms
python3 scripts/opencms.py create-taxonomy "Demo Project" '{"name": "Categories", "terms": [{"uid": "engineering", "name": "Engineering"}]}'
python3 scripts/opencms.py update-taxonomy "Demo Project" categories '{"terms": [...]}'   # also delete-taxonomy
python3 scripts/opencms.py add-reusable-block "Demo Project" article body media_panel   # a reusable block as a block type of a blocks field
python3 scripts/opencms.py reusable-block-updates "Demo Project" media_panel   # what its latest version would change; then apply-reusable-block
python3 scripts/opencms.py create-block-group "Demo Project" '{"title": "Content blocks", "contentType": "report", "blocks": [...]}'   # a set of block options
python3 scripts/opencms.py use-block-group "Demo Project" report intro content_blocks   # a blocks field uses it (its own options kept); detach-block-group
python3 scripts/opencms.py block-group-updates "Demo Project" content_blocks   # fields on an older version; then apply-block-group --fields report.intro
python3 scripts/opencms.py blueprints "Demo Project"                       # built-in and team library items
python3 scripts/opencms.py install-blueprint "Demo Project" "Meeting notes"   # by id, uid or title, as a copy
python3 scripts/opencms.py create-entry "Demo Project" press_release @values.json
python3 scripts/opencms.py update-entry "Demo Project" <entry id> '{"summary": "New text"}'
python3 scripts/opencms.py workflow "Demo Project" <entry id> in_review   # or approved, draft, or a stage's name ("Legal review")
python3 scripts/opencms.py stages "Demo Project"                           # every stage in order; the project's own with who may move in and out
python3 scripts/opencms.py add-stage "Demo Project" "Legal review" --moved-in-by editor --moved-out-by "Legal reviewer"   # owners; --before <stage>
python3 scripts/opencms.py change-stage "Demo Project" "Legal review" --name "Legal sign-off"   # --moved-in-by, --moved-out-by, --before, --last
python3 scripts/opencms.py remove-stage "Demo Project" "Legal sign-off"     # only with no entries in it
python3 scripts/opencms.py bulk "Demo Project" move --to "Legal review" --content-type press_release --stage in_review
python3 scripts/opencms.py history "Demo Project" <entry id>               # saved versions; entry-version for one's values
python3 scripts/opencms.py compare-versions "Demo Project" <entry id> 3     # what changed since version 3 (--to N: against version N)
python3 scripts/opencms.py comments "Demo Project" <entry id>              # comment threads (--open: unresolved only)
python3 scripts/opencms.py comment "Demo Project" <entry id> "@Eddie Editor please check" --field summary   # or --reply-to <comment id>
python3 scripts/opencms.py resolve-comment "Demo Project" <entry id> <comment id>   # --reopen; edit-comment, delete-comment (your own), mentionable
python3 scripts/opencms.py presence "Demo Project" <entry id>              # who has it open in the app: viewing or editing
python3 scripts/opencms.py restore "Demo Project" <entry id> 3              # version 3's values, saved as the newest version
python3 scripts/opencms.py delete-entry "Demo Project" <entry id>          # only once the user has confirmed: to the Trash for
                                                                          # 30 days (also delete-content-type, delete-global-field, remove-translation)
python3 scripts/opencms.py trash "Demo Project"                            # deleted entries, when each is purged
python3 scripts/opencms.py restore-entry "Demo Project" <entry id>         # back from the Trash, as a draft
python3 scripts/opencms.py delete-entry "Demo Project" <entry id> --forever   # for good, with its history (entries.delete.any)
python3 scripts/opencms.py empty-trash "Demo Project"                      # everything in the Trash, for good
python3 scripts/opencms.py exports "Demo Project" <entry id>               # recent exports; download-export <id> --out ./
python3 scripts/opencms.py duplicate-entry "Demo Project" <entry id> [--title "New draft"] [--no-translations]
python3 scripts/opencms.py where-used "Demo Project" <entry id>            # live entries referencing this entry
python3 scripts/opencms.py publish-check "Demo Project" <entry id> --env production   # check unpublished/outdated references
python3 scripts/opencms.py publish "Demo Project" <entry id> --env staging,production [--with-references]
python3 scripts/opencms.py schedule-publish "Demo Project" <entry id> --at 2026-12-24T09:00 --env production   # later, as saved then
python3 scripts/opencms.py schedule-unpublish "Demo Project" <entry id> --at 2027-01-01T00:00Z   # --at: no zone = this computer's
python3 scripts/opencms.py scheduled "Demo Project"                        # upcoming and recent (--entry <id>); failed ones say why
python3 scripts/opencms.py cancel-scheduled "Demo Project" <scheduled id>
python3 scripts/opencms.py create-release "Demo Project" "Spring launch" --env production   # a named set of entries that go out
                                                                          # together; update-release, delete-release
python3 scripts/opencms.py add-to-release "Demo Project" <release id> <entry id> <entry id>   # --unpublish: what happens to each;
                                                                          # remove-from-release takes one out
python3 scripts/opencms.py releases "Demo Project" [--entry <id>]          # the project's releases, newest first; release <id> one
python3 scripts/opencms.py run-release "Demo Project" <release id>        # publish and unpublish every entry in it, all at once
python3 scripts/opencms.py schedule-release "Demo Project" <release id> --at 2026-12-24T09:00   # later; unschedule-release cancels
python3 scripts/opencms.py bulk "Demo Project" approve --ids <id>,<id>    # many at once (≤ 100): publish, unpublish (--env, --at),
                                                                          # submit, approve, return-to-draft, trash, restore, delete-forever
python3 scripts/opencms.py bulk "Demo Project" publish --content-type product --stage approved   # or picked by filters (--mine)
python3 scripts/opencms.py upload "Demo Project" ./photo.png               # → asset id for file fields
python3 scripts/opencms.py assets "Demo Project" --search harbor           # files; asset <id|title|name> for one (and its uses)
python3 scripts/opencms.py update-asset "Demo Project" photo.png --title "Harbor" --alt "Boats at the quay"
python3 scripts/opencms.py download-asset "Demo Project" Harbor --width 800 --format webp --out ./   # also replace-asset, delete-asset
python3 scripts/opencms.py create-folder "Demo Project" Logos             # folders: folders, rename-folder, delete-folder (empty ones only)
python3 scripts/opencms.py move-assets "Demo Project" logo.png mark.png --folder Logos   # or --no-folder; upload --folder, assets --folder <name|none>
python3 scripts/opencms.py template "Demo Project" "Press kit"             # layout (block) or placeholders (Word, Markdown); update-template
python3 scripts/opencms.py download-word-template "Demo Project" "Brief (Word)" --out ./   # then replace-word-template; delete-template
python3 scripts/opencms.py export "Demo Project" <entry id> --format md --out ./   # a .md; with pictures, a zip: <entry>.md + images/
python3 scripts/opencms.py starter-markdown-file "Demo Project" brief ./brief.md   # every placeholder; then upload-markdown-template
python3 scripts/opencms.py upload-markdown-template "Demo Project" brief "Brief notes" ./brief.md   # also download-/replace-markdown-template
python3 scripts/opencms.py import-table "Demo Project" <entry id> budget ./costs.xlsx   # spreadsheet → table field
python3 scripts/opencms.py export-table "Demo Project" <entry id> budget --out ./      # table field → .xlsx (or --format csv)
python3 scripts/opencms.py entry-columns "Demo Project" product                 # what entries can be exported with
python3 scripts/opencms.py entries "Demo Project" --search "north pier"   # titles and text fields; match: {field, text} says where
python3 scripts/opencms.py export-entries "Demo Project" product --columns title,price --out ./   # entries → .xlsx, a row each
python3 scripts/opencms.py export-entries "Demo Project" product --stage approved --format csv     # only approved ones (also --mine, --search)
python3 scripts/opencms.py import-entries "Demo Project" product ./products.xlsx --preview   # a row each → drafts; --preview saves nothing
python3 scripts/opencms.py import-entries "Demo Project" product ./product.xlsx --update     # rows with an Entry ID update it (--skip-problems)
python3 scripts/opencms.py render-diagram "Demo Project" ./flow.drawio --out flow.png   # check a draw.io diagram
python3 scripts/opencms.py import-diagram "Demo Project" <entry id> process_flow ./flow.drawio   # → diagram field
python3 scripts/opencms.py import-diagram "Demo Project" <entry id> body ./flow.drawio   # → end of a rich text field (--replace N)
python3 scripts/opencms.py export-diagram "Demo Project" <entry id> process_flow --out ./   # diagram field → .drawio
python3 scripts/opencms.py set-caption "Demo Project" <entry id> hero "The new pier at dawn"   # printed under the picture (--number N in lists and rich text)
python3 scripts/opencms.py print-as-table "Demo Project" sdp revision_history   # a group list → a table in Word / PDF
python3 scripts/opencms.py markdown-field "Demo Project" sdp summary   # text holds Markdown: previewed, printed formatted (--off)
python3 scripts/opencms.py unique-field "Demo Project" product sku    # no two entries may share a value (--off)
python3 scripts/opencms.py auto-id-field "Demo Project" plan tasks --prefix "CAD-" --digits 3   # each item numbered CAD-001…
                                                                          # (--start, --recount automatic, --parent, --children)
python3 scripts/opencms.py recount-ids "Demo Project" <entry id> tasks --mode order   # number them again: close the gaps (default) or by list order
python3 scripts/opencms.py move-field "Demo Project" sdp phase --into details   # entries' values move with it
python3 scripts/opencms.py copy-field "Demo Project" sdp contacts --to press_release --after title   # a field (and all in it) into another schema
python3 scripts/opencms.py sections "Demo Team"                                  # page types of flexible documents
python3 scripts/opencms.py add-page "Demo Project" <entry id> text --values '{"title": "Background"}'
python3 scripts/opencms.py content-type-from-entry "Demo Project" <entry id> "Quarterly report"   # flexible → fixed
python3 scripts/opencms.py export-library "Demo Team" --out ./                  # library + sections → file
python3 scripts/opencms.py import-library "Other Team" ./demo-library.json --preview   # then without --preview
python3 scripts/opencms.py export "Demo Project" <entry id> --format docx --out ./out/
python3 scripts/opencms.py team-members "Demo Team"                        # members and team roles
python3 scripts/opencms.py add-team-member "Demo Team" ada@example.com --role team_admin   # someone from `people`
python3 scripts/opencms.py set-team-role "Demo Team" ada@example.com member   # team_owner | team_admin | member
python3 scripts/opencms.py my-access "Demo Project"                       # your role and permissions there
python3 scripts/opencms.py project-members "Demo Project"                 # members and their roles
python3 scripts/opencms.py add-project-member "Demo Project" ada@example.com --role editor   # someone on the project's team
python3 scripts/opencms.py set-project-role "Demo Project" ada@example.com "Legal reviewer"   # a default or custom role
python3 scripts/opencms.py languages "Demo Project"                       # the default language and the others
python3 scripts/opencms.py add-language "Demo Project" fr-ca "Canadian French" --fallback fr-fr   # set-language to rename / change fallback
python3 scripts/opencms.py remove-language "Demo Project" fr-ca          # says what would go; then --confirm fr-ca (deletes its translations)
python3 scripts/opencms.py roles "Demo Project"                           # what each role may do (owners change them)
python3 scripts/opencms.py set-role "Demo Project" editor --revoke entries.delete.any --grant templates.manage   # or --reset
python3 scripts/opencms.py limit-role "Demo Project" author press_release blog_post   # or --all, or --none (read only)
python3 scripts/opencms.py create-role "Demo Project" "Legal reviewer" --from editor   # rename-role, delete-role
python3 scripts/opencms.py environments "Demo Project"                     # add-environment [--base-url], rename-environment, set-environment-url [--clear], delete-environment (--confirm)
python3 scripts/opencms.py create-delivery-token "Demo Project" "Website" --env production [--preview]   # shown once; --preview mints gpt_ for /v1/preview drafts
python3 scripts/opencms.py create-webhook "Demo Project" "Search" https://example.com/hook --events entry.published   # secret shown once
python3 scripts/opencms.py test-webhook "Demo Project" Search               # then webhook-deliveries; update-webhook, delete-webhook
python3 scripts/opencms.py types "Demo Project" --out ./                    # the Delivery API's TypeScript types
python3 scripts/opencms.py update-project "Demo Project" --description "…"  # update-team, create-team (org admins)
python3 scripts/opencms.py save-to-library "Demo Project" content_type sdp  # library, remove-from-library (team admins)
python3 scripts/opencms.py audit-log "Demo Project" --limit 20             # who did what, newest first
python3 scripts/opencms.py users                                           # org admins: create-user, update-user --deactivate
python3 scripts/opencms.py unlock-user pat@example.com                     # org admins: sign-in paused by wrong passwords (signInLockedUntil)
python3 scripts/opencms.py sign-out-user pat@example.com                   # org admins: end every browser session (tokens keep working)
python3 scripts/opencms.py reset-password pat@example.com 'Temp0rary-Pass!'  # org admins: a temporary password they must change at next sign-in
python3 scripts/opencms.py sessions                                        # where you're signed in; end-session <id|device>, end-other-sessions
python3 scripts/opencms.py retention                                       # org admins: how long the daily clean-up keeps each kind of record
python3 scripts/opencms.py set-retention --audit-log 365 --exports forever  # org admins: days or forever; --jobs, --webhook-deliveries, --scheduled-actions, --entry-history, --notifications
python3 scripts/opencms.py notifications --unread                          # your notifications (the bell), newest first; read-notifications <id…> | --all
python3 scripts/opencms.py delete-project "Old Project"              # what deleting it would delete (nothing deleted)
python3 scripts/opencms.py delete-project "Old Project" --confirm old-project   # deletes it and all it holds (owners)
python3 scripts/opencms.py delete-team "Old Team"                    # what deleting it would delete (nothing deleted)
python3 scripts/opencms.py delete-team "Old Team" --confirm old-team # deletes it and all it holds (team owners)
python3 scripts/opencms.py api GET /projects/<id>/members                   # anything else
```

The `api` command reaches every endpoint the app uses (see `reference/api.md`). In Python:
`from opencms import OpenCMS; g = OpenCMS(); g.create_entry(pid, "press_release", {...})`.

## Rules

- **Read before you write.** Fetch the content type before creating entries, so field uids and
  value shapes are right. Updates are applied over the current version automatically.
- **Validation errors are specific.** A 400 lists issues with a path (`details.issues` for schemas,
  `details.errors` for entry fields, keyed like `contacts.0.email`). Fix those and retry.
- **Slowing down is automatic.** Past the API's requests a minute (1000 unless the CMS sets
  another limit; a token's requests count for the address they come from), a call gets 429
  `rate_limited` with `Retry-After`. `opencms.py` and the connector wait that long, at most a
  minute, and send it once more, so a long job just pauses. If a command still fails with it,
  wait `details.retryAfter` seconds before going on, and run bulk work one command at a time.
- **Breaking changes need the user's OK.** Changing a content type in a way that could hide or
  invalidate existing entries returns 409 with `details.code = "breaking_changes"` and the list of
  changes. Show the user the list; only then rerun with `--acknowledge`. When removed fields are
  still printed by document templates, `details.templateFields` names them (with `entriesWithValue`
  and the templates): ask whether to take them out of the templates too, and if so add
  `--remove-from-templates`. The same goes for `update-global-field` and `apply-reusable-block`
  (each entry there names its `contentType`).
- **Ask before deleting or publishing.** Deleting entries, content types or templates, and
  publishing to production, change what other people and websites see. A deleted entry goes to
  the Trash for 30 days (`restore-entry` brings it back); `delete-entry --forever` and
  `empty-trash` can't be undone, so ask for those separately. A content type whose entries are in
  the Trash still can't be deleted (409 `has_entries`, `trashedCount`). Scheduling a publish
  (`schedule-publish`) counts as publishing: confirm the time and the environments with the user,
  saying which time zone the time is in. A `bulk` action is the same as doing it to each entry:
  confirm which entries (list their titles) before publishing, trashing or deleting forever, and
  show the user its `summary` and the reason each skipped entry gives.
- **Releases go out all at once or not at all.** `run-release` (and `schedule-release`, at its time)
  publishes or unpublishes every entry in the release together, after checking each one (the rights
  to publish or unpublish it, that it's complete and not in the Trash): if any entry can't go,
  nothing goes, and the error's `details.problems` say why, entry by entry. Show the user the
  problems, fix them and send it again. Confirm the environment — and the time, for a scheduled
  release — as for publishing. A scheduled release that can't go is open again, with `failure`.
- **Deleting a team or a project deletes everything in it**: a project's entries, content types,
  templates, assets and files (a team: every project, plus its library and sections), and can't
  be undone. Run `delete-project` / `delete-team` without `--confirm` first, show the user the
  summary, and pass `--confirm <slug>` only after they confirm by giving the slug.
- **Signing out is only when asked.** `end-other-sessions` signs the user out of every browser,
  including the one they're using (Claude's token isn't a session, so none is "this one");
  `sign-out-user` does the same to someone else. Say so first. Tokens keep working either way.
- **Mentions notify people.** "@Name" in a comment tells that project member; mention someone
  only when the user asks to, and use `mentionable` for the exact names.
- **Entries follow the project's workflow stages.** With stages of its own, an entry in review
  is sent on stage by stage ("Send to Legal review"), not approved at once; the entry's
  `actions.transitions` list where you may move it next. Removing a stage needs it empty.
- **Check who's editing before changing an entry.** Run `presence` first: if `editing` is above
  0, someone is changing it in the app right now and your save would make their next save a
  conflict (they lose what they typed since). Tell the user who, and go ahead only if they say so.
- **Show what restoring changes.** Before `restore`, run `compare-versions` for that version and
  show the user its changes (each field's `before` and `after`); restore only once they agree.
- **Shortening a retention period deletes records for good** at the next daily clean-up (the
  audit log, entry history, export files): `set-retention` only when asked, and say what the
  new period removes first. History always keeps each entry's latest 20 versions.
- **Resetting a password is only when asked.** `reset-password` signs the person out everywhere
  and gives them a temporary password (it must meet the password rules: 10+ characters with
  upper and lower case, a number and a symbol) that they must replace when they next sign in;
  the user passes it on, so show it to them. `create-user` passwords are temporary the same way.
- **A 403 `password_change_required`** means the token's owner was given a temporary password:
  nothing works through the token until they choose a new one in the app (`whoami` shows
  `mustChangePassword`). Tell the user; don't retry.
- A 403 means the token's owner lacks that permission in the project; a 404 can also mean they
  aren't in the project. Say so rather than retrying.
- Drafts may leave required fields empty; submitting for review and publishing need them filled.
- **Tables come from files.** Fill `table` fields with `import-table` / `read-table` from the
  spreadsheet or CSV, never by retyping cells; a table in a document being imported is saved as a
  CSV first (**opencms-spreadsheet-import** and **opencms-document-import** skills).
- **Flexible documents grow page by page.** A content type with a blocks field marked
  `library: true` takes its pages from the team's sections: add pages with `add-page` (one section
  each) rather than asking for a new content type. When a document needs a kind of page the team
  doesn't have, suggest a new section to a team admin (`create-section`); it reaches every project
  of the team (see "Flexible documents" in `reference/content-model.md`).
- **Block groups change fields only when asked.** When several blocks fields should offer the same
  options (each step of a content type, or many content types), save them as a block group
  (`create-block-group`, `contentType` to keep it to one content type) and `use-block-group` in each
  field. `update-block-group` saves a new version; fields keep theirs. Show the user
  `block-group-updates`, then `apply-block-group --fields content_type.field,…` for the fields they
  pick, and ask before `--acknowledge`. Options marked `fromGroup` change in the group, not the field.
- **Reusable blocks change content types only when asked.** `update-reusable-block` saves a new
  version; content types keep theirs. Show the user `reusable-block-updates` before
  `apply-reusable-block`, and ask before `--acknowledge` (see "Reusable blocks" in
  `reference/content-model.md`). When several content types need the same block type, suggest a
  reusable block rather than copying it.
- **Auto IDs number a list's items.** `auto-id-field` gives a list of groups (a top-level `group`
  with `multiple`) an ID per item ("CAD-007"), and optionally a Parent ID and a Child IDs field.
  Leave the Auto ID out of the item values you write and the server numbers each item; a Parent ID
  is another item's ID or null, Child IDs are worked out. Changing the prefix, digits or start of a
  list whose items have IDs rewrites them: show the user the 409 `breaking_changes` and only then
  rerun with `--acknowledge`. `recount-ids` renumbers a list when the user asks (it's an edit of the
  entry); see "Auto IDs" in `reference/content-model.md`.
- **Diagrams are draw.io XML.** Fill `diagram` fields, or add diagrams to rich text, with
  `import-diagram` from a `.drawio` file, after checking the picture with `render-diagram --out`;
  offer a flowchart when content describes a process (**opencms-diagrams** skill). `export-diagram`
  saves one as a `.drawio` file.
- **Pictures have captions.** Images (in image fields and rich text) and diagrams take a one-line
  caption printed under them in documents (Markdown: a `<figure>` with a `<figcaption>`) and sent to
  websites. When a source document has a figure caption ("Figure 3: Harbor layout"), set it with
  `set-caption` (or `import-diagram --caption`) rather than typing it as a paragraph; see
  "Captions" in `reference/content-model.md`.

- **Governance, overview, and audit logs.** Use `overview` (`opencms_overview`) for a live summary
  of workflow stage counts, items waiting for the user's review, stale published entries, scheduled
  actions, and open releases. Use `audit` / `export-audit` (`opencms_audit`) and `org-audit` /
  `export-org-audit` (`opencms_org_audit`, org admins) to filter and export audit trails as CSV or
  JSON. `entries` (`opencms_list_entries`) supports `--sort` and `--publish-status` (`published`,
  `unpublished`, `stale`).

## Reference

- `reference/content-model.md`: field types, schema rules and the value each field takes in an
  entry. Read it before writing a schema or entry values.
- `reference/templates.md`: document template blocks and placeholders.
- `reference/api.md`: the endpoints.

Related skills: **opencms-document-import** (turn documents into content types, entries and
templates), **opencms-spreadsheet-import** (spreadsheets and document tables into table fields),
**opencms-diagrams** (flowcharts and other diagrams into diagram and rich text fields) and **opencms-word-export**
(produce Word, PDF and Markdown documents from entries).
