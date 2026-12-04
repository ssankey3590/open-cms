#!/bin/sh
# Behavior specifications (bdd/): Gherkin features run by Cucumber.js against the API and
# shared code, with an in-memory MongoDB (like the server tests, it needs libcurl for
# mongod) and Python 3 for the Claude tools' features. Run from the repo root after
# `npm ci`.
#
# In CI, also writes a JUnit report (bdd/junit.xml) and the features as an HTML report
# (bdd/reports/cucumber-report.html); see bdd/cucumber.mjs.
set -eu

npm run test:bdd --workspace=bdd -- "$@"
