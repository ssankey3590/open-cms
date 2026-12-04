#!/bin/sh
# Browser tests (e2e/): the real client and API against an in-memory MongoDB,
# driven by Puppeteer's headless Chrome. Run from the repo root after `npm ci`
# and, once, `npx puppeteer browsers install chrome-headless-shell` (in CI with
# --install-deps, which also installs Chrome's system libraries; see the `e2e`
# job in .gitlab/ci/test.gitlab-ci.yml). Like the unit tests, the server side
# needs libcurl for mongod.
#
# In CI, also writes a JUnit report (e2e/junit.xml). Failing tests leave a
# screenshot in e2e/artifacts/.
set -eu

if [ -n "${CI:-}" ]; then
  set -- --reporter=default --reporter=junit --outputFile.junit=junit.xml
fi

npm run test:e2e --workspace=e2e -- "$@"
