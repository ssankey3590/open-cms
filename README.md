# OpenCMS

**A headless, multi-project CMS: user-defined content types, generated forms, PDF / Word documents.**
*By Stewart Sankey*

---

## Features

How it's designed (tenancy, permissions, data model, documents, delivery) is in
[docs/design.md](docs/design.md).

**Foundations**

- MongoDB 8 (single-node replica set) in Docker
- Organization → Teams → Projects, with projects as the isolation boundary
- Project roles (Subscriber, Contributor, Author, Editor, Publisher, Admin, Owner) with
  per-project permission customization by Project Owners
- Org admin user management, team and project membership, audit log
- Protection against password guessing: sign-in pauses after too many wrong passwords (per
  account and address, per account, per address), and org admins can unlock it
- A limit on how fast the API may be called: 1000 requests a minute (`API_RATE_LIMIT`) per
  signed-in person, or per address for personal access tokens, sign-ins and anyone not signed
  in; past it, 429 with `Retry-After`
- Revocable sessions: Settings lists where you're signed in (browser and system, this device
  marked) and signs out of any of them or all the others; changing your password signs out the
  others, deactivating someone signs them out everywhere, and org admins can sign anyone out
  everywhere. Personal access tokens are separate and keep working
- Password changes on Settings, and admin password resets: org admins give someone a temporary
  password (signing them out everywhere and lifting a sign-in pause), and accounts they add start
  with one; the person has to choose their own before anything else works, tokens included
- `packages/shared`: permission model and helpers used by client and server

**Content model**

- Project-scoped content types and reusable global fields (text, multi-line, number, checkbox,
  date, select, group, global field reference; any field can hold multiple values)
- A schema builder with live validation and a live form preview
- Version history, and confirmation before changes that could hide or invalidate existing content

**Entries**

- Entries created from content types, edited in a generated form that can be split into steps
- Autosave, with drafts allowed to leave required fields empty until submitted for review
- Workflow (draft → in review → approved) with ownership-aware permissions
- Per-entry version history with restore, and entry activity in the audit log

**Documents**

- PDF, Word and Markdown export of any entry, rendered in the background and kept for download
  (Markdown as a zip with its pictures), from designed templates or uploaded Word and Markdown ones
- Document templates designed in a block editor with a live preview; every content type also gets
  a default template listing all its fields
- The **BOSS blueprint**: a ready-made content type, step-by-step form and document template for a
  Business Objectives Software Supplement. Add it to a project from *Content model → Blueprints*

**Headless delivery**

- Environments (development, staging, production by default) and publishing: an entry's
  saved version is copied to the environments you choose
- A read-only **Delivery API** for websites and apps, with delivery tokens per environment
  (see [Delivery API](#delivery-api))
- Signed webhooks for publishing, workflow and export events
- PDF / Word / Markdown rendering of published entries through the API

**More content, assets and sharing**

- More field types: references to other entries, modular blocks, rich text (stored as JSON, not
  HTML), files / images, tables (typed in, pasted from a spreadsheet, or imported from an
  Excel or CSV file), and diagrams (flowcharts drawn in the bundled draw.io editor or imported from
  .drawio files, printed as pictures in PDF and Word)
- An asset library per project: uploads checked by content, image resizing and conversion through
  the URL, and signed public URLs for websites
- Images in PDF / Word documents and in rich text
- Localization: project languages with fallbacks, translatable fields, and translations that publish
  together with their entry
- The **team library**: team admins save a content type (with its templates and global fields) or a
  global field from one project; the team's other projects add copies from *Content model →
  Blueprints*. Libraries move between installations as files: *Team → Library → Export*, then
  *Import…* on the other installation, with a preview of what will be added or replaced
- **Content type restrictions**: Project Owners can limit a role's entry permissions to some content
  types (*Roles & permissions*); entries of other types are read only for that role
- **Custom roles**: Project Owners can add named roles (e.g. "Legal Reviewer") next to the seven
  defaults, starting from a copy of any role, then give them to members like any other role
- **TypeScript types** for delivery clients, and **GraphQL** next to REST in the Delivery API
- **Word templates**: upload a `.docx` with `{{placeholders}}` (*Content model → Document templates →
  Upload Word template*; a starter file lists every field). Loops, conditions and groups work;
  pictures aren't filled in. They export Word files only

**Claude and the API**

- **Personal access tokens** (your name in the menu → *Access tokens*): scripts and assistants use
  the management API as you, with `Authorization: Bearer gpat_…`
- **Claude skills** in `skills/`: Python scripts and instructions so Claude can do anything you can
  in the app, with skills for turning documents into content types, entries and templates and for
  exporting Word documents, plus a local MCP server for Claude Desktop. See
  [skills/README.md](skills/README.md)

**Help**

- The **(?)** icon in the menu opens the help in a new tab: articles on using every part of the app,
  in nested categories, with search. They're Markdown files in `docs/help/` (see
  [Writing help articles](#writing-help-articles))

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite, TypeScript, Material UI, React Router, TipTap (rich text) |
| Backend | Node.js, Express 5, TypeScript, Zod |
| Shared | `@opencms/shared` workspace package (permissions, schemas, validation, document engine) |
| Database | MongoDB 8, single-node replica set (container); native `mongodb` driver |
| File Storage | Garage — S3-compatible (container) |
| Documents | Puppeteer (headless Chromium) for PDF; `docx` for Word; docxtemplater for uploaded Word templates |
| Images | sharp (upload checks and resizing) |
| Delivery API | REST and GraphQL (graphql-js) |
| Auth | JWT (httpOnly cookies), user and permissions loaded per request |
| Containerization | Docker Engine with the Compose plugin (inside WSL on Windows) |

---

## Prerequisites

Make sure you have the following installed before getting started:

- **On Windows: [WSL2](https://learn.microsoft.com/windows/wsl/install) with Ubuntu.** Every
  command in this README runs in a WSL shell, not PowerShell. Clone the repository inside the
  WSL file system (e.g. `~/opencmstion/`), not under `/mnt/c/`: builds and file watching are
  much slower across the Windows boundary.
- [Docker Engine](https://docs.docker.com/engine/install/ubuntu/) with the Compose plugin,
  installed inside WSL (we use the Docker CLI only, not Docker Desktop or Podman). Add yourself
  to the `docker` group so `docker` works without `sudo`:
  `sudo usermod -aG docker $USER`, then open a new shell.
- [Node.js](https://nodejs.org/) v22.12+ (or v20.19+), also inside WSL — only for host-based
  dev; the container image brings its own Node 22
- [Git](https://git-scm.com/)
- Nothing extra for diagram fields: draw.io's webapp is copied out of the pinned
  [jgraph/drawio](https://hub.docker.com/r/jgraph/drawio) image with Docker (`npm run drawio`,
  which `scripts/startup.sh` runs). The container image brings its own copy.

**Recommended VS Code Extensions:** Docker, MongoDB for VS Code, ESLint, Prettier

---

## Local Development Setup

> **These steps are for running OpenCMS on your own machine.** They are not how the
> construct / staging / prod servers are set up. The servers don't build from source,
> run `npm`, or use `compose.dev.yaml`, `server/.env` or the seed data. They pull a
> pipeline-built image and run `compose.yaml` behind the shared nginx proxy — see
> [Server Deployment](#server-deployment).

### Quick setup

After cloning (step 1) and with the [prerequisites](#prerequisites) installed, one command runs
steps 2–8:

```bash
bash scripts/startup.sh
```

It creates `proxy-network` and the secrets, writes `server/.env` (MongoDB, JWT and Garage
settings), installs dependencies, starts MongoDB and Garage and sets up Garage, copies draw.io out of
its pinned image (for diagram fields), runs the migrations,
offers to load the demo data, and offers to start the dev servers. Running it again keeps what's
already set up. If secrets or `server/.env` already exist, it asks whether to replace them;
replacing the secrets also deletes the local database and files, since they only work with the
secrets they were made with. A replaced `server/.env` is kept as `server/.env.<date>.local`.
`bash scripts/startup.sh --reset` starts over without asking.

The steps below are what it does, for doing them by hand.

### 1. Clone the repository

```bash
git clone https://github.com/ssankey3590/open-cms.git
cd opencms
```

### 2. Install dependencies

```bash
npm install
```

Installs dependencies for `packages/shared`, `client/` and `server/` via npm workspaces.

> Run the commands below from a WSL shell in the repository folder. Locally, always pass both files — `compose.yaml` publishes no ports on its own
> (see [Compose Files](#compose-files)).

### 3. One-time host setup: proxy network and secrets

```bash
docker network create proxy-network
bash scripts/init-secrets.sh
```

`proxy-network` is the shared network nginx uses on the servers; the stack expects it
to exist everywhere, so locally you create an empty one. `init-secrets` creates `./secrets/` (git-ignored) with the MongoDB
root and app passwords, the replica-set keyfile, the app's connection string and the JWT secret. If
`server/.env` doesn't exist yet, it creates it with the matching `MONGODB_URI` and `JWT_SECRET`; if it
exists and doesn't match, it prints the two lines to set.

If `./secrets/` already has files, the script asks whether to delete them and start over (keep them
unless you're starting from scratch: the database and file volumes only work with the secrets they
were set up with). `--reset` replaces them without asking; with no terminal to ask on, they're kept.
After a reset, remove the old volumes (`docker compose -f compose.yaml -f compose.dev.yaml down -v`,
which deletes their data) and run step 5 again.

### 4. Start the database and file storage

```bash
docker compose -f compose.yaml -f compose.dev.yaml up -d mongo mongo-setup garage
```

This starts MongoDB (`opencms-mongo`) and Garage (`opencms-garage`), with ports bound to
`127.0.0.1` only. `mongo-setup` is a one-shot container that initiates the replica set
and creates the app's database user (`opencms`, limited to the `opencms` database); it
exits once done and is safe to re-run.

### 5. Initialise Garage (first run only)

```bash
bash scripts/init-garage.sh
```

Creates the storage layout, the `opencms-files` bucket and an access key. The key is
written to `./secrets/opencms_garage_*.txt` and printed as `GARAGE_*` lines for `server/.env`.
Only re-run it after deleting the `opencms_garage_meta` / `opencms_garage_data` volumes.

> **Steps 6–9 are for host-based dev** (hot reload via `npm run dev`). If you only want
> to run the app in containers, skip to
> [Running the Full Stack Locally in Containers](#running-the-full-stack-locally-in-containers)
> — the container doesn't use `server/.env`.

### 6. Check `server/.env` (host-based dev)

The dev server, `npm run migrate` and `npm run seed` read `server/.env`. Step 3 created it with
`MONGODB_URI` and `JWT_SECRET`, which is enough to run: without Garage settings, files go to a
local folder. To store them in Garage instead, add the `GARAGE_*` lines step 5 printed. For
diagram fields, copy draw.io's webapp out of its pinned image and point `DRAWIO_DIR` at it:

```bash
npm run drawio     # copies it into ./drawio (git-ignored); does nothing when it's up to date
echo "DRAWIO_DIR=$(pwd)/drawio" >> server/.env
```

Run `npm run drawio` again after the pinned version changes (see
[Keeping draw.io up to date](#keeping-drawio-up-to-date)); the e2e tests use `./drawio` too.
`server/.env.example` lists every setting; see [Environment Variables](#environment-variables).

### 7. Run the migrations and seed

```bash
npm run migrate
npm run seed
```

Migrations create the indexes. The seed (which also migrates) creates
`admin@opencms.dev` (org admin, owner of the demo project) and `user@opencms.dev`
(editor on the demo project), both with password `password123`, plus a Demo Team and
Demo Project. Development only.

### 8. Start the development servers

```bash
npm run dev
```

Or run `npm run dev:server` and `npm run dev:client` in separate terminals. Vite proxies
`/api` to the Express server, so the browser only talks to `localhost:5173`.

### 9. Verify everything is running

| Service | URL |
|---|---|
| Frontend | <http://localhost:5173> |
| API | <http://localhost:3001/api/health> |

---

## Running the Full Stack Locally in Containers

Use this to check the production image on your machine before pushing. It's still
local-only: it builds the image from your working copy and uses `compose.dev.yaml` for
ports and plain-HTTP cookies.

The `opencms` service builds the [Dockerfile](Dockerfile): a single image containing the
Express API, the built React client, and Chromium for PDF export. On startup it loads
its secrets from `/run/secrets`, applies pending migrations (`dist/migrate.js`), then
serves everything on port 3001.

After steps 1–5 (steps 6–9 aren't needed for this):

```bash
docker compose -f compose.yaml -f compose.dev.yaml up -d --build
docker exec opencms opencms-entrypoint.sh node dist/seed.js     # first run only
```

Open <http://localhost:8080> (from Windows too: WSL forwards `localhost`). Logs: `docker logs -f opencms`.

One-off commands inside the container need the `opencms-entrypoint.sh` prefix (as above) so
they see the secrets — `exec` sessions don't inherit the entrypoint's environment.

### Rebuilding after code changes

Rebuild the image from your working copy and replace only the running app container
(MongoDB and Garage keep running, data is untouched):

```bash
docker compose -f compose.yaml -f compose.dev.yaml build opencms
docker compose -f compose.yaml -f compose.dev.yaml up -d --no-deps --force-recreate opencms
docker logs -f opencms    # expect "Server running on port 3001"; Ctrl+C to stop following
```

- `--force-recreate` always swaps in a fresh container, even when Compose thinks nothing
  changed.
- `--no-deps` leaves `opencms-mongo` and `opencms-garage` alone.
- New migrations in `server/src/db/migrations.ts` are applied automatically on startup.
- To rebuild from scratch (e.g. after dependency changes misbehave), add `--no-cache`
  to the `build` command.
- Old images pile up with each rebuild; clean them with `docker image prune`.

---

## Compose Files

| File | Used on | Purpose |
|---|---|---|
| `compose.yaml` | Everywhere | The stack. Publishes **no** ports. |
| `compose.dev.yaml` | Local machines only | Adds `127.0.0.1` ports: MongoDB 27017, Garage 3900, app 8080; disables secure cookies for plain HTTP. |

Networks:

- **`proxy-network`** (external, shared) — only the `opencms` app joins it. Nginx proxies
  to `http://opencms:3001`.
- **`opencms-network`** (private to this stack) — `opencms`, `mongo`, `mongo-setup` and `garage`
  talk to each other here. MongoDB and Garage are on this network only.

Every service has `restart: unless-stopped`, a `json-file` logging block with size
limits (the servers have no daemon-wide log limit), and `no-new-privileges`.

---

## Server Deployment

> **Draft.** This will change once the CI pipeline and nginx site config are in
> place. The servers run Docker too, follow the conventions in the
> `staging-server` repo (phase 12, Blik360), and never use `compose.dev.yaml`,
> `server/.env` or the dev seed accounts.

Stack directory: `/srv/stacks/apps/opencms/` containing `compose.yaml`, `garage.toml`, `scripts/` and
`secrets/`. No source checkout or `compose.dev.yaml` is needed.

```bash
cd /srv/stacks/apps/opencms
bash scripts/init-secrets.sh                         # first deploy only
echo "OPENCMS_IMAGE=<registry image>:<tag>" > .env   # the project's registry image; see CI/CD and Versioning
docker compose config --quiet                       # validate
docker compose pull
docker compose up -d --no-build mongo mongo-setup garage
bash scripts/init-garage.sh                          # first deploy only
docker compose up -d --no-build
docker exec nginx-proxy nginx -t && docker exec nginx-proxy nginx -s reload
```

`.env` here is only compose variable interpolation (`OPENCMS_IMAGE`); secrets stay in
`secrets/`. Reload nginx whenever the `opencms` container is recreated — nginx caches the
container's IP.

The nginx site must proxy every path to the app, including `/v1/` (the Delivery API), not
only `/` and `/api/`.

The app sends its own security headers (Content-Security-Policy, `X-Frame-Options`,
`X-Content-Type-Options`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`,
`Permissions-Policy`, and HSTS when `COOKIE_SECURE` is on; see docs/design.md §2 "Security
headers"). Don't add these in the nginx site as well: a second Content-Security-Policy is
enforced *on top of* the app's, so a looser one changes nothing and a different one breaks
pages (the draw.io editor and the Delivery API need their own). nginx only needs to pass them
through, which it does by default.

### Upgrade notes

- **Revocable sessions (migration `013-sessions`).** Sign-in cookies now name a session stored
  in the `sessions` collection, and cookies from earlier versions don't, so they're refused:
  after this upgrade **everyone is signed out once and signs in again**. Nothing else is needed
  (the migration runs on startup). Personal access tokens, delivery tokens and webhooks keep
  working.
- **Trash for entries (migration `014-entry-trash`).** Deleting an entry now moves it to the
  project's Trash for 30 days instead of deleting it. Webhook receivers that listened for
  `entry.deleted` to take an entry off a website should also listen for `entry.unpublished`: that
  is what they now get, once per environment, when an entry goes to the Trash; `entry.deleted`
  comes only when it's deleted for good (from the Trash, or 30 days later).
- **Scheduled publishing (migration `015-scheduled-actions`).** Entries can be published or
  unpublished at a set time, run by the app's job worker. Nothing to do on upgrade; scheduled
  actions run only while the app is up, so one due during downtime runs as soon as it's back.
- **Data retention (migration `017-data-retention`).** A daily clean-up, run by the app's job
  worker, now deletes finished jobs after 7 days, webhook deliveries after 30 and finished
  scheduled actions after 90. Exports, the audit log and entry history are kept forever as
  before until an org admin sets a period on the **Data retention** page. The migration adds
  indexes on large collections (`audit_log`, `entry_versions`), which can take a while on a
  big database the first time the app starts.
- **Notifications (migration `018-notifications`).** The top bar's bell lists in-app
  notifications (entries submitted for review, approved or returned to draft, failed scheduled
  actions, being added to a team or project). The migration adds the `notifications` indexes.
  They're kept 90 days, a new kind on the **Data retention** page. There's no email yet.
- **Protection against requests from other websites (CSRF).** Changes made with the sign-in
  cookie now also need the session's security token, which the app's pages send for you. No
  one has to sign in again (the app picks the token up when it loads), but a browser tab left
  open from before the upgrade gets "Reload the page and try again" on its next change, until
  it's reloaded. Scripts and Claude, which use personal access tokens, aren't affected.

---

## Backups and restore

Three scripts in `scripts/` back up everything OpenCMS keeps (the MongoDB database and every
file in the file store: uploads, exports, Word templates, diagram pictures) and put it back.
They run from the stack directory (the repo root locally, where they add `compose.dev.yaml`
themselves; `/srv/stacks/apps/opencms` on a server), with the Docker CLI only, against the
running stack. The file store is copied by the app image itself (`node dist/backup.js`,
through the same code the app uses), so Garage and a local `STORAGE_DIR` both work.

```bash
bash scripts/backup.sh --keep 14          # a new backup, then keep the newest 14
bash scripts/restore-drill.sh             # prove the latest backup restores (touches nothing)
bash scripts/restore.sh latest            # what a restore would replace (changes nothing)
bash scripts/restore.sh latest --yes      # stop the app, restore, start the app
```

**What a backup is.** One folder per backup, `backups/<UTC time>/` (for example
`backups/2026-12-05T03-00-00Z/`; git- and docker-ignored; `OPENCMS_BACKUP_DIR` moves it):

| File | What it holds |
|---|---|
| `mongo.archive.gz` | `mongodump --archive --gzip --oplog`, run in the `mongo` container with the root password from `secrets/`: the whole database at one point in time |
| `files/<key>` | every object in the file store, under its storage key |
| `manifest.json` | when it was made, how many files and bytes, and the size and sha256 of every file above |

The app keeps running during a backup. A backup is written to `backups/.<name>.partial` and
renamed only when complete, so a failed one never looks like a backup. `--keep N` then
deletes all but the newest N.

**Scheduling.** Run it from the server's crontab, for example nightly at 03:00 and a drill on
the first of each month (`crontab -e` as the user that owns the stack directory):

```cron
0 3 * * *  cd /srv/stacks/apps/opencms && bash scripts/backup.sh --keep 14 >> backups/backup.log 2>&1
30 4 1 * * cd /srv/stacks/apps/opencms && bash scripts/restore-drill.sh >> backups/drill.log 2>&1
```

**Off-site copies.** Backups on the server's own disk don't survive losing the server. Copy
each folder somewhere else after it's made (another machine with `rsync -a backups/ backup-host:opencms/`,
or an S3 bucket in another location), and keep `secrets/` safe separately: the database dump
holds the users' password hashes and every entry, so store backups as carefully as the
database itself. `restore.sh` and the drill take a folder anywhere on disk, so a copied-back
backup restores the same way.

**Restoring** replaces the whole database (`mongorestore --oplogReplay --drop`) and every file
in the file store (files made since the backup are deleted) with the backup's, so everything
written since the backup is lost. `restore.sh` first checks every file against the manifest
and refuses a backup that doesn't match (a changed, missing or extra file) before touching
anything. Without `--yes` it only says what it would replace. With it, it stops the app,
restores the database and the files, and starts the app again, which applies any pending
migrations (so an older backup works with a newer image). If a step fails the app stays
stopped; fix the problem and run the restore again. In host-based dev, stop `npm run dev`
first.

**The restore drill** (`scripts/restore-drill.sh [backup]`, the latest by default) proves a
backup can actually be restored, without touching the running stack: it checks the
manifest, restores the backup into a throwaway Compose project with its own containers,
network and volumes (`scripts/restore-drill.compose.yaml`: no container names, ports or
`proxy-network`; the drill's app keeps its files in a local folder instead of Garage),
starts the app on it (migrations run first), restores and re-reads every file, runs the
health check, prints how many users, projects, entries and assets came back, and removes the
throwaway project. It exits 0 only when all of that worked. It needs the app image,
`secrets/` (the drill's MongoDB uses the same passwords) and Docker Compose 2.24.4 or later
(the override uses `!reset` and `!override`).

The database is restored by dropping the `opencms` database and then running
`mongorestore --oplogReplay` (not `--drop`, which re-creates the database users and so signs
mongorestore out before it replays the oplog). Run it after setting up backups,
after upgrades and regularly from cron.

---

## CI/CD

GitHub Actions ([.github/workflows/](.github/workflows/)) runs the pipeline on pull requests,
the default branch and version tags. Each job just runs a script in [.build/](.build/), so you
can run the same check locally before pushing.

| Workflow | Job                | What it does                                                                           | Run it locally           | Blocks the build? |
|----------|--------------------|----------------------------------------------------------------------------------------|--------------------------|-------------------|
| CI       | `lint`             | ESLint, shared + client + server + e2e + bdd                                           | `sh .build/lint.sh`      | Yes               |
| CI       | `typecheck`        | `tsc` for shared + client + server + e2e + bdd                                         | `sh .build/typecheck.sh` | Yes               |
| CI       | `test`             | Vitest, shared + client + server (server tests start an in-memory MongoDB replica set) | `sh .build/test.sh`      | Yes               |
| CI       | `bdd`              | Gherkin features (Cucumber.js) against the API and shared code, in-memory MongoDB      | `sh .build/bdd.sh`       | Yes               |
| CI       | `e2e`              | Browser tests: built client + API in headless Chrome (failure screenshots kept)        | `sh .build/e2e.sh`       | Yes               |
| CI       | `audit`            | `npm audit --audit-level=high`                                                         | `npm audit`              | No (advisory)     |
| CI       | `package`          | Builds the image; pushes it on the default branch and `v*` tags                        | `sh .build/package.sh`   | —                 |
| Security | `codeql`           | CodeQL code scanning (JavaScript/TypeScript, Python, workflows), in the Security tab    | —                        | No (report only)  |
| Security | `secret-detection` | gitleaks over the git history                                                          | —                        | No (report only)  |
| draw.io update | `drawio-update` | Weekly: opens a pull request when there's a newer draw.io (below)                  | `sh .build/drawio-update.sh` | —             |

The check jobs run in the `node:22-bookworm-slim` container (the Dockerfile's `NODE_IMAGE`;
keep the two in sync) and share their setup in [.github/actions/node-setup](.github/actions/node-setup/action.yml),
which caches npm's cache, the MongoDB binary and Puppeteer's Chrome per job. The `e2e` job
installs the headless Chrome build Puppeteer is pinned to, with its system libraries
(`puppeteer browsers install chrome-headless-shell --install-deps`). Chrome runs without its
sandbox there, because the container runs as root. JUnit reports, the BDD HTML report and
e2e failure screenshots are kept as the run's artifacts.

Pull requests build the image without pushing it, which proves the Dockerfile still works.
Only the default branch and version tags push, to the repository's GitHub Container Registry
package (`ghcr.io/<owner>/<repo>`, lowercased), with the workflow's `GITHUB_TOKEN`. The default
branch is `main` in the workflow's `push` trigger; change it there if the default branch moves.
Other environments get their image by running the same workflows in their own repository.

`.build/package.sh` uses `docker`. Locally it only
builds (tagged `localhost/genova:<sha>`). It pushes only when `PUSH=true`.

### Keeping draw.io up to date

draw.io (the diagram editor and renderer) comes from the `jgraph/drawio` image, pinned by
digest in the Dockerfile's `DRAWIO_IMAGE`: the app image, dev (`npm run drawio`) and CI's e2e
job (`drawio-files`) all use that one pin. Builds never pull an unpinned `latest`, so the same
commit always builds the same draw.io, and a new release is tested before it's used.

New releases arrive as pull requests: the `draw.io update` workflow runs every Monday (and on
demand from the Actions tab, "Run workflow"). It looks up jgraph's newest release on Docker Hub
and, when it's newer than the pin, pushes `chore/drawio-<version>` with the pin moved to it and
opens a pull request. That pull request's CI runs the e2e tests (which draw and render
diagrams) and builds the image with the new draw.io. Merge it when it passes; then everyone
runs `npm run drawio`. Each version is proposed once: delete its branch to have it proposed
again (turn on Settings → General → "Automatically delete head branches" to clean up merged ones).

Setup, once per repository: create a fine-grained personal access token (or a GitHub App
token) for this repository with **Contents** and **Pull requests** read and write, and add it
under Settings → Secrets and variables → Actions as `DRAWIO_UPDATE_TOKEN`. The workflow's own
`GITHUB_TOKEN` isn't enough: pull requests it opens don't trigger CI.

To move the pin by hand: `sh .build/drawio-update.sh` (newest release) or
`sh .build/drawio-update.sh 32.7.1` (that version), then `npm run drawio`. It needs `curl`,
`jq` and Docker.

### Versioning

Releases use [Semantic Versioning](https://semver.org/) git tags: `vMAJOR.MINOR.PATCH`.

| Pipeline | `APP_VERSION` (in the image, shown by `/api/health`) | Image tags pushed |
|---|---|---|
| Tag `v1.4.2` | `1.4.2` | `1.4.2`, `1.4`, `<sha>` |
| Default branch | `git describe`, e.g. `1.4.2-3-gabc1234` (3 commits after v1.4.2) | `<sha>`, `main` (default branch name), `latest` |
| Pull request | same as default branch | nothing (build only) |

To cut a release from the default branch:

```bash
git checkout main && git pull
git tag -a v1.4.2 -m "Release 1.4.2"
git push origin v1.4.2
```

Choosing the number: bump **PATCH** for fixes, **MINOR** for new features that keep
existing behaviour working, and **MAJOR** for breaking changes (e.g. a migration that needs
manual steps, or removed features). Deploy servers by a specific version or `<sha>` tag,
never `latest`, so you always know what's running. Check a server with
`curl https://<server host>/api/health`.

---

## Project Structure

```
opencms/
├── packages/shared/         # @opencms/shared: permission catalog + default roles, org/team roles,
│                            # helpers used by both client and server
├── client/                  # React frontend (Vite)
│   └── src/
│       ├── components/      # App shell, UI primitives, route guard
│       ├── contexts/        # Auth context
│       ├── pages/           # Home, team, project (tabs in pages/project/), users
│       ├── types/           # API response shapes
│       └── utils/           # API client, data-loading hook
│
├── server/                  # Node.js/Express backend
│   ├── src/
│   │   ├── db/              # Mongo connection, document types, migrations, per-project scoping
│   │   ├── http/            # Error handling, request validation
│   │   ├── middleware/      # Auth, team/project access and permission checks
│   │   ├── routes/          # auth, users, teams, projects
│   │   ├── services/        # Access resolution, audit, DTOs, tokens, PDF, storage
│   │   ├── app.ts           # Express app (imported by tests)
│   │   ├── index.ts         # Starts the server
│   │   ├── migrate.ts       # Applies migrations
│   │   └── seed.ts          # Development data
│   └── test/                # Vitest API tests (in-memory MongoDB)
│
├── e2e/                     # Browser tests (Puppeteer + Vitest); `npm run test:e2e`
├── bdd/                     # Gherkin features for every user-facing feature (Cucumber.js); `npm run test:bdd`
├── docs/design.md           # Design: tenancy, permissions, data model, documents, delivery
├── docs/help/               # Help articles (Markdown), shown at /help in the app
├── skills/                  # Claude skills and the MCP server (Python); see skills/README.md
├── .build/                  # CI job scripts: lint, typecheck, test, package (image), drawio-update
├── .github/workflows/       # GitHub Actions: ci.yml, security.yml, drawio-update.yml
├── scripts/                 # startup.sh, init-secrets.sh, init-garage.sh, drawio.sh
├── docker/                  # Image entrypoint (loads *_FILE secrets)
├── secrets/                 # Docker secret files (git-ignored)
├── Dockerfile               # App image (API + built client)
├── compose.yaml             # Stack: mongo, mongo-setup, garage, opencms (all environments)
├── compose.dev.yaml         # Local-only overlay: loopback ports
├── garage.toml              # Garage config
└── package.json             # Root workspace config
```

---

## Environment Variables

For host-based dev these live in `server/.env`. In the container, the non-secret values are set in `compose.yaml` and the secrets come from `./secrets/` via `*_FILE` variables (e.g. `JWT_SECRET_FILE`).

| Variable | Description | Example |
|---|---|---|
| `MONGODB_URI` | MongoDB connection string (`directConnection=true` from the host) | `mongodb://opencms:<pw>@localhost:27017/opencms?authSource=admin&directConnection=true` |
| `MONGODB_DB` | Optional. Database name | `opencms` (default) |
| `JWT_SECRET` | Secret key for signing JWTs | Long random string (printed by `init-secrets`) |
| `PORT` | Port the API runs on | `3001` |
| `GARAGE_ENDPOINT` | Garage S3 API URL. Without it, exported files go to a local folder (`STORAGE_DIR`) | `http://localhost:3900` |
| `GARAGE_REGION` | Garage S3 region | `garage` |
| `GARAGE_BUCKET` | Bucket for exported documents | `opencms-files` |
| `GARAGE_ACCESS_KEY_ID` | Garage access key (from `init-garage`) | `GK...` |
| `GARAGE_SECRET_ACCESS_KEY` | Garage secret key (from `init-garage`) | — |
| `COOKIE_SECURE` | Optional. Force the `Secure` cookie flag on/off. Defaults to on when `NODE_ENV=production` | `false` |
| `CORS_ORIGIN` | Optional. Comma-separated origins, only if the client is served from another origin | `https://cms.example.com` |
| `PUBLIC_URL` | Optional. The address people open the CMS at, for single sign-on: each provider's callback (redirect) URL is `<PUBLIC_URL>/api/auth/sso/<slug>/callback`, the URL to register with the identity provider. Defaults to the request's protocol and host; set it when a proxy changes them | `https://cms.example.com` |
| `DELIVERY_RATE_LIMIT` | Optional. Delivery API requests per minute per token | `600` (default) |
| `PREVIEW_RATE_LIMIT` | Optional. Requests per minute per address to the Preview API (`/v1/preview`), counted before the preview token is checked | The higher of `API_RATE_LIMIT` and `DELIVERY_RATE_LIMIT` (default) |
| `PUBLIC_ASSET_RATE_LIMIT` | Optional. Requests per minute per address to signed asset URLs (`/v1/assets/…`) | The higher of `API_RATE_LIMIT` and `1000` (default) |
| `PUBLIC_DIAGRAM_RATE_LIMIT` | Optional. Requests per minute per address to signed diagram pictures (`/v1/diagrams/…`) | The higher of `API_RATE_LIMIT` and `1000` (default) |
| `API_RATE_LIMIT` | Optional. Requests per minute to the app's API (`/api`, but the health check): per person for someone signed in, per address for personal access tokens, sign-ins and anyone not signed in. Past it: 429 with `Retry-After` | `1000` (default) |
| `TRUST_PROXY` | Optional. Express `trust proxy`: which proxies' `X-Forwarded-For` gives the client's address, which the sign-in throttle and the API's request limit count by. The default trusts loopback and private networks (nginx in compose); set it to your proxy's address or hop count if it's elsewhere, or `false` with no proxy | `loopback, linklocal, uniquelocal` (default) |
| `PASSWORD_RESET_RATE_LIMIT` | Optional. **Forgot password?** requests per address per 15 minutes. Past it: 429 `rate_limited` | `20` (default) |
| `WEBHOOK_ALLOW_PRIVATE_URLS` | Optional. Allow webhooks to private/local addresses. **Local development only** | `true` |
| `ASSET_URL_SECRET` | Optional. Signs public asset URLs; derived from `JWT_SECRET` when not set (changing either changes every asset URL) | Long random string |
| `SMTP_HOST` | Optional. SMTP server for email: self-service password reset (**Forgot password?** on the sign-in page) and emailed copies of notifications. Without it nothing is emailed: **Forgot password?** still shows and takes requests, but sends no link | `smtp.example.com` |
| `SMTP_PORT` | Optional. SMTP server port | `587` (default), `465` with `SMTP_SECURE=true` |
| `SMTP_SECURE` | Optional. `true` connects with TLS from the start (SMTPS, usually port 465). STARTTLS isn't supported, so without it mail and the SMTP password are sent unencrypted: only leave it off for a server on a trusted network | `true` |
| `SMTP_USER` / `SMTP_PASS` | Optional. SMTP sign-in (`AUTH PLAIN`), used when both are set | — |
| `SMTP_FROM` | Optional. Sender address of the emails | `noreply@opencms.local` (default) |
| `APP_URL` | Optional. The app's address, which password reset emails link to (`<APP_URL>/reset-password?token=…`). Set it whenever `SMTP_HOST` is set | `http://localhost:3000` (default) |
| `STORAGE_DIR` | Optional. Folder for exported files when Garage isn't configured. Defaults to a folder in the system temp dir | `./.data/files` |
| `DRAWIO_DIR` | draw.io's webapp, for diagram fields: the editor is served from it at `/drawio`, and the server renders diagrams with it. Without it, diagram fields can't be drawn (saves get a 503). Set in the image; in dev, the folder `npm run drawio` fills | `/home/me/opencms/drawio` |
| `PUPPETEER_EXECUTABLE_PATH` | Chromium for PDF export (set in the image). Without it, Puppeteer's headless shell is used: `npx puppeteer browsers install chrome-headless-shell` | `/usr/bin/chromium` |
| `CLIENT_DIST_DIR` | Optional. Serve the built client from this folder (set in the image) | `/app/client/dist` |

---

## Available Scripts

From the project root:

| Command | Description |
|---|---|
| `npm run dev` | Start API and frontend together with hot reload |
| `npm run dev:server` | Start the API in development mode with hot reload |
| `npm run dev:client` | Start the React frontend with hot reload |
| `npm run lint` | ESLint, shared + client + server |
| `npm run typecheck` | TypeScript type-check, shared + client + server |
| `npm test` | Vitest, shared + client + server (`npm run test:watch --workspace=server` to watch) |
| `npm run test:bdd` | The behavior specifications: Gherkin features in `bdd/features/` run by Cucumber.js against the API and an in-memory MongoDB (see [bdd/README.md](bdd/README.md)). The Claude tools' features need `python3` |
| `npm run test:e2e` | Browser tests (Puppeteer): builds the client and runs it against the API and an in-memory MongoDB. First install Chrome once: `npx puppeteer browsers install chrome-headless-shell` |
| `npm run build` | Build shared, server and client (shared first: the compiled server loads its `dist/`) |
| `npm run migrate` | Apply pending migrations to the database in `server/.env` |
| `npm run seed` | Create the development users, team and project |
| `npm run drawio` | Copy draw.io's webapp out of its pinned image into `./drawio` (for diagram fields; does nothing when it's up to date) |
| `npm run backup --workspace=server -- backup\|verify\|restore <folder>` | The file-store half of a backup, from source with `server/.env` (the scripts run the same from the app image; see [Backups and restore](#backups-and-restore)) |
| `bash scripts/backup.sh [--keep N]` / `restore.sh <backup> [--yes]` / `restore-drill.sh [backup]` | Back up the database and files, restore a backup, prove a backup restores ([Backups and restore](#backups-and-restore)) |
| `docker compose -f compose.yaml -f compose.dev.yaml up -d mongo mongo-setup garage` | Start MongoDB and Garage for host-based dev |
| `docker compose -f compose.yaml -f compose.dev.yaml up -d --build` | Build and start the full stack, including the app |
| `docker compose -f compose.yaml -f compose.dev.yaml down` | Stop all services (add `-v` to also delete data volumes) |

To browse the database, connect MongoDB Compass (or `mongosh`) to the host `MONGODB_URI`.

---

## Architecture Overview

**Development:**
```
Browser
  └── React Frontend (Vite, port 5173)
        └── Express API (Node.js, port 3001)
              ├── MongoDB (port 27017)     — users, teams, projects, content
              └── Garage (port 3900)       — generated Word and PDF files
```

**Deployed (construct / staging / prod):**
```
Browser ──HTTPS──> nginx-proxy (TLS)
                     └── proxy-network ──> opencms container (port 3001: built client + API)
                                             └── opencms-network
                                                   ├── opencms-mongo     — users, teams, projects, content
                                                   └── opencms-garage    — generated Word and PDF files
```

The `opencms` container serves both the client and the API on port 3001; the shared
`nginx-proxy` container reaches it over `proxy-network`. MongoDB and Garage are only on
the private `opencms-network`, and nothing publishes ports to the host.

---

## Delivery API

Websites and apps read **published** content with a delivery token (Project → Delivery →
Delivery tokens). A token reads one environment of one project; drafts are never visible.

```bash
curl -H "Authorization: Bearer gdt_…" https://cms.example.com/v1/delivery/content-types
```

| Endpoint | |
|---|---|
| `GET /v1/delivery/content-types` | Every content type with its schema (for code generation) |
| `GET /v1/delivery/types` | TypeScript types for the entries (see below) |
| `POST /v1/delivery/graphql` | The same content through GraphQL (see below) |
| `GET /v1/delivery/content-types/:uid` | One content type |
| `GET /v1/delivery/content-types/:uid/entries` | Published entries: `where`, `order`, `limit` (≤ 100), `skip`, `count=true`, `include` |
| `GET /v1/delivery/content-types/:uid/entries/:id` | One published entry (`include` works here too) |
| `GET /v1/delivery/content-types/:uid/templates` | Document templates, for rendering, with the `formats` each can make (`pdf`, `docx`, `md`; Word templates: `docx` only, Markdown templates: `md` only) |
| `POST /v1/delivery/content-types/:uid/entries/:id/render` | Render as PDF / Word / Markdown (a zip): `{ "format": "pdf", "template": "<id>" }` (`pdf`, `docx` or `md`) → 202 with a `statusUrl` |
| `GET /v1/delivery/renders/:id`, `…/file` | Render status, then the file |

**Queries.** `where` is JSON: `{"price":{"$gte":10},"tags":"home","$or":[{"title":{"$contains":"lamp"}}]}`.
Keys are field uids (dotted into groups, e.g. `owner.name`; a list matches when any item
does), plus `title` and `published_at`. Operators: `$eq $ne $lt $lte $gt $gte $in $nin
$exists $contains $startsWith $and $or`. Values must match the field's type. `order` takes up to
three keys, `-` for descending: `order=-published_at,title` (the default is newest first).

**References.** A reference field holds the linked entry's id. `include=author,related,sections.owner`
replaces those ids with the linked entries as published in the same environment (`null`, or
left out of a list, when the linked entry isn't published there). Follow references further with
dots, e.g. `include=author.company`, up to 3 references deep. Filter on a reference by id:
`where={"author":"<entry id>"}`.

**Modular blocks.** A blocks field is a list of items, each `{ "_block": "<block type uid>", …its fields }`.
Query inside blocks like inside groups (`where={"sections.heading":"Welcome"}`), as long as the field
has the same type in every block type that has it; `include` works through blocks too
(`include=sections.author`).

**Languages.** `?locale=fr-fr` (on the entry endpoints and in `render`) returns each translatable field
in that language, falling back field by field (to the locale's fallback, then the project's default
locale) for anything not translated; other fields are the same in every language. Each entry says which
`locale` it's in, and `include`d entries follow the same locale. `GET /v1/delivery/locales` lists the
project's locales. `where` and `order` work on the default locale's values.

**Assets.** File fields come as objects: `{ id, filename, title, alt, contentType, kind, size, width, height, url }`.
`url` is a signed link anyone can load (for `<img src>`); it changes when the file is replaced and stops
working when it's deleted. Images resize through the URL: `?w=400&h=300&fit=cover&format=webp&q=80`
(`fit`: `cover`, `contain`, `inside`; `format`: `webp`, `jpeg`, `png`). `GET /v1/delivery/assets/:id`
returns one asset.

**Rich text** fields come as ProseMirror JSON (`{ "type": "doc", "content": [...] }`): paragraphs,
headings (levels 2–4), bulleted and numbered lists, quotes and line breaks; text marks `bold`,
`italic`, `underline`, `strike`, `code` and `link` (`attrs.href`, always `http(s):` or `mailto:`).
Images in rich text are `{ "type": "image", "attrs": { "assetId", "alt", "url", "width", "height" } }`, with
the same signed `url` as asset fields. Render it with any ProseMirror/TipTap renderer, or walk it yourself.
Rich text can't be used in `where`.

**Table** fields come as `{ "header": ["Item", "Price"], "rows": [["Tea", "2.50"], …] }` (every cell is
text, every row as long as the header), or `null` when empty. Tables can't be used in `where`.

**Diagram** fields come as `{ "xml": "<mxfile>…</mxfile>", "image": { "url": "/v1/diagrams/…", "width": 412, "height": 702 } }`:
the draw.io XML (render it yourself with draw.io's viewer if you like) and a signed URL of the picture
the CMS drew (a PNG at 2× `width` × `height`; the URL changes when the diagram does). `null` when empty;
diagrams can't be used in `where`.

**GraphQL.** `POST /v1/delivery/graphql` with `{ "query": "…", "variables": { … } }` and the same token
reads the same published content. Each content type has two root fields, e.g. `product(id:, locale:)` and
`productList(where:, order:, limit:, skip:, locale:)`; system fields (`id`, `title`, `publishedAt`, `locale`…)
sit on the entry and the content type's own fields under `fields`:

```graphql
{
  productList(where: { price: { gte: 10 }, OR: [{ title: { contains: "lamp" } }] },
              order: [{ field: price, direction: DESC }], limit: 10, locale: "fr-fr") {
    total
    items { id title fields { title price maker { fields { title } } photo { url(w: 400, format: webp) } } }
  }
}
```

`where` is typed per content type (operators `eq ne in nin lt lte gt gte contains startsWith exists`, groups
nested like `specs: { weight: { lt: 2 } }`, `AND` / `OR` lists) and has the same rules and limits as the REST
`where`. References resolve to the linked entries (published in the same environment, else `null`), so
there's no `include`: a reference to one content type is that entry type, to several the `Entry` interface
(`... on MakerEntry { … }`). Modular blocks are unions (`... on ProductFieldsSectionsQuote`, plus `_block`),
rich text is `JSON`, tables are `Table { header rows }`, diagrams are `Diagram { xml image { url width height } }`, assets are `Asset` objects whose `url` takes the image transforms as arguments. The
schema follows the content model as it changes, and supports introspection, so GraphQL tools (GraphiQL,
Postman, Insomnia, codegen) can explore it with a token. Only queries; at most 15 levels deep, 1,000 fields
and 20 root fields per request, `limit` ≤ 100. A query that can't run gets `400` with `errors`; otherwise `200`
with `data` (and `errors` for the parts that failed).

**TypeScript types.** `GET /v1/delivery/types` returns a TypeScript file describing the responses:
an `<Name>Entry` and `<Name>Fields` type per content type, one per global field, `EntriesResponse<'uid'>`
and `EntryResponse<'uid'>`, and `Asset`, `RichText` and `Reference<T>` (an id, or the entry when it's
`include`d). Fetch it in your build, or download it from Project → Delivery → TypeScript types:

```bash
curl -H "Authorization: Bearer $OPENCMS_TOKEN" https://cms.example.com/v1/delivery/types -o src/opencms.ts
```

```ts
import type { EntriesResponse } from './opencms';
const res = await fetch(`${CMS}/v1/delivery/content-types/article/entries?include=author`, { headers });
const { entries } = (await res.json()) as EntriesResponse<'article'>;
```

Fetch the types again when the content model changes. Required fields are typed as always present;
an entry published before a field was added or made required lacks it until it's published again.

**Limits.** 600 requests per minute per token (`DELIVERY_RATE_LIMIT`), with `X-RateLimit-*` and
`Retry-After` headers. Responses carry an `ETag`; send `If-None-Match` to get `304 Not Modified`.
CORS is open to every origin.

**Webhooks** (Project → Delivery → Webhooks) POST JSON like
`{ "id", "event": "entry.published", "createdAt", "projectId", "data": { "environment", "entry" } }`.
Check it came from OpenCMS: the `X-OpenCMS-Signature` header is `t=<unix time>,v1=<hex>`,
where `v1` is HMAC-SHA256 of `<t>.<raw body>` with the webhook's secret. Failed deliveries
(non-2xx, timeouts) are retried up to 5 times with backoff. Webhook URLs must be public
addresses; `WEBHOOK_ALLOW_PRIVATE_URLS=true` lifts that for local development.

---

## Development Workflow

1. Pick up a user story from the current sprint in Tuleap
2. Create a feature branch: `git checkout -b feature/your-story-name`
3. Build and test locally
4. Open a pull request on GitHub when ready for review

---

## Writing help articles

The help at `/help` is built from the Markdown files in `docs/help/`. Folders are categories, and
they can nest to any depth:

```
docs/help/
├── index.md                                  # the help home page
├── 02-entries/
│   ├── index.md                              # the category's introduction and name (optional)
│   └── 01-creating-and-editing.md            # → /help/entries/creating-and-editing
└── 05-content-model/
    └── 05-sharing/
        └── 03-between-installations/
            └── 01-exporting-and-importing.md # → /help/content-model/sharing/between-installations/exporting-and-importing
```

- A number prefix (`02-`) sets the order and is left out of URLs and names.
- An article's title is its first `# ` heading. A category is named by its `index.md`'s heading,
  or else by its folder name.
- Link to other articles and folders with relative paths (`[Publishing](../02-entries/05-publishing.md)`),
  and put images beside the articles (`![The builder](images/builder.png)`): both are checked by the
  client tests, so a broken link fails CI.
- Raw HTML isn't rendered, only Markdown (tables, code and the usual formatting work).

Articles are bundled into the client when it's built, so a change shows up after the next build
(or straight away with `npm run dev`).
