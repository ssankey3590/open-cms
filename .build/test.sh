#!/bin/sh
# Unit/API tests for shared, client and server (Vitest). Run from the repo root
# after `npm ci`. The server tests start an in-memory MongoDB replica set
# (mongodb-memory-server), which downloads a mongod binary on first run and
# needs libcurl at runtime (see the `test` job in .github/workflows/ci.yml).
#
# In CI, also writes JUnit reports (*/junit.xml), kept as the run's artifacts.
set -eu

if [ -n "${CI:-}" ]; then
  set -- --reporter=default --reporter=junit --outputFile.junit=junit.xml
fi

npm test --workspace=@opencms/shared -- "$@"
npm test --workspace=client -- "$@"
npm test --workspace=server -- "$@"
