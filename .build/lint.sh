#!/bin/sh
# ESLint for shared, client, server, the browser tests and the BDD steps. Run from the repo
# root after `npm ci`.
set -eu

npm run lint --workspace=@opencms/shared
npm run lint --workspace=client
npm run lint --workspace=server
npm run lint --workspace=e2e
npm run lint --workspace=bdd
