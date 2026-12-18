# API reference

All paths are under `/api` and need `Authorization: Bearer gpat_…` (opencms.py adds both).
`P` = `/projects/:projectId`. Bodies are JSON unless noted. Errors: `{ "error", "details"? }`.
Ids in paths are 24-hex strings; an unknown id or no access gives 404.
Past the request limit (1000 a minute unless the CMS sets another; a token's requests count for
the address they come from) any call answers 429 `rate_limited` with `Retry-After` and
`details.retryAfter`, the seconds until that minute is up; opencms.py waits that long and resends once.

## You, teams and projects

| | |
|---|---|
| `GET /auth/me` | the token's owner; `mustChangePassword` true when they hold a temporary password from an org admin: until they change it (`PATCH /auth/password {currentPassword, newPassword}`, which clears it), every other call answers 403 `password_change_required`, through tokens too |
| `GET /teams` · `POST /teams {name, slug?, description?, ownerId?}` (org admins) | teams (the first team owner defaults to you) |
| `GET P/taxonomies` · `GET P/taxonomies/:uid` · `POST P/taxonomies {name, uid?, description?, terms?}` · `PUT P/taxonomies/:uid {name, description?, terms, version}` · `DELETE P/taxonomies/:uid` | project taxonomies & hierarchical terms (`taxonomies.manage`; 409 `taxonomy_in_use` when referenced); `GET P/entries?taxonomy=<uid>&term=<termUid>` filters hierarchically; Delivery: `GET /v1/delivery/taxonomies`, `GET /v1/delivery/taxonomies/:uid`, `$under` in `where` / `under` in GraphQL |
| `GET /teams/:t` · `PATCH /teams/:t {name?, description?}` | a team |
| `GET /teams/:t/deletion` · `DELETE /teams/:t {confirm: <team slug>}` (team owners) | what deleting the team would delete (`projects`, counts of `entries`, `contentTypes`, `assets`…); deleting it with all its projects, content and files (400 `confirmation_required` without the right slug; can't be undone) |
| `GET /teams/:t/members` · `POST /teams/:t/members {userId, teamRole?}` · `PATCH …/members/:userId {teamRole}` · `DELETE …/members/:userId` | team members; `teamRole` is `team_owner`, `team_admin` or `member` (changes: team admins and owners; only owners give, change or remove `team_owner`; find the userId with `/users/directory` or `/users/lookup`) |
| `GET /teams/:t/projects` · `POST /teams/:t/projects {name, slug?, description?, ownerId?}` | projects (creating: team admins; the owner defaults to you) |
| `GET /users` · `POST /users {name, email, password, orgRole?}` · `PATCH /users/:id {name?, orgRole?, isActive?}` | people (org admins); each has `signInLockedUntil` (when sign-in, paused after too many wrong passwords, opens again; null if it isn't) and `mustChangePassword`. A new account's password is temporary: they choose their own at first sign-in |
| `POST /users/:id/password {password}` | gives someone a temporary password that meets the password rules (org admins; not your own: 400); they must change it at their next sign-in. Ends their sessions, lifts a sign-in pause, audited (`user.password_reset`); returns the user with `endedSessions` |
| `DELETE /users/:id/sign-in-lock` | lets someone sign in again at once; returns the user (org admins). `POST /auth/login` answers 429 `too_many_attempts` with `Retry-After` while paused |
| `DELETE /users/:id/sessions` | signs someone out of every browser (org admins; audited); `{ended}`. Their personal access tokens keep working. Deactivating someone (`isActive: false`) ends their sessions too |
| `GET /account/sessions` | where you're signed in (browsers), newest first: `[{id, device, userAgent, ip, current, createdAt, lastSeenAt, expiresAt}]`; `device` reads like "Chrome on Windows". Through a token none is `current` |
| `DELETE /account/sessions/:id` · `DELETE /account/sessions?others=true` | signs out one of your browsers (204; 404 for someone else's) / every one but the current (through a token: all of them); `{ended}`. Tokens aren't sessions and keep working; changing your password (`PATCH /auth/password`) also ends your other sessions |
| `GET /settings/retention` · `PUT /settings/retention {jobs?, webhookDeliveries?, scheduledActions?, exports?, auditLog?, entryHistory?, notifications?}` | how long the daily clean-up keeps each kind of record (org admins): `{settings, defaults, historyKeptVersions, lastRun: {at, removed} \| null}`; periods are whole days 1–3650 or null (forever); `PUT` changes only the kinds given (400 otherwise; audited `retention.changed`). Exports past their period get `status: 'expired'` (no file; export again) |
| `GET /notifications[?unread=true]` · `GET /notifications/count` · `POST /notifications/read {ids? \| all?: true}` | your notifications (the bell), newest 50 first: `[{id, type, text, title, count, read, createdAt, actor, projectId, teamId, entryId, entryIds}]`; types `review_requested`, `approved`, `returned_to_draft`, `schedule_failed`, `added_to_project`, `added_to_team`, `mentioned`; ones about projects you can no longer see are left out / `{unread}` / marks yours as read, `{marked}`. Opt out per type with `PATCH /account/preferences {notifications: {approved: false}}` |
| `GET /users/directory` · `GET /users/lookup?email=` | the organization's active users / find one by email (org admins, team admins and owners) |

## A project

| | |
|---|---|
| `GET P` · `PATCH P {name?, description?}` | the project |
| `GET P/deletion` · `DELETE P {confirm: <project slug>}` (owners: `project.delete`) | what deleting the project would delete (counts of `entries`, `contentTypes`, `assets`, `environments`…); deleting it with all its content and files (400 `confirmation_required` without the right slug; can't be undone) |
| `GET P/me` | your role and permissions here |
| `GET P/members` · `POST P/members {userId, role}` · `PATCH P/members/:userId {role}` · `DELETE P/members/:userId` | members |
| `GET P/roles` · `PUT P/roles/:role {permissions, contentTypes?, permissionsVersion}` · `POST P/roles {name, from, permissionsVersion}` · `PATCH P/roles/:role {name, permissionsVersion}` · `DELETE P/roles/:role?permissionsVersion=` | roles (changes: owners). `permissions` is the role's whole set of permission keys (the owner role's `effective` lists them all; never the owner-only `roles.manage` and `project.delete`, and the owner role can't change); `contentTypes` the content type uids its entry permissions apply to (`null`: all; `[]`: none, entries read only). Custom roles are `custom:…` keys; `DELETE` is 409 `role_in_use` while members hold one. A stale `permissionsVersion`: 409 `stale_version` |
| `PUT P/locales {locales: [{code, name, fallback?}]}` | languages (`settings.manage`): the whole list, read from `GET P` (`locales`, `defaultLocale`). The default language stays and can't fall back; a removed language's translations are deleted from every entry, published ones too; 400 `invalid_locales` (codes like `fr-fr`, fallbacks in the list, no loops) |
| `GET P/audit?limit=` | audit log |
| `GET P/types` | TypeScript types for the Delivery API (text) |

## Content model

| | |
|---|---|
| `GET P/content-types` · `POST P/content-types {title, uid?, description?, titleField?, schema?, formLayout?}` | content types |
| `GET P/content-types/:uid` · `PUT … {title, description, titleField, schema, formLayout?, version, acknowledgeBreakingChanges?, removeFromTemplates?, moves?: [{from: [uids], to: [uids]}]}` · `DELETE` | one content type; `moves`: fields the save moves, whose values move along (400 `invalid_moves`); `removeFromTemplates` (with the acknowledgement, `templates.manage`): also takes removed fields out of the block templates that print them (the 409's `details.templateFields`: `{field, path, entriesWithValue, templates}`) |
| `GET P/content-types/:uid/versions` | its history |
| `GET P/global-fields` · `POST {title, uid?, description?, schema}` · `GET`/`PUT {title, description, schema, version, acknowledgeBreakingChanges?, removeFromTemplates?, moves?}`/`DELETE P/global-fields/:uid` | global fields; `moves` as for content types, made wherever it's used; `removeFromTemplates` as for content types, in each content type using it (`details.templateFields` items carry `contentType`) |
| `GET P/reusable-blocks` · `POST {title, uid?, description?, titleField?, fields?}` · `GET`/`PUT {title, description, titleField, fields, version, moves?}`/`DELETE P/reusable-blocks/:uid` | reusable blocks: block types defined once; `GET` one has `usedBy` (content types, each place's `version`); `PUT` saves a new version and changes no content type; `moves` as for content types |
| `GET P/reusable-blocks/:uid/updates` · `POST …/apply {contentTypes?, acknowledgeBreakingChanges?, removeFromTemplates?}` | what the latest version would change in each content type on an older one; giving it to them (`content_types.manage`; 409 `breaking_changes` with `details.templateFields` per content type, 400 `invalid_update`, `not_used`; `removeFromTemplates` as for content types) |
| `GET P/block-groups` · `POST {title, uid?, description?, contentType?, blocks?}` · `GET`/`PUT {title, description, contentType, blocks, version, moves?}`/`DELETE P/block-groups/:uid` | block groups: sets of block options for many blocks fields (a field holds `group: {uid, version}` and the options marked `fromGroup`, then its own); `contentType` keeps one to that content type; GET has `usedBy` (each field, version, own options) and `versions`; DELETE 409 `in_use` |
| `GET P/block-groups/:uid/updates` · `POST …/apply {fields?: [{contentType, chain}], contentTypes?, acknowledgeBreakingChanges?, removeFromTemplates?}` | the fields on an older version and what the latest would change, per content type; giving it to the fields chosen (default: every outdated one), a content type save each |
| `GET P/blueprints` · `POST P/blueprints/:id` | blueprints (built-in `boss`, and the team library) |
| `POST P/library {kind: "content_type" \| "global_field", uid}` | save to the team library (team admins) |
| `GET /teams/:t/library` · `GET …/library/export[?ids=&sections=]` · `POST …/library/import[/preview][?acknowledgeBreakingChanges=true]` (file as text body) · `DELETE …/library/:id` | the team library and its sections, to and from files (`ids`: library items; `sections`: section uids; neither: everything) |
| `GET /teams/:t/sections` · `POST {title, uid?, description?, titleField?, fields?, acknowledgeBreakingChanges?}` | the team's sections (pages of flexible documents); changes by team admins |
| `GET /teams/:t/sections/:uid` (team admins also get `usedBy`) · `PUT {title, description, titleField, fields, version, acknowledgeBreakingChanges?, moves?}` · `DELETE …?acknowledgeBreakingChanges=true` | one section; changes update every flexible content type of the team; `moves` as for content types, made in its pages |
| `GET P/sections` | the team's sections as the block types a `library` blocks field gets |
| `POST P/entries/:id/content-type {title, uid?, description?, copyEntry? (default true)}` | a fixed content type shaped like a flexible entry (one group and form step per page), and a draft copy of the entry; → `{contentType, entry: {id, title} \| null, skippedPages}` |

409s: `breaking_changes` (resend with `acknowledgeBreakingChanges: true` once the user agrees;
changing an Auto ID's prefix, digits or start is one, and rewrites the IDs entries hold), a stale
`version`, `has_entries`, `referenced`. A section change that would make a flexible content
type invalid (e.g. over the field limit) is a 400 `invalid_sections`.

## Entries

| | |
|---|---|
| `GET P/entries?contentType=&stage=&q=&mine=&limit=&offset=` | `{items, total}` (`limit` 1–1000, default 25); `q` finds text in titles and text fields (text, multiline, rich text, tables, also in groups, pages and translations); an item found in a field has `match: {field, text}` |
| `POST P/entries {contentType, fields}` | a draft |
| `GET P/entries/:id` | the entry: `fields`, `version`, `workflowStage`, `actions`, `contentType` (schema), `idCounters` (the highest number each list with Auto IDs has given out, by the list's path: `{tasks: 2}`) |
| `POST P/entries/:id/recount-ids {field, mode: "gaps" \| "order", version}` | numbers a list's items with Auto IDs again, as the list's **Recount IDs** does: `gaps` closes the gaps between their numbers keeping their order, `order` numbers them by their place in the list (Parent IDs follow their items, Child IDs are worked out again; history reason `ids_recounted`) → the entry. 400 when `field` isn't a list of groups with an Auto ID, 403 without the right to edit the entry, 409 `stale_version` |
| `PUT P/entries/:id {fields, version}` · `DELETE` | save / move to the Trash (leaves every environment; 204) |
| `GET P/trash` | `{items: [{id, title, contentType, workflowStage, deletedBy, deletedAt, purgeAt, canRestore, canDeleteForever}], total, retentionDays, canEmpty}`, newest first (entries are purged at `purgeAt`, 30 days after deletion) |
| `POST P/entries/:id/restore` | back from the Trash as a draft, with its history (not republished): the entry. Needs the right to delete it; 404 if it isn't in the Trash |
| `DELETE P/trash/:id` · `DELETE P/trash` | delete one entry in the Trash forever, with its history (204) · empty the Trash (`{deleted}`; only content types you may delete anyone's entries of). Both need `entries.delete.any`; can't be undone |
| `PUT P/entries/:id/translations/:locale {fields, version}` · `DELETE …?version=` | a translation |
| `POST P/entries/:id/workflow {to: "in_review" \| "approved" \| "draft" \| "stage:…", version, comment?}` | stage: one of the entry's `actions.transitions` (`{to, label, requiresValid}`); entries carry `workflowStage` and `stageName` |
| `GET P/workflow` · `PUT P/workflow {stages: [{key?, name, enter, leave}], version}` | the project's workflow: `{workflow: [{stage, name, entries}] (every stage in order), stages: [{key, name, enter, leave, enterNames, leaveNames, entries}], version, canManage}`. Its own stages sit between In review and Approved; `enter` / `leave` are the roles that may move entries into / out of each (owners always may). `PUT` (owners) is the whole list, in order: an existing stage keeps its `key` (so its entries stay), a new one has none. 409 `stage_in_use` removing a stage with entries, `stale_workflow` for an old `version` |
| `POST P/entries/:id/duplicate {title?, copyTranslations?}` | duplicate a live entry as a new draft (`201`, appends ` (copy)` unless `title` is given, clears unique fields, drops broken references) → entry + `clearedUniqueFields`, `droppedReferences` |
| `GET P/entries/:id/references` | live entries referencing this entry ("Where used"): `{total, items: [{id, title, contentType, workflowStage, stageName, publishedIn, paths}]}` |
| `GET P/entries/:id/publish-check?environment=env` | pre-flight check of outgoing references (up to 3 hops, cycle-safe): `{environment, items, summary: {unpublished, outdated, blocked, publishable}}` |
| `POST P/entries/:id/publish {environments, version, includeReferences?, referenceIds?}` · `POST …/unpublish {environments}` | publishing (with `includeReferences: true` or `referenceIds`, publishes referenced entries atomically in one transaction; 409 `publish_problems` if any fail) |
| `POST P/entries/bulk {action, entryIds (≤ 100), environments?, at?, to?}` | one thing to many entries: `action` publish / unpublish (`environments`; with `at`, scheduled for then), workflow (`to`), trash, or for entries in the Trash restore / delete_forever. Each entry is checked like doing it alone: `{results: [{id, title, ok, error?: {code, message}}]}` in the order given (codes such as `forbidden`, `not_found`, `invalid_entry`, `invalid_move`, `not_published`, `unique_conflict`). 400 for a request that's wrong as a whole (missing `environments` or `to`, an unknown environment, a past `at`) |
| `POST P/entries/:id/schedule {action: publish\|unpublish, environment, at}` | publish or unpublish later (201: the scheduled action `{id, action, environment, at, status, entry, scheduledBy, canCancel}`). `at` is ISO 8601 with Z or an offset, in the future and within a year (400 otherwise); the same rights as doing it now (403). When it runs, the entry is published as saved then, as the scheduler; if it can't be, the action is `failed` with `error` |
| `GET P/scheduled[?entry=id]` · `DELETE P/scheduled/:id` | `{upcoming (soonest first), recent (done/failed/cancelled, newest first)}` · cancel one that hasn't run (the scheduler, or whoever may do it to any entry; 409 `not_scheduled` once it has). Trashing an entry cancels its actions |
| `GET P/releases[?entry=id]` · `GET P/releases/:id` | content releases, newest first / one: `{id, name, description, environment, status: "open" \| "scheduled" \| "released", at, summary, items: [{entry: {id, title, contentType}, action: "publish" \| "unpublish", state: "ok" \| "trashed" \| "missing", addedBy, addedAt}], createdBy, scheduledBy, releasedBy, releasedAt, failure, canEdit, canRun}`. Anyone who may read entries reads them; every change needs `releases.manage` (publishers and up). `state` says whether the entry can still go out; `failure` (null after a good run) holds `at`, `message` and `problems` per entry from the last failed attempt |
| `POST P/releases {name, environment, description?}` · `PATCH P/releases/:id {name?, environment?, description?}` · `DELETE P/releases/:id` | make a release (400 without a name, or for an environment that doesn't exist) / change one (409 `already_released` once it has gone) / delete it (204; its entries are untouched) |
| `POST P/releases/:id/items {entryIds (1–100), action: "publish" \| "unpublish"}` · `DELETE P/releases/:id/items/:entryId` | add entries to a release (an entry already in it gets the action instead; entries in the Trash or gone are flagged with their `state`, not refused) / take one out → the release |
| `POST P/releases/:id/release` · `POST P/releases/:id/schedule {at}` · `DELETE P/releases/:id/schedule` | send it out now / at `at` (ISO 8601, in the future: 400 otherwise; if the scheduled run can't send it, the release is `open` again with `failure`) / cancel that (409 `not_scheduled`). Sending one out checks every entry first (the rights to publish or unpublish it, that it's complete and not in the Trash): if any can't go, nothing goes — 409 `release_problems` with `problems: [{id, title, code, message}]`; 400 while it has no entries |
| `GET P/entries/:id/versions` · `GET …/versions/:n` | history |
| `GET P/entries/:id/presence` · `PUT …/presence {tab, editing}` · `DELETE …/presence?tab=` | who has the entry open in the app: `{people: [{id, name, state: "viewing" \| "editing", since, seenAt, you}], editing}` (`editing` = others editing; anyone with `entries.read`). `PUT` is the editor's heartbeat (every 15 s; a tab id of letters, digits, `-`, `_`), `DELETE` closes a tab; gone after 45 s without one. Claude only reads it |
| `GET P/entries/:id/comments[?open=true]` · `GET …/comments/people` · `POST …/comments {body, field?, replyTo?}` · `PATCH …/comments/:cid {body}` · `DELETE …/comments/:cid` · `POST …/comments/:cid/resolve\|reopen` | an entry's comment threads, oldest first: `{threads: [{id, field, fieldName, resolved, resolvedBy, comments: [{id, body, author, createdAt, editedAt, deleted, mentions, mine}]}], open, total}` (anyone with `entries.read`); `people` = who `@Name` / `@email` can mention (project members); `field` = a top-level field uid (400 `unknown_field`); `replyTo` = any comment of the thread; only the author edits or deletes (403 `not_your_comment`); empty text 400 `invalid_comment`. Post, edit, resolve and reopen return the thread; mentioned people get a `mentioned` notification |
| `GET P/entries/:id/versions/compare?from=N[&to=M]` | what changed from version N to M (without `to`: the entry as it is now): `{from, to (current: true for now), changes: [{path, label, kind: changed \| added \| removed, before, after, note?}]}`, values as text (linked entries by title, files by name) |
| `GET P/entries/spreadsheet-columns?contentType=` | `{contentType, columns: [{key, label}], tree}`: what its entries can be exported with. Keys are uid paths (`contacts.email`; a block's fields include the block type: `pages.quote.author`) or the entry's details (`$id`, `$stage`, `$publishedIn`, `$updatedAt`); files, tables and diagrams have none |
| `POST P/entries/spreadsheet {contentType, entryIds?, columns?, format?: "xlsx" \| "csv", locale?, stage?, mine?, q?}` | the file, as the entries list's "Export…" / "Export all…" make it: a row per entry (all of `contentType`, newest change first; without `entryIds`, every one of it matching the list's filters `stage`, `mine` (true: created by you) and `q` (in titles), up to 1000; not both), a column per key (default: every field's); `X-Entry-Count` header. 400 `mixed_content_types`, `unknown_columns` (with `available`), `entries_not_found`, `too_many_entries` |
| `POST P/entries/import/preview?contentType=&update=true` (raw .xlsx / .csv body; `X-Filename`) | `{contentType, update, columns: [{heading, key, label, ignored?: "unknown" \| "read_only" \| "duplicate"}], rows: [{row, action: "create" \| "update", id?, title, problems: [{column, message}]}], counts: {rows, create, update, problems}}`: what importing the file would do, row by row (headings or keys of `spreadsheet-columns`; "Entry ID" says which entry a row updates, which needs `update=true`); saves nothing. 400 `no_columns`, `too_many_rows` (over 1000), `invalid_spreadsheet` |
| `POST P/entries/import?contentType=&update=true&skipProblems=true` (the same body) | `{created, updated, skipped, rows: [{row, action, ok, id?, title, error?}]}`: a draft per row (or a save of the row's entry, its values over the entry's); 400 `import_problems` (with the preview) when a row has problems, unless `skipProblems` |

Invalid values: 400 `details.code = "invalid_entry"`, `details.errors = { "contacts.0.email": "…" }`.
A stale `version`: 409 `stale_version` (entries, content types, global fields, templates, sections and role permissions alike).

## Files

| | |
|---|---|
| `GET P/assets?kind=&q=` · `GET P/assets/:id` · `PATCH {title?, alt?}` · `DELETE` | assets |
| `POST P/assets` (raw file body; `Content-Type`, `X-Filename`) · `PUT P/assets/:id/file` | upload / replace |
| `GET P/assets/:id/file` | the file |
| `GET P/assets?folder=<id>\|none` · `POST P/assets?folder=<id>` | a folder's files / upload into a folder |
| `POST P/assets/move {assetIds (≤ 100), folderId \| null}` | move files into a folder, or out of their folder → `{moved}` |
| `GET P/asset-folders` → `{items: [{id, name, assets}], total, unfiled}` · `POST {name}` · `PATCH P/asset-folders/:id {name}` · `DELETE` | asset folders (409 `folder_exists`, `folder_not_empty`) |
| `POST P/spreadsheets/read` (raw .xlsx / .csv / .tsv body; `X-Filename`) | `{sheets: [{name, rows, hidden?, truncated?}]}`: cells as text, for table fields; nothing is stored (400 `invalid_spreadsheet`) |
| `POST P/spreadsheets/write?format=xlsx\|csv&name=…` (a table `{header, rows}` as a `text/plain` JSON body) | the file, as the app's "Export spreadsheet…" makes it (`name`: the sheet and file name); needs `entries.read`; nothing is stored |
| `POST P/diagrams` (raw draw.io XML body) | `{id, width, height, url}`: the diagram drawn as documents print it (`url` is a public PNG); 400 if draw.io can't draw it, 503 if draw.io isn't installed |
| `GET P/diagrams?ids=a,b` | `{id: {url, width, height}}` for diagrams this project has drawn |

## Templates and exports

| | |
|---|---|
| `GET P/templates?contentType=` · `POST P/templates {contentType, name, copyFrom?}` | templates |
| `GET`/`PUT P/templates/:id {name, layout, theme, page, version}`/`DELETE` | one template |
| `GET P/templates/default?contentType=` | the generated default |
| `POST P/templates/docx?contentType=&name=` (raw .docx body) · `PUT P/templates/:id/file?version=` · `GET …/file` | Word templates |
| `POST P/templates/markdown?contentType=&name=` (raw UTF-8 .md body, ≤ 1 MB; 400 `invalid_markdown`) · same `PUT`/`GET …/file` | Markdown templates (`kind: "markdown"`) |
| `GET P/templates/starter?contentType=[&format=md]` | a starter .docx (or .md) |
| `POST P/entries/:id/exports {format: "pdf" \| "docx" \| "md", templateId: id \| null, locale?}` | 202, then poll |
| `GET P/exports/:id` → `status: queued \| running \| done \| failed` · `GET P/exports/:id/download` | the file |

Word templates export `docx` only, Markdown templates `md` only (400 `format_unavailable` for the
others). An `md` export that shows no pictures is the Markdown file alone (`text/markdown`,
`<title> - <template>.md`); one that shows pictures (as its template prints them) is a zip
(`application/zip`, `<title> - <template>.zip`): `<entry>.md` and an `images/` folder
(`image-N.png|jpg`, `diagram-N.png|svg`) that the Markdown links to. The export's `filename` says which.

## Delivery settings

| | |
|---|---|
| `GET`/`POST P/environments {name, uid}` · `PATCH`/`DELETE P/environments/:uid` | environments |
| `GET`/`POST P/tokens {name, environment, expiresAt?}` · `DELETE P/tokens/:id` | delivery tokens (for websites) |
| `GET`/`POST P/webhooks` · `PUT`/`DELETE P/webhooks/:id` · `POST …/test` · `POST …/rotate-secret` · `GET …/deliveries` | webhooks |

The public Delivery API (`/v1/delivery/…`, read-only, delivery tokens `gdt_…`) and Preview Delivery API (`/v1/preview/…`, read-only live drafts, preview tokens `gpt_…`) are separate; see
the app's README.

## Governance, overview, and audit logs

| | |
|---|---|
| `GET P/overview` | live project overview (stage counts, waiting for your review, stale published, scheduled, releases, recent activity) |
| `GET P/audit?action=&actorId=&targetType=&from=&to=&q=&limit=&before=` | filtered, cursor-paginated project audit log (`X-Has-More`, `X-Next-Before`) |
| `GET P/audit/export?format=csv\|json&…` | export filtered project audit log |
| `GET /api/audit?scope=all\|org\|team\|project&projectId=&teamId=&…` | org-wide audit log (org admins): `{items, hasMore, nextBefore}` |
| `GET /api/audit/export?format=csv\|json&…` | export filtered org-wide audit log (org admins) |
| `GET P/entries?sort=updated_desc\|updated_asc\|title_asc\|title_desc\|created_desc\|created_asc&publishStatus=published\|unpublished\|stale&environment=` | sorted & publish-status filtered entries list (`staleIn`, `hasUnpublishedChanges`) |
