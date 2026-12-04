#!/bin/sh
# Moves the pinned draw.io image (DRAWIO_IMAGE, in the Dockerfile and .gitlab-ci.yml) to
# jgraph's newest release, pinned by digest. Run from the repo root.
#
#   sh .build/drawio-update.sh                   # edits both files when there's a newer release
#   sh .build/drawio-update.sh 32.7.1            # moves to that version, newer or not
#   sh .build/drawio-update.sh --merge-request   # CI (drawio-update job): commits the change on
#                                                # chore/drawio-<version> and opens a merge request
#
# Needs curl, jq and docker (with buildx, for the digest). The merge request mode also
# needs git and DRAWIO_UPDATE_TOKEN, a project access token with write_repository (see
# README "Keeping draw.io up to date"). Afterwards, `bash scripts/drawio.sh` refreshes the
# local copy.
set -eu

MERGE_REQUEST=false
VERSION=""
for arg in "$@"; do
  case "$arg" in
    --merge-request) MERGE_REQUEST=true ;;
    [0-9]*.[0-9]*.[0-9]*) VERSION=$arg ;;
    *) echo "Usage: sh .build/drawio-update.sh [VERSION] [--merge-request]" >&2; exit 2 ;;
  esac
done

REPO=docker.io/jgraph/drawio
PINNED=$(sed -n 's/^ARG DRAWIO_IMAGE=//p' Dockerfile)
CURRENT=$(echo "$PINNED" | sed -n "s|^${REPO}:\([0-9.]*\)@sha256:[0-9a-f]*$|\1|p")
[ -n "$CURRENT" ] || { echo "ERROR: can't read the version from the Dockerfile's DRAWIO_IMAGE ($PINNED)." >&2; exit 1; }

# The highest X.Y.Z of the versions on stdin.
newest() { awk -F. '{ printf "%09d%09d%09d %s\n", $1, $2, $3, $0 }' | sort | tail -n 1 | cut -d' ' -f2; }

if [ -z "$VERSION" ]; then
  # jgraph tags every release X.Y.Z (and moves `latest`); the newest are the last updated.
  VERSION=$(curl -fsS "https://hub.docker.com/v2/repositories/jgraph/drawio/tags?page_size=100&ordering=last_updated" \
    | jq -r '.results[].name' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | newest)
  [ -n "$VERSION" ] || { echo "ERROR: Docker Hub listed no X.Y.Z tags for jgraph/drawio." >&2; exit 1; }
  if [ "$VERSION" = "$CURRENT" ] || [ "$(printf '%s\n%s\n' "$CURRENT" "$VERSION" | newest)" = "$CURRENT" ]; then
    echo "draw.io is up to date: $CURRENT is the newest release (newest tag: $VERSION)."
    exit 0
  fi
elif [ "$VERSION" = "$CURRENT" ]; then
  echo "draw.io is already pinned to $VERSION."
  exit 0
fi

# The digest of the tag's image index (all platforms), straight from the registry.
DIGEST=$(docker buildx imagetools inspect "${REPO}:${VERSION}" --format '{{.Manifest.Digest}}')
echo "$DIGEST" | grep -Eq '^sha256:[0-9a-f]{64}$' || { echo "ERROR: unexpected digest for ${REPO}:${VERSION}: $DIGEST" >&2; exit 1; }
IMAGE="${REPO}:${VERSION}@${DIGEST}"

if $MERGE_REQUEST; then
  : "${DRAWIO_UPDATE_TOKEN:?is needed to push the branch (see README)}"
  BRANCH="chore/drawio-${VERSION}"
  REMOTE=$(echo "$CI_REPOSITORY_URL" | sed "s|://[^@]*@|://drawio-update:${DRAWIO_UPDATE_TOKEN}@|")
  # Already proposed (a merge request is open, or was closed without merging): don't again.
  if git ls-remote --exit-code --heads "$REMOTE" "$BRANCH" > /dev/null 2>&1; then
    echo "$BRANCH already exists: draw.io $VERSION has been proposed."
    exit 0
  fi
fi

sed -i "s|^ARG DRAWIO_IMAGE=.*|ARG DRAWIO_IMAGE=${IMAGE}|" Dockerfile
sed -i "s|^  DRAWIO_IMAGE: .*|  DRAWIO_IMAGE: \"${IMAGE}\"|" .gitlab-ci.yml
grep -qxF "ARG DRAWIO_IMAGE=${IMAGE}" Dockerfile && grep -qxF "  DRAWIO_IMAGE: \"${IMAGE}\"" .gitlab-ci.yml \
  || { echo "ERROR: couldn't update DRAWIO_IMAGE in the Dockerfile and .gitlab-ci.yml." >&2; exit 1; }
echo "draw.io: $CURRENT → $VERSION ($IMAGE)"

$MERGE_REQUEST || exit 0

NOTES="https://github.com/jgraph/drawio/releases/tag/v${VERSION}"
git checkout -q -B "$BRANCH"
git -c user.name="draw.io update" -c user.email="noreply@${CI_SERVER_HOST}" \
  commit -q -m "Update draw.io to ${VERSION}" -m "${IMAGE}" -m "Release notes: ${NOTES}" -- Dockerfile .gitlab-ci.yml
git push -q \
  -o merge_request.create \
  -o merge_request.target="$CI_DEFAULT_BRANCH" \
  -o merge_request.remove_source_branch \
  -o merge_request.title="Update draw.io to ${VERSION}" \
  -o merge_request.description="Moves the pinned jgraph/drawio image from ${CURRENT} to ${VERSION} (${NOTES}). The e2e job draws and renders diagrams with it: merge when the pipeline passes, then run \`bash scripts/drawio.sh\` to update your local copy." \
  "$REMOTE" "HEAD:refs/heads/${BRANCH}"
echo "Opened a merge request from $BRANCH."
