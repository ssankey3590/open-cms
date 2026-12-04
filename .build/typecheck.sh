#!/bin/sh
# TypeScript type-check for shared, client, server, the browser tests and the BDD steps (no output files).
# Run from the repo root after `npm ci`. No build step needed first: client and
# server resolve @opencms/shared to its TypeScript source ("source" condition).
set -eu

npm run typecheck --workspace=@opencms/shared
npm run typecheck --workspace=client
npm run typecheck --workspace=server
npm run typecheck --workspace=e2e
npm run typecheck --workspace=bdd
