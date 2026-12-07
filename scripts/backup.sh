#!/usr/bin/env bash
# Backs up OpenCMS: the database and every file in the file store (Garage, or the app's
# local STORAGE_DIR), into a new folder backups/<UTC time>/ holding
#
#   mongo.archive.gz   mongodump --archive --gzip --oplog (a consistent point in time)
#   files/<key>        every object in the file store, copied by the app image (dist/backup.js)
#   manifest.json      counts, sizes and the sha256 of every file, which restore.sh checks
#
# The app keeps running. A file deleted while the backup runs may be missing from it; the
# database comes first, so a file the database needs is only missing if it was deleted
# during the backup.
#
#   bash scripts/backup.sh             # one more backup
#   bash scripts/backup.sh --keep 14   # then delete all but the newest 14
#
# OPENCMS_BACKUP_DIR moves the backups folder. Schedule it with cron and copy the folders
# off the server (README, "Backups and restore"). Needs the stack running (mongo, and
# garage when it's used) and the app image present.

set -euo pipefail
# shellcheck source=scripts/backup-common.sh
source "$(dirname "$0")/backup-common.sh"

KEEP=""
while [ $# -gt 0 ]; do
  case "$1" in
    --keep)
      [ $# -ge 2 ] || die "--keep needs a number"
      KEEP=$2; shift 2
      [[ "$KEEP" =~ ^[1-9][0-9]*$ ]] || die "--keep needs a number of backups (1 or more)"
      ;;
    *) echo "Usage: bash scripts/backup.sh [--keep N]" >&2; exit 2 ;;
  esac
done

grep -qx mongo <<< "$(compose ps --status running --services 2> /dev/null)" \
  || die "The mongo service isn't running (docker compose ${COMPOSE_FILES[*]} up -d)."

mkdir -p "$BACKUP_ROOT"
NAME=$(date -u +%Y-%m-%dT%H-%M-%SZ)
FINAL="$BACKUP_ROOT/$NAME"
[ -e "$FINAL" ] && die "$FINAL already exists."
# Written under another name, and only renamed once complete: a backup that failed part
# way never looks like a backup.
WORK="$BACKUP_ROOT/.$NAME.partial"
mkdir "$WORK"
WORK=$(cd "$WORK" && pwd)
trap 'rm -rf "$WORK"' EXIT

echo "==> Dumping the database..."
dump_database > "$WORK/mongo.archive.gz"

echo "==> Copying the file store and writing the manifest..."
backup_js backup "$WORK"

mv "$WORK" "$FINAL"
trap - EXIT
echo "==> Backup made: $FINAL"

if [ -n "$KEEP" ]; then
  backups=()
  for dir in "$BACKUP_ROOT"/$BACKUP_NAME_GLOB; do
    [ -f "$dir/manifest.json" ] && backups+=("$dir")
  done
  remove=$(( ${#backups[@]} - KEEP ))
  for (( i = 0; i < remove; i++ )); do
    echo "    removing ${backups[$i]} (keeping the newest $KEEP)"
    rm -rf "${backups[$i]}"
  done
fi
