#!/bin/sh
# Moves the pinned draw.io image (the Dockerfile's ARG DRAWIO_IMAGE, the only pin) to
# jgraph's newest release, pinned by digest. Run from the repo root.
#
#   sh .build/drawio-update.sh                   # edits the Dockerfile when there's a newer release
#   sh .build/drawio-update.sh 32.7.1            # moves to that version, newer or not
#   sh .build/drawio-update.sh --pull-request    # CI (drawio-update workflow): commits the change on
#                                                # chore/drawio-<version> and opens a pull request
#
# Needs curl, jq and docker (with buildx, for the digest). The pull request mode also
# needs git, gh and GH_TOKEN, a token with Contents and Pull requests write access (see
# README "Keeping draw.io up to date"); `origin` must accept pushes with it. Afterwards,
# `bash scripts/drawio.sh` refreshes the local copy.
set -eu

PULL_REQUEST=false
VERSION=""
for arg in "$@"; do
  case "$arg" in
    --pull-request) PULL_REQUEST=true ;;
    [0-9]*.[0-9]*.[0-9]*) VERSION=$arg ;;
    *) echo "Usage: sh .build/drawio-update.sh [VERSION] [--pull-request]" >&2; exit 2 ;;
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

if $PULL_REQUEST; then
  : "${GH_TOKEN:?is needed to push the branch and open the pull request (see README)}"
  BRANCH="chore/drawio-${VERSION}"
  # Already proposed (a pull request is open, or was closed without merging): don't again.
  if git ls-remote --exit-code --heads origin "$BRANCH" > /dev/null 2>&1; then
    echo "$BRANCH already exists: draw.io $VERSION has been proposed."
    exit 0
  fi
fi

sed -i "s|^ARG DRAWIO_IMAGE=.*|ARG DRAWIO_IMAGE=${IMAGE}|" Dockerfile
grep -qxF "ARG DRAWIO_IMAGE=${IMAGE}" Dockerfile \
  || { echo "ERROR: couldn't update DRAWIO_IMAGE in the Dockerfile." >&2; exit 1; }
echo "draw.io: $CURRENT → $VERSION ($IMAGE)"

$PULL_REQUEST || exit 0

NOTES="https://github.com/jgraph/drawio/releases/tag/v${VERSION}"
git checkout -q -B "$BRANCH"
git -c user.name="draw.io update" -c user.email="drawio-update@users.noreply.github.com" \
  commit -q -m "Update draw.io to ${VERSION}" -m "${IMAGE}" -m "Release notes: ${NOTES}" -- Dockerfile
git push -q origin "HEAD:refs/heads/${BRANCH}"
gh pr create --head "$BRANCH" \
  --title "Update draw.io to ${VERSION}" \
  --body "Moves the pinned jgraph/drawio image from ${CURRENT} to ${VERSION} (${NOTES}). The e2e job draws and renders diagrams with it: merge when CI passes, then run \`bash scripts/drawio.sh\` to update your local copy."
echo "Opened a pull request from $BRANCH."
