#!/bin/sh
# Builds the app image and (optionally) pushes it to the GitLab registry.
#
#   CI:     run by the `package` job — builds on every pipeline, pushes on the
#           default branch and on version tags (PUSH=true).
#   Local:  sh .build/package.sh          # build only, tagged localhost/genova:<version>
#
# Versioning (see README "Versioning"):
#   tag vX.Y.Z pipeline   -> APP_VERSION=X.Y.Z;  image tags X.Y.Z, X.Y, <sha>
#   default branch        -> APP_VERSION=<git describe>, e.g. 1.2.3-4-gabc1234;
#                            image tags <sha>, <default-branch>, latest
#   merge request / local -> built, never pushed
#
# Writes build.env (APP_VERSION, IMAGE_TAG) for later jobs to consume.
set -eu

if ! command -v docker > /dev/null 2>&1; then
  echo "ERROR: docker not found on PATH (on Windows, run this from WSL)." >&2; exit 1
fi

# ── Version ──────────────────────────────────────────────────────────────────
GIT_SHA="${CI_COMMIT_SHORT_SHA:-$(git rev-parse --short HEAD)}"

if [ -n "${CI_COMMIT_TAG:-}" ]; then
  APP_VERSION="${CI_COMMIT_TAG#v}"
else
  # Nearest version tag + commits since + sha; just the sha if no tags exist yet.
  APP_VERSION="$(git describe --tags --match 'v[0-9]*' --always 2>/dev/null || echo "$GIT_SHA")"
  APP_VERSION="${APP_VERSION#v}"
fi

IMAGE="${CI_REGISTRY_IMAGE:-localhost/genova}"
IMAGE_TAG="${IMAGE}:${GIT_SHA}"

echo "Building ${IMAGE_TAG} (version ${APP_VERSION})"

# ── Build ────────────────────────────────────────────────────────────────────
# --provenance=false: BuildKit otherwise pushes an attestation manifest list,
# which clutters the GitLab registry UI.
docker build --provenance=false --pull \
  --build-arg "APP_VERSION=${APP_VERSION}" \
  --build-arg "GIT_SHA=${GIT_SHA}" \
  --label "org.opencontainers.image.source=${CI_PROJECT_URL:-local}" \
  -t "$IMAGE_TAG" \
  .

echo "APP_VERSION=${APP_VERSION}" > build.env
echo "IMAGE_TAG=${IMAGE_TAG}" >> build.env

# ── Push ─────────────────────────────────────────────────────────────────────
if [ "${PUSH:-false}" != "true" ]; then
  echo "PUSH is not 'true' — built ${IMAGE_TAG}, not pushing."
  exit 0
fi

push_as() {
  docker tag "$IMAGE_TAG" "${IMAGE}:$1"
  docker push "${IMAGE}:$1"
  echo "Pushed ${IMAGE}:$1"
}

docker push "$IMAGE_TAG"
echo "Pushed ${IMAGE_TAG}"

if [ -n "${CI_COMMIT_TAG:-}" ]; then
  push_as "$APP_VERSION"                                   # 1.2.3
  push_as "$(echo "$APP_VERSION" | cut -d. -f1,2)"         # 1.2
elif [ "${CI_COMMIT_BRANCH:-}" = "${CI_DEFAULT_BRANCH:-}" ]; then
  push_as "$CI_DEFAULT_BRANCH"                             # master / main
  push_as latest
fi
