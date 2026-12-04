# Behavior specifications (BDD)

Every user-facing feature of OpenCMS is described here in Gherkin (`features/**/*.feature`)
and checked by [Cucumber.js](https://github.com/cucumber/cucumber-js). The features are the
product's living documentation: written in the words people use in the app, organized like
the help center (`docs/help/`), and run on every pull request.

```bash
npm run test:bdd                                                 # every feature (from the repo root)
npm run test:bdd --workspace=bdd -- features/05-entries/history.feature
npm run test:bdd --workspace=bdd -- features/05-entries/history.feature:12   # one scenario, by line
npm run test:bdd --workspace=bdd -- --tags @wip
npm run test:bdd --workspace=bdd -- --dry-run                    # undefined or ambiguous steps, without running
BDD_PARALLEL=0 npm run test:bdd --workspace=bdd                  # one process (default: 4 workers)
```

## What runs

- **Through the API.** Most scenarios drive the real Express app (`server/src/app.ts`) over HTTP
  with supertest, against an in-memory MongoDB replica set (one per worker, emptied after each
  scenario) and an in-memory file store. Givens that only set the scene (people, teams,
  projects) are written straight to the database (`support/fixtures.ts`); everything else goes
  through the API, as the app and the Claude tools do.
- **Through shared code.** Behavior that lives entirely in the browser (copying fields in the
  builder, autosave, the document view, the help center) is specified against the same code
  the client runs: `packages/shared` and the framework-free modules in `client/src/utils` and
  `client/src/help`.
- **Through the Claude tools.** `features/11-claude/` starts the app on a local port and runs
  `skills/opencms-cms/scripts/opencms.py` and the MCP server against it (needs `python3`).
- **Not here:** Chromium. PDF rendering and draw.io are replaced by stand-ins
  (`support/env.ts`): a "PDF" holds the HTML Chromium would print, a diagram renders as a fixed
  PNG, and XML containing `broken` can't be drawn. The browser tests (`e2e/`) run the real ones,
  and the screens themselves.

## Layout

```
features/<NN-area>/<feature>.feature   one file per feature, in help-center order
steps/common.steps.ts                  people, teams, projects, content types, entries,
                                       workflow, publishing, delivery tokens, plain API calls
steps/<area>.steps.ts                  the steps of one area
support/world.ts                       scenario state and API helpers (OpenCMSWorld)
support/fixtures.ts                    database Givens
support/expect.ts                      assertions (subset matching for JSON)
support/hooks.ts                       database and file store lifecycle
support/env.ts                         environment and renderer stand-ins (loaded first)
```

## Writing features

- **One feature per thing a user can do or rely on**, named for it (`review-and-approval.feature`),
  with a short description of why it matters. A new user-facing feature gets its feature file
  in the same change; a changed behavior changes its scenarios.
- **Say what happens, not how.** Prefer `When "Cora Contributor" submits "Kickoff" for review`
  to request details. Plain HTTP steps (`"Alice" sends POST "/api/…" with:`) are for what is an
  API in its own right (the Delivery API, GraphQL, webhooks) and for edges with no better words.
- **People have names** (`"Olive Owner"`, `"Cora Contributor"`); their role comes from the
  Given that adds them. Emails follow the name: `ada.lovelace@example.com`.
- **The current project and team** are the last ones a Given created; `{project}`, `{team}`,
  `{entry:Title}`, `{user:Name}` and `{var:name}` work in paths and JSON doc strings.
- **Check only what matters**: `the response contains:` compares just the keys and items it lists.
- Use `Background` for shared Givens, `Scenario Outline` for the same rule over several values,
  and data tables for lists.
- US English, in features and code.

## Writing steps

- Look in `common.steps.ts` and the area's steps file before adding one (`--dry-run` lists
  undefined and ambiguous steps). Two definitions matching the same text fail the run.
- A step used by more than one area belongs in `common.steps.ts`; the rest go in the area's file.
- Givens that need the setup to work use `world.must(...)` (a failed call stops the scenario
  with the response); Whens use `world.send(...)` and keep the response for the Thens.
- Background work (exports, webhook deliveries, purges) runs with `When the job worker runs`.
