#!/usr/bin/env bash
# Copies draw.io's webapp, for diagram fields, out of the pinned jgraph/drawio image into
# ./drawio (git-ignored), the folder DRAWIO_DIR points at in host-based dev. The image is
# the Dockerfile's (ARG DRAWIO_IMAGE), so dev, CI and the app image all use the same
# draw.io. Like the Dockerfile, it leaves out the Java servlet parts (WEB-INF, META-INF):
# only the static files are served.
#
#   bash scripts/drawio.sh           # copies it, or replaces it after the pin changes
#   bash scripts/drawio.sh --check   # exits 1 when ./drawio is missing or from another image
#
# Safe to run again: it does nothing when ./drawio already holds that image's files.

set -euo pipefail

cd "$(dirname "$0")/.."
DEST=drawio
STAMP="${DEST}/.opencms-image"     # the image the files came from (a dotfile: not served)

IMAGE=$(sed -n 's/^ARG DRAWIO_IMAGE=//p' Dockerfile)
[ -n "$IMAGE" ] || { echo "ERROR: the Dockerfile has no ARG DRAWIO_IMAGE." >&2; exit 1; }

up_to_date() { [ -f "${DEST}/export3.html" ] && [ -f "$STAMP" ] && [ "$(cat "$STAMP")" = "$IMAGE" ]; }

case "${1:-}" in
  --check)
    up_to_date && exit 0
    echo "./drawio doesn't hold draw.io from ${IMAGE}: run bash scripts/drawio.sh" >&2
    exit 1 ;;
  "") ;;
  *) echo "Usage: bash scripts/drawio.sh [--check]" >&2; exit 2 ;;
esac

if up_to_date; then
  echo "draw.io is up to date (${IMAGE})"
  exit 0
fi

command -v docker > /dev/null 2>&1 || { echo "ERROR: docker isn't installed (see README Prerequisites)." >&2; exit 1; }

# Copied next to ./drawio first, so a failed copy leaves the old files in place.
TMP=$(mktemp -d "${DEST}.tmp.XXXXXX")
CONTAINER=""
cleanup() {
  if [ -n "$CONTAINER" ]; then docker rm -f "$CONTAINER" > /dev/null 2>&1 || true; fi
  rm -rf "$TMP"
}
trap cleanup EXIT

echo "Copying draw.io out of ${IMAGE} (pulled on first use)"
# Created, never started: docker cp reads the image's files from it.
CONTAINER=$(docker create "$IMAGE")
docker cp "${CONTAINER}:/usr/local/tomcat/webapps/draw/." "$TMP/" > /dev/null
rm -rf "${TMP}/WEB-INF" "${TMP}/META-INF"
[ -f "${TMP}/export3.html" ] || { echo "ERROR: ${IMAGE} has no draw.io webapp at /usr/local/tomcat/webapps/draw." >&2; exit 1; }
echo "$IMAGE" > "${TMP}/.opencms-image"

rm -rf "$DEST"
mv "$TMP" "$DEST"
echo "draw.io copied to $(pwd)/${DEST}"
