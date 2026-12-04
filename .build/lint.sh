#!/bin/sh
# ESLint for shared, client, server, the browser tests and the BDD steps, and a check that the draw.io
# image is pinned alike everywhere. Run from the repo root after `npm ci`.
set -eu

npm run lint --workspace=@opencms/shared
npm run lint --workspace=client
npm run lint --workspace=server
npm run lint --workspace=e2e
npm run lint --workspace=bdd

# draw.io is pinned twice: the Dockerfile (the app image, and scripts/drawio.sh for dev)
# and .gitlab-ci.yml (the e2e job's copy). They must be the same image.
drawio_dockerfile=$(sed -n 's/^ARG DRAWIO_IMAGE=//p' Dockerfile)
drawio_ci=$(sed -n 's/^  DRAWIO_IMAGE: "\(.*\)"$/\1/p' .gitlab-ci.yml)
if [ -z "$drawio_dockerfile" ] || [ "$drawio_dockerfile" != "$drawio_ci" ]; then
  echo "DRAWIO_IMAGE differs between the Dockerfile ($drawio_dockerfile) and .gitlab-ci.yml ($drawio_ci)." >&2
  echo "Set both with: sh .build/drawio-update.sh <version>" >&2
  exit 1
fi
