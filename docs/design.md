# OpenCMS: Design

A headless CMS inspired by Contentstack: teams define content types, fill in generated forms,
export entries as PDF and Word documents, and publish them to websites and apps through a
Delivery API. It runs on MongoDB in Docker, with one organization, teams and isolated projects,
and role permissions per project.

---

## Decisions

| Topic | Decision |
|---|---|
| Database | MongoDB 8 in Docker, a single-node replica set (transactions need one) |
| Tenancy | One Organization (OpenCMS) → Teams → Projects. Projects are isolated workspaces. |
| Roles | WordPress-style default roles, customizable per project, plus custom named roles. Only Project Owners change them. |
| Content types | Defined by teams, scoped to a project; shared between a team's projects as copies (the team library) |
| Headless | Environments, publishing, a REST and GraphQL Delivery API, tokens, webhooks |
| Documents | One rendering engine for PDF, Word and Markdown, plus uploaded Word and Markdown templates |
| Login | Email and password, plus personal access tokens for scripts and Claude. Single sign-on (e.g. Microsoft Entra ID via OIDC) can come later; it would also let team membership come from directory groups. |
| Deployment | For now each person runs the app in containers on their own computer; it will move to a server later, which needs no design change |

---

## 1. Concepts

| Concept | What it is | Contentstack equivalent |
|---|---|---|
| **Content type** | A schema of fields, stored in Mongo | Content Type |
| **Form** | Generated from the schema, split into steps | Entry editor |
| **Entry** | Field values for one content type, with history and workflow | Entry |
| **Global field** | A reusable group of fields | Global Field |
| **Reusable block** | A block type defined once, offered by many modular blocks fields, versioned | Modular block in a Global Field |
| **Document template** | How an entry prints as PDF / Word | (no direct equivalent) |
| **Assets** | Uploaded files and images | Assets |
| **Environments**, **publishing**, **Delivery API** | Published copies for websites and apps | Same |

---

## 2. Tenancy: Organization → Teams → Projects

```
Organization (OpenCMS, one document; kept as a model so a second org isn't a rewrite)
 └── Team (e.g. "Federal Programs")
      ├── team_members { userId, teamRole: 'team_owner' | 'team_admin' | 'member' }
      ├── Team library: content type and global field blueprints, copied into projects
      └── Project (the isolation boundary, like a Contentstack "stack")
           ├── project_members { userId, role }
           ├── content types, global fields, entries, assets, templates
           ├── environments, published entries, API tokens, webhooks
           └── role permission overrides and custom roles
```

- **The project is the isolation boundary.** Every project-scoped document carries `projectId`, and every compound index starts with it.
- **Scoping is enforced in the data layer, not in each route.** Repositories are created per project (`forProject(projectId).entries.find(...)`), so a query that forgets the project scope can't be written.
- **Shared collections, not a database per project.** Separate databases only pay off if a compliance requirement calls for physical separation.
- **Content types live in the project.** Teams that want consistency across projects use the team library (§9): blueprints are *copied* into a project, not linked. With a live link, one project's schema edit could break another project's entries and delivery clients.
- **Hierarchy precedence is Org > Team > Project.** Regular team members need explicit project membership to see or open a project, while team admins have full project admin access (entries, content model, assets, delivery, settings, members and audit) on all of their team's projects, team owners have full project owner access on all of their team's projects, and org admins act as team owners and project owners across every team and project in the organization. Higher-level Org or Team roles are never downgraded by lower or content-type-restricted project memberships or project role overrides.
- **Deleting a team or a project deletes everything in it** (a team: team owners and org admins; a project: project owners, team owners and org admins, through the owner-only `project.delete` permission; after two confirmations: a summary of what goes, then the slug typed in, which the API also requires). One transaction removes the team (with its memberships, library and sections) or the project, the projects with their members, delivery tokens, webhooks and assets (everything that leads to the data, including public asset URLs) and queues a `project_purge` job per project; the job deletes the rest of the project's records and its files (`projects/<id>/` in the file store), outside a transaction because a project's history can be large, and is safe to retry. The audit log keeps one org-level `team.deleted` record, or a team-level `project.deleted` one; library items saved from a deleted project stay in the team library.

### Signing in

- **Sessions are stored and revocable** (`services/sessions.ts`). Signing in creates a document in `sessions` (`{ userId, createdAt, lastSeenAt, expiresAt, userAgent, ip }`, 7 days, removed by a TTL index on `expiresAt`) and sets an httpOnly cookie holding a JWT with the user id and that session's id (`sid`); never roles or permissions. On every request `requireAuth` checks that the session exists, belongs to that user and hasn't expired, then loads the user and their roles, so deactivation and role changes apply at once and a session can be ended at any time. `lastSeenAt` is written at most about once a minute. Tokens from before sessions carry no `sid` and are refused, so everyone signs in again once after the upgrade.
- **Ending sessions.** Signing out deletes the current session. People see their own sessions on Settings ("Where you're signed in": `GET /account/sessions`, newest first, `current` marking this one, `device` a readable name from `describeUserAgent` in `packages/shared`) and end one (`DELETE /account/sessions/:id`) or all the others (`DELETE /account/sessions?others=true`). Changing your password ends your other sessions; deactivating an account ends all of its sessions; org admins sign someone out everywhere from the Users page (`DELETE /users/:id/sessions`, audited as `user.signed_out_everywhere` with the number ended). Personal access tokens aren't sessions: none of this affects them (revoke them on the Access tokens page), and through a token no session is current, so "the others" are all of them.
- **Temporary passwords.** A password an org admin chooses is temporary: adding an account (`POST /users`) and resetting someone's password (`POST /users/:id/password`, org admins, never their own: they change it on Settings) set `mustChangePassword` on the user. A reset also ends all their sessions, clears their sign-in pause (`unlockSignIn`) and is audited as `user.password_reset` with the number of sessions ended (never the password). While the flag is set, `requireAuth` refuses every API call with 403 `password_change_required`, through personal access tokens too, except `GET /auth/me` and `PATCH /auth/password` (which use `requireAuthAllowingPasswordChange`) and signing out; `/auth/me` and login return `mustChangePassword`, and the client shows only "Choose a new password" until it's done. Changing the password clears the flag, and the new one must differ from the temporary one. Seed users and accounts made outside the API don't have the flag.
- **Requests from other websites (CSRF)** (`http/csrf.ts`, `shared/csrf.ts`). Browsers attach the sign-in cookie to any request to OpenCMS, including those a page on another site makes them send, and `SameSite` (strict in production, lax in development) doesn't cover sibling subdomains or older browsers. So a request signed in with the cookie that changes something (anything but GET, HEAD and OPTIONS) must carry the session's CSRF token in `X-CSRF-Token`, or `requireAuth` refuses it with 403 `csrf_failed` before the handler runs; signing out checks it too. The token is an HMAC of the session id keyed by `JWT_SECRET`: nothing stored, not guessable, gone with the session. Signing in sets it in a second cookie, `csrf_token`, with the sign-in cookie's lifetime, `SameSite` and `Secure` but readable by scripts, and the app's pages copy it into the header (`utils/api.ts`); a page elsewhere can't read it, nor send a custom header without a CORS preflight, which the API only answers for `CORS_ORIGIN`. The cookie must hold the session's token as well (a signed double-submit cookie), so one planted from a sibling subdomain doesn't help. `GET /auth/me`, which the app calls on every load, sets the cookie again, so sessions from before the check got one without signing in again. Reading needs no token, nor do personal access tokens, which browsers never send on their own.
- Scripts and Claude use personal access tokens instead of the cookie (§8 has delivery tokens, which are separate).
- **Password guessing is throttled** (`services/loginThrottle.ts`). Every wrong password, or unknown email, is a document in `login_failures` (`{ email, ip, at }`, removed by a TTL index after the window). Over a sliding 15-minute window, sign-in pauses at 5 failures for one account from one address, 20 for one account from any addresses (guessing from many machines), and 50 from one address for any accounts (one machine trying many accounts). A paused sign-in gets 429 `too_many_attempts` with `Retry-After`, without checking the password, so guesses made during a pause tell the guesser nothing; those refused attempts aren't recorded, so hammering doesn't extend a pause. Unknown emails are counted and paused like real ones, so the answer never reveals whether an account exists. A successful sign-in clears that account and address's failures; a deactivated account's refusal isn't a failure.
- **Stored, not in memory**, so a restart doesn't reset the count and the behavior is the same in tests. The cost is a few indexed queries per sign-in.
- **Addresses** come from `req.ip`. Behind a reverse proxy that needs Express's `trust proxy` (`TRUST_PROXY`); the default trusts proxies on loopback and private networks (nginx in compose), not clients connecting straight from the internet, who could otherwise forge `X-Forwarded-For`.
- **Org admins** see a paused account on the Users page (`signInLockedUntil` in `GET /users`: the later of its account and account-and-address pauses) and can unlock it (`DELETE /users/:id/sign-in-lock`, audited as `user.sign_in_unlocked`), which deletes all of that account's failures. An address-wide pause belongs to no account and simply runs out.

### Notifications

- **In the app only** (the top bar's bell); email would need an SMTP server and is left for later. `notifications` is an org-level collection (`{ userId, type, projectId | teamId, entryIds, count, title, actorId?, action?, detail?, createdAt, readAt? }`, indexes `{ userId, createdAt }` and `{ userId, readAt }` from migration `018-notifications`).
- **Kinds** (`NOTIFICATION_TYPES` in `packages/shared/src/notifications.ts`, which also makes the text, so the app, the API and Claude say the same): `review_requested` to every project member whose role may approve that entry (`entries.approve` after role and content type restrictions), `approved` and `returned_to_draft` to the entry's author, `schedule_failed` to the scheduler with the reason, `release_failed` to whoever scheduled a release that couldn't go out (with the reason), `added_to_project` / `added_to_team` to the person added, `mentioned` to each project member a comment mentions (§4 "Comments"). Never to the person who did it, nor to deactivated accounts.
- **Made after the change commits**, in the services, so the API, the app and bulk actions behave alike: `moveEntry` (`services/workflow.ts`), the scheduled action job's `finish`, and the member routes. A `Notifier` collects them: one action sends at once; a bulk action passes one `Notifier` to every entry and sends at the end, so each person gets one notification per kind counting the entries. A failure to notify is logged and never fails the change.
- **Reading re-checks access**: `GET /notifications[?unread=true]` (newest 50) and `GET /notifications/count` leave out notifications about a project the reader can no longer open, or whose entries they can no longer read, and teams they've left, so titles never leak. `POST /notifications/read { ids | all: true }` marks the caller's own.
- **Opt-outs** per kind in `user.preferences.notifications` (`PATCH /account/preferences { notifications: { approved: false } }`; missing kinds are on), applied when notifications are made. The client asks for the count every minute (`NOTIFICATION_POLL_MS`).
- **Kept 90 days** by default, as a data retention kind (§10).

### Request limits

- **Every call to the management API counts** (`http/rateLimit.ts`, with express-rate-limit), apart from the health check: at most `API_RATE_LIMIT` requests a minute (default 1000), far more than a person working in the app sends, so only floods, runaway scripts and loops reach it. Past it the API answers 429 `rate_limited` with `Retry-After` and `details.retryAfter` (the seconds until that minute is up) and the message "Too many requests. Try again in N seconds."; every answer carries `X-RateLimit-Limit`, `-Remaining` and `-Reset`, as the Delivery API's do.
- **Who a request counts for.** A request with the sign-in cookie counts for that person, wherever it comes from, so colleagues behind one office address don't share an allowance. Everything else counts for its address (`req.ip`, so `TRUST_PROXY` as above; IPv6 by /56): personal access tokens, signing in and anyone not signed in. Telling a real token from a made-up one takes a database lookup, which is what the limit is there to spare, so a token can't choose whose allowance it uses; a cookie's signature is checked without one.
- **It runs first**: before the request body is read and before `requireAuth` loads anything, so a refused request costs a signature check and a counter.
- **Counted in memory** per fixed minute, like the Delivery API's per-token limit: the stack runs one app container, and a restart only gives everyone a fresh minute. More containers would need a shared store (express-rate-limit has Redis and others).
- Claude's tools (`opencms.py` and the MCP connector) wait the `Retry-After` seconds, at most a minute, and send a refused call once more.

### Security headers

- **The app sets them itself** (`http/securityHeaders.ts`, hand-rolled, no dependency) on the built client it serves and on every `/api` answer, so a deployment is safe whatever proxy sits in front: a Content-Security-Policy that loads scripts, styles, pictures, frames and API calls only from the app's own origin (`default-src 'self'`, `object-src 'none'`, `base-uri`, `form-action` and `frame-ancestors 'self'`), `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin` and a `Permissions-Policy` turning off camera, microphone and geolocation.
- **Scripts** are the bundle's files plus one inline script, `index.html`'s color-scheme script (it must run before the bundle so pages don't flash). Its sha256 is read from the built `index.html` when the app starts, so editing the script needs no change here. Styles allow `'unsafe-inline'`: Material UI writes its styles at run time, and document previews carry their own `<style>`. Pictures allow `data:` (inline icons and document previews' images) and `blob:` (files made in the browser). Fonts allow `data:` too: the build inlines the small bundled font files. The browser tests fail on any violation of this policy in the app's pages, so a source it's missing shows up there.
- **HSTS** (`max-age` one year, subdomains) only when cookies are secure (`secureCookies`: `COOKIE_SECURE`, on by default in production), since both mean the site is served over HTTPS.
- **Left alone:** the Delivery API (`/v1`, open CORS for websites), signed asset and diagram files, and the draw.io editor (`/drawio`) keep their own headers; asset files served under `/api` replace the CSP with their stricter `default-src 'none'; sandbox`. The Vite dev server doesn't send these headers.

### Org-level and team-level roles (fixed)

| Role | Can do |
|---|---|
| Org Admin | Full CRUD across the organization: manage users, SSO, retention, org audit log, create teams; acts as Team Owner of every team and Project Owner of every project even without explicit membership |
| Team Owner | Everything a Team Admin can, plus delete the team, appoint/change/remove Team Owners, and act as Project Owner (including `roles.manage` and `project.delete`) on every project in the team |
| Team Admin | Add and remove team members and admins (people from the organization's users), create projects, appoint Project Owners, manage the team's sections and library, and hold full Project Admin permissions (including entry, schema, asset, delivery, settings, member and audit CRUD) on every project in the team |
| (anyone else) | Only what their project roles allow |

---

## 3. Project roles and permissions

### Permission catalog (defined in code)

The source of truth is `packages/shared/src/permissions.ts`.

```
entries.read            entries.create          entries.update.own     entries.update.any
entries.delete.own      entries.delete.any      entries.submit_review  entries.approve
entries.publish.own     entries.publish.any     entries.unpublish.own  entries.unpublish.any
exports.create
content_types.manage    global_fields.manage    reusable_blocks.manage  templates.manage
assets.upload           assets.delete.any
environments.manage     tokens.manage           webhooks.manage         releases.manage
settings.manage         members.manage          audit.read
roles.manage            ← Project Owner only, can't be granted to other roles
```

### Default role matrix

| Permission | Subscriber | Contributor | Author | Editor | Publisher | Admin | Owner |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| entries.read | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| entries.create / update.own | | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| entries.submit_review | | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| exports.create | | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| entries.publish (own) | | | ✓ | | ✓ | ✓ | ✓ |
| entries.update.any / delete.any / approve | | | | ✓ | ✓ | ✓ | ✓ |
| entries.publish / unpublish (any) | | | | | ✓ | ✓ | ✓ |
| releases.manage | | | | | ✓ | ✓ | ✓ |
| assets.upload | | | ✓ | ✓ | ✓ | ✓ | ✓ |
| content_types / global_fields / reusable_blocks / templates.manage | | | | | | ✓ | ✓ |
| environments / tokens / webhooks / members.manage | | | | | | ✓ | ✓ |
| roles.manage | | | | | | | ✓ |

This follows the WordPress model: Contributors write but can't publish; Authors publish their
own entries; Editors manage everyone's entries; Publishers also control what goes live; Admins
configure the project; Owners also control the permissions themselves.

### Per-project customization: overrides, not full copies

```ts
project.roleOverrides = {
  editor: { grant: ['content_types.manage'], revoke: [] },
  author: { grant: [], revoke: ['entries.publish.own'], contentTypes: ['press_release'] },
};
project.permissionsVersion = 14;   // bumped on every change; a stale edit gets a 409
// effective(role) = (DEFAULTS[role] ∪ grant) − revoke
```

Only the differences from the defaults are stored, so a permission added later reaches every
project with its default, with no migration. The Roles screen shows where a role differs from
its default and can reset it.

- **Restricting a role to content types:** an override's optional `contentTypes` limits the role's entry permissions (create, edit, delete, review, publish) to those content types. Other content types stay read only (reading and exports), not hidden. Schema, template, asset and project permissions stay project-wide. Owners are never restricted. A deleted content type drops out of every restriction, and new content types aren't added to a restricted role.
- **Custom roles:** Owners add named roles (e.g. "Legal Reviewer") next to the seven defaults, at most 20 per project. A new role starts as a copy of another role's permissions and content type restriction (never owner-only permissions) and is edited in the same permission table. Members hold its fixed key (`custom:<uid>`), so it can be renamed freely; it can only be deleted once nobody holds it.

### Enforcement

- Each request resolves the user's project role and effective permissions (the project membership and the team role; the overrides come with the project), and `requirePermission(...)` checks them. Nothing is cached, so a change takes effect immediately.
- **Permissions don't go in the JWT.** The token only identifies the user, because Owners can change permissions at any time.
- **Personal access tokens** let scripts and assistants (the Claude skills in `skills/`) call the management API as their owner: random `gpat_…` values stored as hashes, with optional expiry, revocable, created only from a signed-in session. They carry no permissions of their own; the owner's are resolved on every request like a session's.
- `.own` and `.any` checks happen in the handler, against the entry's creator.
- `GET /api/projects/:id/me` returns the user's effective permissions so the UI can hide controls. The server is still the only place permissions are enforced.
- A caller with no access to a project gets a 404, not a 403, so its existence isn't revealed.
- Guardrails: a project always has at least one Owner (concurrent owner changes conflict in a transaction and retry), and every permission and membership change goes to `audit_log`.

---

## 4. Data model (MongoDB)

**The native `mongodb` driver with Zod, not an ODM or ORM.** Entries have shapes that users
define at runtime, so a static-schema library like Mongoose would store them as `Mixed` and lose
most of its benefit. For the fixed system collections, Zod schemas give validation and types
from one definition.

### Content types

```ts
// content_types
{
  _id, projectId, uid: 'press_release', title, description,
  version: 7,                       // bumped on every schema save; a snapshot goes to content_type_versions
  titleField: 'headline',           // which field is the entry's display name
  schema: FieldDef[],
  formLayout: { steps: [{ title: 'Basics', fields: ['headline', 'date'] }, ...] },
}
```

Field types (`packages/shared/src/fields.ts`): `text`, `multiline`, `rich_text`, `number`,
`boolean`, `date`, `select`, `reference`, `asset`, `table`, `diagram`, `group`, `blocks` (modular
blocks) and `global_field`. Any field can hold multiple values except blocks, which are always a
list, and rich text, tables and diagrams, which hold one value.
Field uids match `/^[a-z][a-z0-9_]*$/`, so they can't contain `$` or `.` (no Mongo operator
injection). Text fields offer fixed formats (email, URL, slug) and a `regex` format with the
field's own `pattern` (plus an optional `patternMessage`). Patterns never run through `RegExp`,
which can backtrack exponentially (ReDoS, run on the server for every save), but through RE2
(re2js, pure JS, the same in the browser and on the server): matching is linear in the input,
repeat counts are capped when the pattern compiles, and backreferences and lookaround are refused
at schema validation. A pattern must match the whole value.

- **References** store entry ids; `refTo` lists the content types they may link to.
- **Modular blocks** are a list of `{ _block: <block type uid>, …fields }`, each item validated against its own block type; no blocks inside blocks. Items of a block type later removed stay in drafts but block review and publishing. A block type with `startsSection` ("Start new section" in the builder, on a content type's own options or a block group's) starts a new section at each of its blocks: the entry editor shows a long list one section at a time and mounts only that section's controls (`blockSections` in `shared/blockSections.ts`: sections named by the block's title field, else its type; blocks before the first boundary are "Opening blocks"; a list with no boundary is paged `BLOCK_PAGE_SIZE` (10) at a time, and a longer section is shown in parts of that size, "Intro, part 2 of 3", so the editor never mounts more than 10 blocks of a list; new blocks go after the last block shown). It only changes what the editor shows: values, saves, validation, documents and delivery always cover the whole list, and the section list marks sections holding a problem.
- **Flexible documents** are content types with a top-level blocks field marked `library`: its block types are the team's **sections**, and writers add pages (one section each) as they write. See *Flexible documents* below.
- **Reusable blocks** are block types defined once for the project and offered by the blocks fields of many content types, each at a version. See *Reusable blocks* below.
- **Block groups** are sets of block options saved once and offered by many blocks fields, of one content type or of the whole project, each field at a version plus options of its own. See *Block groups* below.
- **Rich text** is stored as ProseMirror (TipTap) JSON, never HTML, and rebuilt from an allowlist on every save. Besides text it holds images (assets by id) and draw.io diagrams (`diagram` nodes whose attributes are a diagram field's value, rendered on save like one).
- **Tables** are `{ header: string[], rows: string[][] }` of plain text (`tables.ts`). Columns are the editor's to change unless the field fixes them (`options.columns`); a fixed-column table must match them before review. Spreadsheets are read on the server (`POST /projects/:id/spreadsheets/read`: .xlsx through pizzip, CSV / TSV), so the import dialog, the Claude skills and the MCP server get the same cells; nothing is stored. Documents print them through a `tableField` template block.
- **Diagrams** are draw.io diagrams, stored as their XML (`diagrams.ts`). The draw.io webapp is bundled with the server (not diagrams.net): the editor runs in a sandboxed frame with its own origin, and the server renders each distinct diagram once to a PNG with draw.io's export page in Chromium, offline. Values carry the render's id and size, so documents (as an image), Word templates (`{{field}}`), previews and the Delivery API (`{ xml, image }`) show the same picture.

### Flexible documents

Hardened content types suit documents with a set shape; for others, moving between the content
model and the entry for every new kind of page is too slow. A flexible document keeps a few fixed
fields and takes the rest as **pages** the writer adds, each one of the team's sections.

- **Sections are team-level** (`team_sections`: uid, title, description, optional `titleField`, fields), shared by every project of the team and managed by team admins on the team's page. New teams get the built-in set (`BUILT_IN_SECTIONS` in `sections.ts`; existing teams got it in a migration), which teams can change. Their fields can't hold anything one project owns (references, global fields) or blocks, and aren't translatable on their own.
- **Copied in, not resolved at read time.** A `library` blocks field stores the sections as its block types. The server puts the team's sections in on every content type save, and a section change rewrites every flexible content type of the team's projects in one transaction (new version, `sections_updated` snapshot), with the usual breaking-change confirmation across all of them. Everything that reads schemas (validation, templates, the Delivery API, GraphQL, TypeScript types) sees an ordinary blocks field, unchanged.
- **Writers pick, they don't model.** The entry editor lists the fixed steps, then each page by its title (the section's `titleField`), with add, move and remove; a page is a block item. Adding a new kind of page is a section change, for team admins.
- **A page is a page.** The generated template starts each page on a new page under its title (`pageBreakBefore`), with content blocks (rich text, tables, pictures) and no field headings.
- **From flexible to fixed.** Once a kind of document has settled, an entry's shape becomes a fixed content type (`fixedShapeOf` in `sections.ts`): the fixed fields as they are, one group per page (named after it, without the page title), one form step per page, and optionally a draft copy of the entry (with its fixed fields' translations). The original stays as it is.

### Reusable blocks

Global fields keep one group in step everywhere it's used, at once. A block type that many content
types offer (a media panel: an image, a caption, a diagram) is better shared without that: editing
it shouldn't change the forms of every content type, or invalidate their entries, before anyone has
looked. So reusable blocks are **versioned, with explicit updates**.

- **Project-level** (`reusable_blocks`: uid, title, description, optional `titleField`, `fields`, `version`; every version, with the field moves its save made, in `reusable_block_versions`), through `forProject`. Their fields are a block type's (`validateSchema(..., { isBlock: true })`): no blocks, no global fields (one level deep, like a global field), nothing translatable or unique. Changed with `reusable_blocks.manage`.
- **Copied in at a version.** A content type's block type that uses one carries `source: { uid, version }` (`BlockDef`) and holds that version's fields and title field, which the server puts in on every content type save (`withReusableBlocks`, after the team's sections), whatever the save sent; an unknown version is an issue at `…blocks.N.source`. Its name, uid and help text are the content type's own. Everything that reads schemas (validation, templates, the Delivery API, GraphQL, types) sees an ordinary block type.
- **Saving one changes no content type.** It makes a new version. `GET /reusable-blocks/:uid` lists where each content type uses it, at which version; `GET …/updates` shows, per content type on an older version, what the latest would change (`changes`, the content type save's diff) or the `problem` that keeps it from being updated.
- **Updating is a content type save.** `POST …/apply { contentTypes?, acknowledgeBreakingChanges? }` (`content_types.manage`) gives the latest version to the content types named (default: all on an older one) in one transaction, each through the same save as `PUT /content-types/:uid` (`services/contentTypeSaves.ts`: new version, `reusable_block_updated` snapshot, unique keys, search), with the usual breaking-change confirmation across them all and 400 `invalid_update` if one would become invalid. The builder can do the same for one content type by moving the block type's `source` to the latest version and saving.
- **Moves follow across versions.** Each version stores the moves its save made, from the block's fields. A content type save that moves a use to a later version makes every version's moves in between, composed (`composeMoves`: a field moved twice goes straight to its last place, one moved back doesn't move, a field in a group that moved follows it), at the place of the use, for the fields its entries can have (`reusableBlockMoves`), through the same value moves as any save.
- **One project's.** A content type saved to the team library takes its reusable blocks along as ordinary block types (`withoutBlockSources`), and so does installing one. Pasting a reusable block in the builder makes a block type of its own.
- **Left out, for now:** reusable blocks inside reusable blocks (a block can't hold blocks at all), and updating content types automatically.

### Block groups

A reusable block shares one block type. Several blocks fields often offer the same *set* of block
types (Text, Image, Table, Diagram in every step of a report), and adding an option to one should be
able to reach the others. Block groups share the set, with the same rule as reusable blocks:
**versioned, with explicit updates**, field by field.

- **Project-level, owned by one content type or by none** (`block_groups`: uid, title, description, optional `contentType`, `blocks`, version; every version in `block_group_versions` with its `blocks` and the `moves` its save made, migration 025). `contentType` limits it to that content type's fields (its steps); a group used by other content types can't be limited (409 `used_elsewhere`), and deleting a content type deletes its groups. Options are a blocks field's block types (`validateBlockGroup`); they may use reusable blocks. Managed with `reusable_blocks.manage`.
- **Copied in at a version, with options of the field's own.** A blocks field that uses one carries `group: { uid, version }` (`BlocksField`). On every content type save the server puts that version's options first, marked `fromGroup: true`, whatever the save sent, then the field's other block types (`withBlockGroups`, after the team's sections and before reusable blocks: `loadSchemaSources` loads both). A field without `group` keeps every block type as its own, so detaching keeps the options. Issues at `…group`: an unknown version, a group another content type owns, a field using the team's sections. Everything that reads schemas sees an ordinary blocks field.
- **Saving one changes no content type.** `GET /block-groups/:uid` lists each field using it (`blockGroupUses`: chain, label, version, its own options) and the versions; `GET …/updates` shows, per content type with fields on an older version, those fields and what the latest would change, or the `problem`.
- **Updating picks fields, and is a content type save.** `POST …/apply { fields?: [{ contentType, chain }], contentTypes?, acknowledgeBreakingChanges?, removeFromTemplates? }` (`content_types.manage`; default every outdated field) moves only the fields chosen (`upgradeBlockGroup`), one save per content type through `services/contentTypeSaves.ts` (`block_group_updated` snapshot), in one transaction, with the usual confirmation and 400 `invalid_update`. Fields not chosen keep their version.
- **Moves follow across versions.** A version's moves start at an option's uid; a save that moves a field to a later version makes the versions' moves in between under that field (`blockGroupUpgrades` with `reusableBlockMoves`), like reusable blocks.
- **One project's.** Copies for the team library drop `group` and `fromGroup` (`withoutBlockSources`); "Make content type…" keeps another content type's group's options as the new one's own (`withoutForeignGroups`). Pasting a field that uses a group, or one of its options, gives fields of its own.

### Entries

```ts
// entries
{ _id, projectId, contentTypeUid, contentTypeVersion, title, fields: {...}, translations: {...},
  version, workflowStage: 'draft' | 'in_review' | 'approved',
  createdBy, updatedBy, createdAt, updatedAt }

// entry_versions: snapshots for history and restore
```

- Drafts are validated leniently (types and limits, but required fields may be empty), so autosave works on a half-filled form. Submitting for review, approving and publishing need the full check.
- Autosaves by one person within 10 minutes are merged into one history snapshot; workflow changes and restores always get their own.
- **Comparing versions** (`GET /entries/:id/versions/compare?from=N[&to=M]`; without `to`, the entry as it is now) returns the changes as text, computed by `compareValues` in shared (`versionCompare.ts`) with the content type's current schema: groups field by field, lists of groups and blocks item by item (an item one side lacks, or a page whose block type changed, as a whole), other fields as one value each, then fields no longer in the schema by uid. Each change is `changed`, `added` (empty before) or `removed` (empty after); empty values are all alike; references show the linked entry's title, assets the file name; a change whose text looks the same (formatting, pictures, diagrams) carries a note. The history's version dialog shows it as its **Changes** tab, side by side.
- Editing an approved entry returns it to draft: the approval was for different content.
- **Captions.** Every picture an entry holds can have a caption (`captions.ts` in shared): one line of text (spaces trimmed, at most `CAPTION_MAX_LENGTH` 500 characters), printed under the picture and delivered with it. An image or file field's value is the asset id, or `{ assetId, caption }` once it has one; saves store the id alone again when the caption is empty, so values from before captions need no migration (`cleanAssetValue`; readers go through `assetIdOf` / `captionOf`). A diagram's value and the attributes of images and diagrams in rich text hold `caption` themselves, left out when empty. The form shows a **Caption** box under each image of an image field, under a diagram field's picture and under every image and diagram in rich text. Documents print a picture's own caption, else the template block's; the Delivery API gives every expanded asset and diagram a `caption` (`''` when none) and rich text images theirs when set; GraphQL `Asset.caption` / `Diagram.caption`. Version comparisons show it after the file's name ("harbor.png — The pier").
- Every save sends the version being edited; a stale one gets a 409.
- **Finding entries.** The list's search (`q`) matches the title or the text of any text field (single-line and multi-line text, rich text, tables; through groups, global fields and blocks; translations too). Every save stores those texts on the entry as `search: [{ field, text }]` (`searchParts` in shared `search.ts`: a part per value, labelled with the field's name, "Group › Field", "Summary (fr-fr)"; at most `SEARCH_LIMITS.maxChars`), so the search is one query: a case-insensitive match of the escaped text against `title` or `search.text` (never a pattern from the user). Numbers, choices, dates, references, assets and diagrams aren't searched. Content type, global field and section saves rebuild the parts of every entry of the content types they change when `searchSignature` (the text fields' uids, types and names) changes or fields move, and removing a language rebuilds them for the project, so a search never finds a removed field or misses a renamed one; migration 019 built them for existing entries. An item found in a field rather than its title carries `match: { field, text }` (`searchExcerpt`: the first matching part, shortened to the words around the text), which the list shows under the title. No text index: substring matches over one project's entries, like the title search before it.

### Comments

People discuss an entry in comment threads beside it (`services/comments.ts`, `routes/comments.ts`,
`packages/shared/src/comments.ts`).

- **Who.** Everyone with `entries.read` on the entry reads its comments, writes new ones, replies
  and resolves or reopens threads (`/entries/:id/comments`, so a trashed entry's are a 404 like
  the entry). Only a comment's author edits or deletes it (403 `not_your_comment`).
- **Stored** project-scoped in `entry_comments` (`forProject(...).comments`, index
  `{ projectId, entryId, createdAt }` from migration `021-entry-comments`): `{ entryId, threadId,
  field?, body, mentions, createdBy, createdAt, editedAt?, deletedAt?, resolvedAt?, resolvedBy? }`.
  A thread's first comment has `threadId` = its own id and holds the thread's `field` (a
  top-level field uid, checked against the current schema: 400 `unknown_field`) and resolved
  state; replies point at it (a reply to a reply joins the same thread). Text is plain, 1–5000
  characters (`commentProblem`; 400 `invalid_comment`), at most 1000 comments an entry.
- **Deleting** a first comment that has replies blanks it (`deletedAt`, shown as "Comment
  deleted"); otherwise the comment goes, and a blanked first comment goes with its last reply.
- **Mentions** are found by the server in the text (`findMentions`: `@` + a project member's name
  or email at the start of a word, longest name first, not running on into another word), so the
  app, the API and Claude only send text. The writer and people outside the project are never
  mentioned. Each mentioned person gets a `mentioned` notification (opt-outs and read-time access
  checks as §2); an edit notifies only people it mentions for the first time.
- **Deleted with the entry**: deleting it forever and the Trash's purge delete its comments in
  the same transaction (`deleteForever`); deleting the project removes them with everything in
  `forProject`. They aren't a separate retention kind: they live as long as their entry.
- The editor's **Comments** drawer (`pages/entries/EntryComments.tsx`, open threads counted on the
  button, `?comments=open` opens it, as a mention's notification link does); `opencms.py comments`
  / `comment` / `edit-comment` / `delete-comment` / `resolve-comment` / `mentionable`, MCP
  `opencms_comments`.

### Workflow stages

The built-in workflow is Draft → In review → Approved (`TRANSITIONS` in
`packages/shared/src/workflow.ts`). A project's owners (`roles.manage`) can add review stages of
their own between In review and Approved (`project.workflowStages`, at most
`MAX_WORKFLOW_STAGES`: `{ key: 'stage:<uid>', name, enter, leave }`), so an entry's
`workflowStage` is a built-in stage or such a key (`WorkflowStage`, `isWorkflowStage`).

- **Moves.** `workflowTransitions(stages)` builds them: without stages, `TRANSITIONS` unchanged.
  With them, In review → the first stage ("Send to …") instead of Approve; each stage → the next
  one; the last → Approved ("Approve"); any of them → Draft ("Return to draft"). Moving into a
  stage needs a role in its `enter` list, moving out of it (on or back to draft) one in its
  `leave` list, and from one stage to the next both. Owners always may; the role is the member's
  project role (`stageRole`: none when its content type limit leaves the entry read only).
  Forward moves need full validation, as approving does; editing an entry in a stage keeps it
  there. `findTransition` / `allowedTransitions` take the stages and the role, and entry
  responses carry `actions.transitions` (`requiresValid` too) and `stageName`, so clients never
  work them out.
- **Changing the stages.** `GET /projects/:id/workflow` (every member: `stages` with role names
  and entry counts, `workflow` every stage in order, `version`, `canManage`) and `PUT … { stages,
  version }` (the whole list; an existing stage keeps its key, so renaming or reordering keeps its
  entries; `workflowStagesProblem` for names and roles; audited `workflow.changed`). A stage
  can't be removed while live entries are in it (409 `stage_in_use`), and a stale `version` is a
  409 `stale_workflow`. A move into a stage writes `project.lastStageMoveAt`, matching
  `workflowVersion`, in its transaction, so it and a concurrent change of the stages conflict and
  one of them loses: an entry never ends up in a removed stage. Deleting a custom role takes it
  off every stage.
- **Around it.** `notifyWorkflow` tells those who may move the entry on from the stage it went to
  (`review_requested`, with the stage's name: "… sent “Kickoff” to Legal review"); bulk workflow
  moves take any stage as `to` ("2 moved to Legal review", `bulkVerb`'s `stageName`); the entries
  list filters by them; spreadsheets and the audit log name them (`stageLabel`, audit
  `fromName` / `toName`). Client: the project's **Workflow** tab (`WorkflowTab.tsx`), the entries
  list's **Move to a stage…**. `opencms.py stages` / `add-stage` / `change-stage` /
  `remove-stage`, `workflow` and `bulk move --to` by stage name; MCP `opencms_workflow_stages`.

### Edit presence

The entry editor shows who else has the entry open, and warns before you type over someone
else's edits (`services/presence.ts`, `routes/presence.ts`, `packages/shared/src/presence.ts`).
Saves were already safe (a stale `version` is a 409 and the autosaver stops); this keeps people
from getting there.

- **Heartbeat.** Each open editor tab makes up its own id and sends `PUT
  /entries/:id/presence { tab, editing }` at once and every `PRESENCE_LIMITS.heartbeatMs` (15 s),
  and at once when its person starts editing (`client/src/utils/presenceBeat.ts`, one request at
  a time, failures skipped). `editing` means a change in the last `editingIdleMs` (60 s,
  `isEditing`); a beat is due sooner when that runs out, so others see you stop. Closing the tab
  (`pagehide`, unmount) sends `DELETE /entries/:id/presence?tab=` with `keepalive`; signing out
  sends it first and waits for it (`client/src/utils/signOut.ts`), since it needs the session that
  signing out ends. The answer, and
  `GET /entries/:id/presence` (for Claude), is `{ people: [{ id, name, state, since, seenAt, you }],
  editing }`: one item per person (editing if any of their tabs is; `since` the earliest tab,
  `seenAt` the latest beat), editing first, then by when they opened it; `editing` counts the
  others editing.
- **Who.** `entries.read` on the entry (a trashed entry is a 404 like the entry); a person who may
  not edit the entry (`entryActions(...).canEdit`) is stored as viewing whatever their editor says.
- **Stored** project-scoped in `entry_presence` (`forProject(...).presence`, migration
  `022-entry-presence`: unique `{ projectId, entryId, userId, tab }` and a TTL index on
  `expiresAt`): `{ entryId, userId, tab, state, since, seenAt, expiresAt }`, upserted by each beat
  with `expiresAt` = `timeoutMs` (45 s, more than two beats) later. Reads skip records past
  `expiresAt`, since the TTL monitor only runs every minute. Deleting the entry forever deletes
  them (`deleteForever`), and the project with everything in `forProject`.
- **The warning** (`editWarning`): while anyone else is editing, the editor shows "<names> is
  editing this entry right now…" and its form waits (`blocking`) until you choose **Edit anyway**;
  never while you're editing yourself (a change in the last minute), so nobody is stopped
  mid-sentence. `presenceSummary` makes the line beside the faces (`pages/entries/EntryPresence.tsx`,
  `usePresence.ts`). No locks: two people can still edit together, and the version check settles
  who saved first.
- `opencms.py presence`, MCP `opencms_presence`: Claude checks before changing an entry and tells
  the user when someone is editing it (its token never sends heartbeats, so Claude itself isn't
  listed).

### The Trash

Deleting an entry moves it to the project's Trash instead of deleting it, so a misclick loses
nothing (`services/trash.ts`, `packages/shared/src/trash.ts`).

- **Marked in place.** The entry gets `deletedAt` and `deletedBy` and stays in `entries`, so
  everything that rewrites entries (field moves, removing a language) keeps covering it. Every
  read of live entries adds `notTrashed` to its filter: the list, search, reference checks and
  titles, exports, spreadsheets and asset usage. A trashed entry opens as a 404 and counts as a
  missing link, like a deleted one.
- **Trashing** (`DELETE /entries/:id`, the `.own`/`.any` delete rights) bumps the version (so a
  save from what was open fails as stale), removes every published copy (webhooks get
  `entry.unpublished` per environment, with `trashed: true`), keeps the history, is audited
  (`entry.trashed`) and queues an `entry_purge` job for `deletedAt` + `TRASH_RETENTION_DAYS` (30).
- **Restoring** (`POST /entries/:id/restore`, the same rights as deleting it) brings it back as a
  draft with a `restored_from_trash` history snapshot and drops the queued purge; it's never
  published again on its own.
- **Deleting forever** (`DELETE /trash/:id`), **emptying** (`DELETE /trash`, only the entries
  whose content type the caller has `entries.delete.any` for) and the **purge** delete the entry,
  its history, its comments and its purge job in one transaction (audited `entry.deleted` with `forever`, or
  `entry.purged`; webhooks `entry.deleted`). They need `entries.delete.any`, even for your own
  entries: they can't be undone, and contributors only have `.own`. A purge that runs early (a job
  run ahead of time) queues itself again for the entry's date.
- A content type's entries in the Trash still count for its 409 `has_entries` (with
  `trashedCount`), since restoring one would leave it without a content type. Deleting the project
  removes the Trash with everything else. Assets have no Trash.

### Bulk actions

Ticking entries in the entries list (or the Trash) does one thing to all of them at once
(`POST /entries/bulk`, `services/bulk.ts`, `packages/shared/src/bulk.ts`): publish or unpublish
(now, or scheduled with `at`), a workflow move (`to`), trash, and for entries in the Trash restore
and delete forever, at most `BULK_LIMIT` (100) entries a request.

- **Partial success.** Each entry runs on its own, one after another, through the same service
  and rights check as its single-entry route (`publishAs` / `unpublishAs`, `moveEntry` in
  `services/workflow.ts`, `trashAs` / `restoreAs` / `deleteForeverAs`, `scheduleAction`), each in
  its own transaction. So a request never half-does one entry, and an entry that can't be done
  doesn't stop the others: the response lists every entry in order as `{ id, title, ok, error?:
  { code, message } }`, with the same reasons a single action gives (`forbidden`,
  `invalid_entry` with the fields, `invalid_move`, `not_published`, `unique_conflict`, `not_found`).
- **The same side effects.** Audit records and webhooks stay per entry; the audit records carry
  `details.bulk: true`. Bulk actions take each entry's current version, so there's no stale check.
- What's wrong with the request as a whole (no environments or stage, an unknown environment, a
  time in the past) is a 400 before any entry is touched (`bulkActionProblem`, `checkEnvironments`,
  `scheduleTimeProblem`).
- The results dialog sums it up with `bulkSummary` ("12 published, 2 skipped") and lists each
  skipped entry with its reason.

### Importing entries

The entries list's **Import…** makes entries of one content type from an .xlsx or .csv file in
the columns the spreadsheet export writes (`POST /entries/import/preview` and `POST
/entries/import`, raw body like `spreadsheets/read`; `services/entryImport.ts`,
`packages/shared/src/entryImport.ts`), so an export can be edited and imported back.

- **Columns.** Headings match a column's heading ("Contacts › Name") or key (`contacts.name`),
  in any case (`importColumns`). "Entry ID" says which entry a row updates; the other details
  (Stage, Live in, Last changed) are set by the app and left out, like unknown headings and a
  second heading for the same column, and the preview names them. A file with none of the content
  type's columns is a 400 `no_columns`; at most `ENTRY_IMPORT_LIMITS.maxRows` (1,000) rows.
- **Cells** are read back the way `entriesToTable` writes them (`importRows`): a line per value,
  a line per item of a list of groups or blocks (commas between several values in one item),
  Yes / No, a choice's label or value, a linked entry's title (case-insensitive, among the types
  the field links to; two with the title need the ID) or ID, rich text a paragraph per line. An
  empty cell empties the field. Blocks come back grouped by type, since the file keeps each type's
  blocks in its own columns.
- **Creates and updates.** A row without an Entry ID makes a draft (`createEntryAs`, the same as
  `POST /entries`, audited with `details.imported`). With `update=true`, a row with one saves that
  entry (`saveEntryAs`, the same as `PUT /entries/:id`) with the row's values over its own
  (`mergeImported`: single groups field by field, lists of groups item by item, the rest
  replaced), so the fields the file doesn't hold keep their values; without it, such a row is a
  problem. `services/entrySaves.ts` holds both saves, so the routes and the import check and store
  exactly the same.
- **Preview first.** Every row is checked as the save it would be, without saving: cells that
  can't be read, rights (create; edit per entry), an ID that isn't a live entry of the content type,
  draft validation, references, and unique values (against other entries and earlier rows). Each
  problem names its column. The import saves nothing while any row has a problem (400
  `import_problems` with the preview), unless `skipProblems=true`; then each row without one is saved
  on its own, one after another, like a bulk action, and one that fails then (a stale version) is
  reported with the rest saved.

### Localization

A project has locales and a fixed default locale. Top-level fields flagged "Translatable" are
translated per locale; an entry's `fields` hold the default locale's values and `translations`
the others' (only what's filled in). Translations are edits of the entry (same version, history
and workflow) and publish together with it. Readers fall back field by field: to the locale's
fallback, then the default. Delivery `where` filters match default-locale values.

### Collections

| Scope | Collections |
|---|---|
| Org | `users`, `teams`, `team_members`, `sessions`, `personal_tokens`, `login_failures` (a single org is implicit for now; add `organizations` and `orgId` when a second org is needed) |
| Team | `team_blueprints` (the team library), `team_sections` (the pages of flexible documents) |
| Project | `projects` (includes `roleOverrides` and `customRoles`), `project_members`, `content_types`, `content_type_versions`, `global_fields`, `reusable_blocks`, `reusable_block_versions`, `entries`, `entry_versions`, `entry_comments`, `document_templates`, `assets`, `exports`, `environments`, `published_entries`, `delivery_tokens`, `webhooks`, `webhook_deliveries`, `audit_log` |
| System | `jobs`, `migrations` |

Assets, export files and uploaded Word templates are stored in Garage (S3). Mongo holds only
their metadata.

### Schema changes over time

- Each entry records the `contentTypeVersion` it was saved under.
- Adding fields is always allowed.
- Removing a field or changing its type needs confirmation in the builder. The old data stays in the entry but is hidden, and renderers skip unknown fields instead of crashing.
- **Removing fields from templates:** block templates follow paths, so one that prints a removed field would go on printing its hidden values. The diff gives each removed field and block type its uid chain (`SchemaChange.removed`); the content type `PUT`'s 409 `breaking_changes` lists in `details.templateFields` the ones the content type's block templates print (`{ field, path, entriesWithValue, templates }`: live entries holding a value, in any language, by `filledAtChain`), for callers with `templates.manage`. Resent with `removeFromTemplates: true` (403 without `templates.manage`), the save takes them out of those templates in its transaction (version + 1, audited `template.updated` with `removedFields`) through `removeFieldsFromTemplate` (`shared/templateFieldRemoval.ts`): a path is removed when every field it can mean (through repeat aliases, and in a blocks field's items every block type unless an `if alias.$block equals` narrows it) is in a removed one; blocks bound to it are dropped, and so is a plain heading just before naming the field or one in it; text, captions, headers and footers lose those placeholders (dropped when they printed only removed fields); table columns and fixed rows likewise, and a table, repeat or `if` left empty goes too. Word and Markdown templates are filled from the schema, so they're left alone. The builder's Confirm changes dialog offers it (`TemplateFieldsOption`) when one of the fields holds data. The other saves that remove fields a content type prints offer the same, per content type they change (`templateFieldUsesIn`: each use carries `contentType` and a path starting with its title): applying a reusable block's latest version (`POST /reusable-blocks/:uid/apply`, each content type's `ContentTypeSavePlan`; its Updates confirmation) and saving a global field (each content type using it, its resolved schema before and after with the moves made at every place it's used; the builder's dialog). Team section saves don't: they change content types across the team's projects, where the person's right to manage templates differs project by project (and a team admin may hold none), so their removed fields stay printed until someone saves the content type or edits the template.
- **Moving a field** (into a group, out of one, between groups) takes its values along. The builder records each move from where the field was saved to where it is now (uid chains), and the save sends them; the server checks them (from a field, to one of the same type, not onto one that stays), compares the schemas as if the moves had been made in the old one, and in the same transaction moves the values of every entry (fields and translations, with a new version and a "Fields moved" snapshot, so open editors get a 409), of its history and of its published copies. Within a list each item keeps its own; into a list, values go into its first item; out of a list, the first item's value moves and the others stay hidden, which needs confirmation (`shared/fieldMoves.ts`). Moves inside a global field are made at every place a content type uses it (`globalFieldUses`, `movesAt`), in the save that already gives those content types a new version; moves inside a team section, in that section's pages of every flexible content type of the team's projects (`syncTeamSections`).
- A content type with entries, or one that other content types link to, can't be deleted.

### Validation

`buildEntryValidator(schema)` compiles a Zod schema from `FieldDef[]`. It lives in
`packages/shared`, so the client form and the server API enforce exactly the same rules.

**Unique fields.** A top-level single-line text or number field of a content type can be `unique`
(not a list, translatable or Markdown; never in groups, blocks, global fields or sections). No two
live entries of the content type may then hold the same value. Each entry stores the keys its values
reserve, `uniqueKeys: ["<uid>:<normalized value>"]` (`uniqueKey` in `shared/uniqueFields.ts`: text
trimmed, NFC and lower-cased; numbers in one form; empty values reserve nothing), under a unique
index `{ projectId, contentTypeUid, uniqueKeys }` that only covers entries having keys (an empty
list would clash in a multikey index). The index is what makes it safe under concurrent saves: the
server checks first for a readable error (`400 invalid_entry`, the field's error `Already used by
"<title>"`, drafts included so autosave shows it) and turns the index's duplicate key error from a
race into the same refusal (`services/uniqueValues.ts`).

- **The Trash** moves the keys to `trashedUniqueKeys`, so a trashed entry frees its values; restoring
  moves them back, refused with `409 unique_conflict` (naming the field and the entry holding the
  value) if one was taken meanwhile.
- **Content type saves** that change the unique fields (made unique or not, renamed, retyped,
  removed) or move fields recompute every entry's keys in the save's transaction, the Trash's into
  `trashedUniqueKeys`. Making a field unique while live entries share a value is refused with
  `409 duplicate_values` listing them; it can't be acknowledged away.
- Delivery, GraphQL and the generated types don't change: uniqueness is a rule for saves only.

**Auto IDs.** A top-level `group` with `multiple: true` may contain one `auto_id` field, with
`options: { prefix, digits, start, recount: 'manual' | 'on_remove' }`, and at most one each of
`parent_id` and `child_ids`. These fields are not required, multiple, unique or translatable; the
list cannot be localized or nested in another list, blocks, a global field, team section or reusable
block. A `parent_id` stores the linked item's current ID (or null), and `child_ids` is derived in
list order. `idCounters` on each entry is keyed by the list's field path and keeps the highest number
given out, so that, with `recount: 'manual'` (Keep IDs), a removed ID is never reused.
`recount: 'on_remove'` (Recount automatically) closes gaps
when an item is removed, and clears Parent IDs that pointed at the removed item (IDs up to the
counter that no item holds; higher ones are for items numbered in the same save). Adding Auto ID to a populated list assigns IDs in list order.

Every server save path numbers missing IDs and synchronizes parent and child references; the form
uses the same implementation in `packages/shared/src/autoIds.ts`, so preview and persisted values
agree. Shared validation rejects malformed prefixes and options, invalid IDs or parent references,
self-parenting and cycles with field-path errors. Content type saves that add Auto ID or change its
prefix, digits or start rewrite the IDs and their references in all entries, history snapshots and
published copies in the content type save's transaction. Prefix or digit changes need confirmation
and reformat existing IDs; changing the start renumbers in existing order. Those history snapshots
use reason `ids_assigned`.

`POST /projects/:id/entries/:entryId/recount-ids { field, mode: 'gaps'|'order', version }` explicitly
renumbers a list (`gaps` closes gaps in current order; `order` numbers by list position), then
synchronizes parents and children and adds an `ids_recounted` history snapshot. Delivery returns each
list item with `id`, `parent` and `children`; REST `where` can filter `id` and `parent`, GraphQL
exposes them as `String` and `[String]`, and TypeScript type generation includes the same properties.
Spreadsheet export includes ID columns, including Child IDs; import preserves IDs provided by the
file, numbers items that have none, and treats Child IDs as export-only.

---

## 5. Forms and the builder

- `FormRenderer` renders any schema, step by step (`formLayout`: steps list top-level fields; fields in no step go into the last one). A step is complete when its required fields pass validation.
- The **content type builder** is a field tree, reordered with ↑ / ↓ buttons (keyboard and screen reader friendly), with a settings panel per field and a live form preview. The same validation runs live in the builder and on save.

### Editing in the document

Besides the form, the entry editor has views that show the entry as its output and edit it by
clicking on that output. Each person's choice is kept in their account (`preferences.entryView`).
Every view edits the same values, through the same autosave, versions and workflow; only how a
field is found differs.

**The contract is the entry path** (`contacts.2.email`, the keys validation errors use): an output
marks each part it shows with the path of the field it came from (`data-path`), a click on it
reports that path, and the editor opens that field's own form control in a panel beside the
output (`targetAt` in `packages/shared/src/valuePaths.ts` says what a path points at: a field, or an
item of a list of groups or blocks, with breadcrumbs to the lists and items around it).

- **Document (Word/PDF)**: `resolveDocument(…, { edit: true })` records where each part of the IR
  comes from (a `source` path on nodes, `parts` for texts with placeholders, `rowSources` and
  `cells` for list tables) and adds `slot` nodes for what a document leaves out: empty fields, `if`
  sections that are hidden, and the end of each repeated list. `renderHtml(ir, { edit: true })`
  turns them into `data-path` attributes and grey boxes, and lays the nodes out on page sheets
  (page size, margins, header and footer), a new sheet at each explicit page break. Automatic page
  breaks aren't simulated. Without `edit`, neither changes anything, so exports are unaffected
  (a test compares them). The page is the template's own HTML in a frame that runs no scripts
  (`sandbox="allow-same-origin"` without `allow-scripts`, plus the HTML's CSP); the editor listens
  to it from outside and swaps new HTML into its body as values change. Word templates have no
  HTML rendering, so only block templates are offered. The form's steps (and a flexible
  document's pages) stay listed beside the page: one scrolls the frame to the first part showing
  its fields (moved up over the headings just above it), and scrolling marks the step of the first
  part in sight (`utils/entrySteps.ts` maps paths to steps).
- **Frontend (planned)**: the project's website rendered with the entry's unsaved values (a preview
  token and draft values handed to the site, as Contentstack's Live Preview does), with the site's
  elements marked by the same `data-path` attributes. It reuses the panel, the selection and the
  save path; only the surface (a cross-origin frame talking over `postMessage`) is new.

---

## 6. Documents: one rendering engine

Documents have an **intermediate representation (IR)** with three renderers:

```
Entry + Template ──resolve──▶ Document IR ──┬──▶ renderHtml ──▶ Chromium ──▶ PDF
                                            ├──▶ renderDocx (docx library) ──▶ .docx
                                            └──▶ renderMarkdown ──▶ .md (+ pictures ──▶ .zip)
```

The resolver (template + entry → IR) is pure and lives in `packages/shared`, so the browser
preview is exactly what the PDF prints. The IR holds plain text and rich text nodes only, and
renderers escape everything.

**Templates** (`document_templates`) belong to one content type:
- Every content type has a generated **default template** (field order becomes headings and content), so it can export from day one. A group marked `printAs: 'table'` prints there as a table while staying a form for input: a list as a row per item and a column per field (single groups inside it become columns too; tables, diagrams, images and lists don't fit in a cell and are left out), a single group as a label table (the `table` block's `labelColumn`: no header row, the first column names each row).
- **Block templates** are designed in a block editor with a live preview. Blocks: `heading` (optionally outline-numbered: numbers, letters or roman numerals per level, a format such as `Section #`, a number set by hand, or a hidden number that only counts), `text`, `richText`, `image` (an image file or a diagram field), `list`, `table`, `repeat`, `if`, `cover`, `diagram` (the work context diagram), `toc` and `pageBreak`, plus page settings (size, margins, header and footer). A block can be limited to PDF, Word or Markdown.
- Placeholders are plain lookups (`{{field}}`, `{{alias.field}}`, `{{alias.$index}}`, `{{field|fallback}}`), never expressions. Paths that don't match the schema are warnings, not errors (fields can be removed later; they then render empty).
- **Word templates** are uploaded `.docx` files with `{{placeholders}}`, filled by docxtemplater's MIT core: values, loops, conditions, `field=Label` tests and `$block` in blocks. No pictures (a paid module) and no PDF (it would need LibreOffice), so they export Word only. Uploads are refused if they contain macros, embedded objects or links to outside files. Each content type offers a generated starter file.
- **Markdown templates** are uploaded `.md` files (UTF-8, at most 1 MB, kept in the template record) with the same placeholders, filled by docxtemplater's text templater with the same parser. A line holding only section tags is dropped, so repeated list items and table rows stay tight. Values are written as typed (only `|` escaped, so table rows keep their shape); rich text becomes Markdown, and image, diagram and rich text pictures become pictures in the export's folder. They export Markdown only.
- **Markdown exports** are zips: `<entry>.md` and `images/`, holding each picture and diagram the document shows once (`image-N`, `diagram-N`), which the Markdown links to by relative path. A document that shows none (counted as printed by its template: pictures a template leaves out, or empty fields, don't count) is the `.md` file alone, `<title> - <template>.md` as `text/markdown` (`markdownExportFile`); the export's `filename` (and its stored object's extension) says which, and both download routes take the content type from it (`exportContentType`). `renderMarkdown` (shared, `markdown.ts`) writes the IR as CommonMark/GFM (tables as pipe tables, rich text formatting kept, page settings ignored, a table of contents as a list of headings); values are written as typed (no escape characters; only `|` in table cells is escaped so tables keep their shape, with the backslashes just before it doubled so they stay text). In text, blank lines separate paragraphs (written as one blank line) and a line break inside a paragraph is written as two spaces before the newline (a CommonMark hard break, with no visible mark); titles and headings are kept on one line, and table cells write line breaks as `<br>`. A picture with a caption (its own or the template's) is written as `<figure>`, a blank line, `![alt](link)`, a blank line, `<figcaption>caption</figcaption>` (the caption HTML-escaped, so `<`, `>` and `&` stay text) and `</figure>` (the blank lines let viewers read the picture as Markdown inside the HTML); Markdown templates fill pictures the same way. Pictures without a caption stay `![alt](link)`.
- **Images** (template `image` blocks and images in rich text) refer to assets by id. They're embedded as data: URIs in PDF and Word (at most 1600 px), and shown through signed public URLs in previews.

**Security, since users write templates:** Chromium runs with JavaScript off and every network
request blocked except `data:` URIs; every interpolated value is escaped.

**Export jobs:** rendering runs on the background job queue (§8), not in request handlers.
Files are kept in the file store for download.

**The BOSS blueprint** (Business Objectives Software Supplement) is the built-in example: a
content type with a step-by-step form and a full document template (nested repeats, conditional
sections, a context diagram, tables and outline numbering). Projects add it from *Blueprints*;
the seed adds it to Demo Project.

---

## 7. Assets

Uploads are checked by content, not just the declared type (images are fully decoded; no SVG or
HTML). Images can be resized and converted through URL parameters, with a cache per image.
Websites get signed public URLs that carry the asset's version, so replacing a file changes its
URL. An asset used by published content can't be deleted.

### Folders

Files can be sorted into folders (`asset_folders`, project-scoped, one level deep; a file's
`folderId` is a folder or null, "No folder"). Names are checked by `folderNameProblem` and unique
per project through `nameKey` (`folderNameKey`: trimmed, NFC, lower-cased) and a unique index, so a
race between two creates is a 409 too (`folder_exists`); at most `ASSET_FOLDER_LIMITS.maxFolders`
(200). `GET /asset-folders` lists them by name with each one's file count and `unfiled`; `POST`,
`PATCH` (rename) and `DELETE` need `assets.upload`, like `POST /assets/move { assetIds (≤ 100),
folderId | null }` and uploading into a folder (`POST /assets?folder=`). `GET /assets?folder=<id>|none`
filters the list. Only an empty folder can be deleted (409 `folder_not_empty` with the count), so
deleting a folder never loses a file: uploads and moves into a folder bump its `version` inside
their transaction (`claimFolder`), which makes a concurrent delete write-conflict and retry rather
than leave files in a folder that's gone. Moving a file changes nothing a website sees: its URLs
don't carry the folder. Audited: `asset_folder.created` / `renamed` / `deleted`, and
`asset.moved` per file with the folder names `from` / `to`.

---

## 8. Headless delivery

A second API with a separate purpose:

| | Management API | Delivery API |
|---|---|---|
| Path | `/api/...` | `/v1/delivery/...` |
| Auth | Session cookie (UI) | **Delivery token**, scoped to one project and one environment |
| Reads | Drafts and all versions | **Only published content** |
| CORS | Same origin | Open (`*`), ETags |

### Environments and publishing

- Each project has environments, seeded as `development`, `staging` and `production`.
- Publishing copies the saved, fully validated entry into `published_entries`, one document per entry and environment. The Delivery API reads only that collection, so it never sees drafts.
- Workflow stages are separate from publishing: approval decides whether an entry is ready, publishing decides where it is live. Publishing needs a complete entry but not approval, and Authors publish their own entries by default.

### Scheduled publishing

- `POST /entries/:id/schedule { action: publish | unpublish, environment, at }` records a `scheduled_actions` document (project-scoped: who, when, status `scheduled` → `done` / `failed` / `cancelled`, `error`) and queues a `scheduled_action` job for `at`. The time must be in the future and within a year (`scheduleTimeProblem`); scheduling needs the same rights as doing it now (`canScheduleAction`), at most 20 upcoming per entry.
- When the job runs it checks again, as the person who scheduled it: their account is active, they're still a project member with the right for this entry, the entry exists and isn't in the Trash, the environment exists. Then it publishes the entry **as saved then** through the ordinary publishing code, so validation, webhooks and the audit record (`details.scheduled: true`, by the scheduler) are the same. Anything that stops it, including an incomplete entry, makes the action `failed` with a readable `error`; nothing is published. A job that runs before `at` re-queues itself.
- `GET /scheduled[?entry=]` lists `upcoming` (soonest first) and `recent` (newest first); `DELETE /scheduled/:id` cancels one that hasn't run (409 `not_scheduled` after) and drops its job: the scheduler, or anyone with the `.any` right for that action (`canCancelScheduled`). Trashing an entry cancels its actions in the same transaction (`error` "The entry was moved to the Trash"); restoring it doesn't bring them back, and deleting it for good removes them.
- The Publish dialog offers Now or Later (a `datetime-local` picker in the browser's time zone, sent as UTC); the editor shows the entry's next action and the dialog lists them with Cancel; the Entries tab's **Scheduled** view lists the project's.

### Content releases

- **A release is a named set of entries that go out together** to one environment, each one published or unpublished, and it goes all at once or not at all (`services/releases.ts`, `packages/shared/src/releases.ts`, `routes/releases.ts`, mounted under the project router). Managing one needs `releases.manage` (Publishers, Admins and Owners by default); sending it out also needs the caller's rights for each entry, checked with the same per-entry rules as publishing it by hand.
- **Data.** Project-scoped `releases` (`forProject(...).releases`, migration `024-releases`, indexes `{ projectId, createdAt: -1 }` and `{ projectId, 'items.entryId' }`): `{ name, description, environment, items: [{ entryId, contentTypeUid, title, action: publish | unpublish, addedBy, addedAt }], status: 'open' | 'scheduled' | 'released', at, scheduledBy, version, failure: { at, message, problems } | null, releasedAt, releasedBy, createdBy, createdAt, updatedAt }`. Every change bumps `version`; an entry is in a release once, and a release holds at most `RELEASE_LIMITS.maxItems` (100) entries. A released release is read only (409 `already_released` on any change); deleting it unpublishes nothing.
- **All or nothing.** `POST /releases/:id/release` checks every item first: the entry exists and isn't in the Trash, the caller may publish or unpublish it (`entryActions` → `canPublish` / `canUnpublish`, the rules behind `publishAs` / `unpublishAs`), and a publishing item passes full validation and its references (`preparePublish`, the code `publishEntry` uses). If anything fails, nothing goes: 409 `release_problems` with a problem per entry, also stored as the release's `failure`. Otherwise every published copy or removal (`writePublish` / `writeUnpublish`), the per-entry audit records (`details.release`) and the release's own status are written in **one transaction** guarded by its `version` (409 `release_changed`), and the webhooks go out per entry after the commit (`announcePublish` / `announceUnpublish`). So `services/publishing.ts` is split into `preparePublish` / `writePublish` / `announcePublish` (and the unpublish equivalents), which `publishEntry` / `unpublishEntry` call in turn: single, bulk, scheduled and released publishing behave the same.
- **What goes out is each entry as it's saved when the release runs**, not as it was when it was added. Entries moved to the Trash aren't removed from the release: their item state (`trashed`, or `missing` once deleted for good) is computed on read, so the view flags them and they stop the release until they're removed or restored.
- **Scheduling.** `POST /releases/:id/schedule { at }` (`scheduleTimeProblem`) sets `status: 'scheduled'` and queues a `release` job at `at` on the same job queue as scheduled actions (`DELETE …/schedule` cancels it and drops the job). The job runs as the person who scheduled it (account active, still a project member with `releases.manage`), and an early job re-queues itself. A failure puts the release back to `open`, keeps the `failure` so the view shows why, and sends a `release_failed` notification to the scheduler.
- **Audited**: `release.created`, `release.deleted` and `release.released` (`{ name, environment, entries, scheduled? }`); each entry's publish or unpublish is its own `entry.published` / `entry.unpublished` record with `details.release`. Deleting a project purges its releases (`forProject`); there's no retention kind, since a project has few and they're kept until deleted.
- **Routes**: `GET`/`POST /releases`, `GET`/`PATCH`/`DELETE /releases/:id`, `POST /releases/:id/items`, `DELETE /releases/:id/items/:entryId`, `POST /releases/:id/release`, `POST`/`DELETE /releases/:id/schedule`. Reading needs `entries.read`; every change needs `releases.manage`.
- **Client**: Entries tab → **Releases** (`?view=releases`, `ReleasesView.tsx`), and **Add to release…** (`AddToReleaseDialog.tsx`) from the entries list's Actions menu on the ticked entries and from the entry editor. Its "New release…" makes the release, then adds the entries; if adding them fails, the release it made becomes the one picked, so Add tries only the entries again rather than making a second release (`utils/releaseAdder.ts`).
- **Claude**: `opencms.py releases` / `release` / `create-release` / `update-release` / `add-to-release [--unpublish]` / `remove-from-release` / `run-release` / `schedule-release` / `unschedule-release` / `delete-release`, MCP `opencms_releases`.

### Queries

- `GET /v1/delivery/content-types/:uid/entries?where=…&order=…&include=…&limit=&skip=&locale=`, `GET …/entries/:id`, and `GET /v1/delivery/content-types` (schemas).
- **`where` is built from an allowlist of operators** (`$eq $ne $lt $lte $gt $gte $in $nin $exists $contains $startsWith $and $or`). There is no `$regex`: `$contains` and `$startsWith` match escaped literal text, so clients can't run expensive patterns. Field paths are checked against the schema, and the server builds the Mongo filter; client JSON never reaches Mongo.
- `include` resolves references to entries published in the same environment, up to 3 hops.
- **GraphQL** (`POST /v1/delivery/graphql`, same tokens): a schema per project, rebuilt when the content model changes. Typed `where` inputs are converted to the REST query language, so they get the same checks. References resolve directly (batched). Queries only, with depth and field limits; introspection is on.
- **TypeScript types** (`GET /v1/delivery/types`, also a download in the admin UI) are generated on request from the content model and describe the responses exactly.
- **Rendering through the API:** `POST /v1/delivery/content-types/:uid/entries/:id/render` with `{ format, template, locale }` queues a render of the **published** copy (202 with a status URL), on the same engine as in-app export.

### Tokens and limits

- Tokens are random and shown once. Only a sha256 hash is stored, with a visible prefix (`gdt_AbCd…`), `lastUsedAt` and an optional expiry. Creating and revoking them needs `tokens.manage`.
- Rate limiting is per token, in memory (the stack runs one app container). The management API has its own limit (§2, "Request limits").

### Webhooks and background jobs

- Events: `entry.published`, `entry.unpublished` (also when an entry goes to the Trash), `entry.deleted` (deleted for good, from the Trash), `entry.workflow_changed` and `export.completed` (plus `ping` from "Send test"). There's no `entry.updated`: autosave would fire it every few seconds.
- Payloads are signed with HMAC and retried with backoff; every attempt is logged in `webhook_deliveries`. Webhook URLs can't resolve to private addresses (SSRF), and redirects aren't followed.
- A Mongo-backed job queue (a `jobs` collection, claimed atomically by a worker loop) runs webhooks and renders without adding Redis to the stack.

---

## 9. Team library

A team admin saves a project's content type (with its templates and the global fields it uses)
or a global field to the team library; saving again replaces the library copy and bumps its
version. The team's projects add copies from *Blueprints*: missing global fields are created,
existing ones with the same uid are kept, and a content type that links to content types the
project lacks is refused. Copies don't sync. Word and Markdown templates aren't copied (their
files stay with their project).

While each person runs their own installation, libraries move between installations as files:
a team library is **exported** to a JSON file (no ids) and **imported** into a team elsewhere,
after a preview (new / replaces / already the same). Imported items are checked like saved ones,
and again when added to a project.

The file carries the team's sections too (`kind: 'section'`, format version 2; a file without
sections is still written as version 1, so older installations can read it). Unlike library items,
sections are live: an import adds or replaces them like a section save, updating the team's
flexible content types in the same transaction and asking for confirmation when existing pages
could be affected. An import never removes a section.

---

## 10. Infrastructure

- **Docker Compose** (`compose.yaml`): MongoDB 8, a one-shot `mongo-setup`, Garage and the app, on a private `opencms-network`; only the app joins the shared `proxy-network` behind nginx. `compose.dev.yaml` adds loopback-only ports for local development.
- **Secrets** are files under `./secrets/` (made by `scripts/init-secrets.sh` and `scripts/init-garage.sh`), passed as `*_FILE` variables.
- **A single-node replica set**, with a keyfile because auth is on: transactions (saving an entry with its history snapshot, publishing, membership changes) need one.
- **Migrations** are a small runner recorded in the `migrations` collection that creates indexes; there are no collection validators, because every write goes through the app's Zod validation. The container runs them on every start.
- **Tests** run against a real in-memory MongoDB replica set (`mongodb-memory-server`), so there's no Docker in CI; browser tests drive the built app in headless Chrome.

### Operations: backups and restore

Everything OpenCMS keeps is in two places, the database and the file store, and a backup
takes both (README, "Backups and restore"):

- **The database** is dumped with MongoDB's own `mongodump --archive --gzip --oplog`, run in
  the `mongo` container: with the oplog, the dump is one consistent point in time even while
  the app writes. Restoring drops the `opencms` database and runs `mongorestore --oplogReplay`
  (not `--drop`, which re-creates the database users mid-restore and signs mongorestore
  out before the oplog replay).
- **The file store** is copied through the app's own `FileStore` (`list`, `get`, `put`), by
  `server/src/services/backup.ts` run from the app image (`dist/backup.js`), so a backup of
  Garage and of a local folder are the same thing, and a backup taken from one restores
  into the other. Files are copied after the dump, so every file the dump refers to is
  there unless it was deleted during the backup.
- **A manifest** (`manifest.json`) records every file's size and sha256, the dump
  included. Restoring checks the whole backup against it first and refuses one with a
  changed, missing or extra file, or a manifest naming a path outside the backup, before
  touching anything: a damaged backup is never half restored. Restoring the files makes the
  store hold exactly the backup's objects (newer ones are deleted, as the database forgets
  them) and reads every one back to check it arrived intact.
- **The restore drill** restores a backup into a throwaway Compose project (own volumes and
  network, no published ports, files in a local folder) and checks the app migrates and
  serves on it. A backup that has never been restored isn't known to be a backup.

Backups are an operator's job on the server, not something done in the app, so there's no
API for them and no Claude tool.

### Data retention

Some collections grow with every action: finished jobs, webhook deliveries, finished
scheduled actions, exports with their files, the audit log, entry history and notifications. A daily
`maintenance` job (`server/src/services/retention.ts`) deletes what's past its period:

- **Periods** are per kind, in whole days (1 to 3650) or forever (`packages/shared/src/retention.ts`:
  `RETENTION_DEFAULTS`, `retentionProblem`). Operational records go by default (jobs 7 days,
  webhook deliveries 30, scheduled actions 90, notifications 90); exports, the audit log and history stay
  forever until an org admin sets a period. They're stored in the single `org_settings`
  document (`_id: 'org'`) as an org admin's changes; `GET`/`PUT /api/settings/retention`
  (org admins; `PUT` takes any of the kinds, others keep theirs; audited `retention.changed`
  with `from` / `to`) and the **Data retention** page.
- **What goes:** only finished records (jobs done or failed, deliveries that succeeded or
  failed, scheduled actions done, failed or cancelled), never queued or running ones.
  Exports lose their file (through the `FileStore`) and become `status: 'expired'`; the record
  stays, so the history drawer shows "Expired — export again". History keeps each entry's
  latest `HISTORY_KEPT_VERSIONS` (20) versions however old.
- **How:** in batches (ids first, then `deleteMany` by id), across every project, through
  indexes from migration `017-data-retention`, which also queues the first run. Each run
  records its counts in `org_settings.maintenance` (shown as "Last clean-up") and queues the
  next one a day later, also when it fails for good; startup queues one if none is waiting,
  so there's always exactly one.

### Repo shape

```
packages/shared/   # field types and validation, permission catalog and roles, template
                   # resolver and document IR, HTML renderer, type generation
client/            # app shell, builders, form renderer, entry editor, project and role admin
server/            # Express, per-project repositories, permission middleware, Management and
                   # Delivery APIs (REST, GraphQL), renderers, job worker, file store
e2e/               # browser tests
```
