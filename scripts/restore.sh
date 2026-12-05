#!/usr/bin/env bash
# Restores a backup made by scripts/backup.sh: replaces the whole database and every file in
# the file store with the backup's. Checks the backup against its manifest first and refuses
# one that doesn't match (a changed, missing or extra file), before touching anything.
#
#   bash scripts/restore.sh latest            # says what it would replace, changes nothing
#   bash scripts/restore.sh latest --yes      # stops the app, restores, starts the app
#   bash scripts/restore.sh 2026-12-05T03-00-00Z --yes
#   bash scripts/restore.sh /mnt/offsite/2026-12-05T03-00-00Z --yes
#
# Everything written since the backup is lost. To try a backup without touching the real
# stack, run scripts/restore-drill.sh instead. In host-based dev, stop `npm run dev` first.

set -euo pipefail
# shellcheck source=scripts/backup-common.sh
source "$(dirname "$0")/backup-common.sh"

YES=false
GIVEN=""
for arg in "$@"; do
  case "$arg" in
    --yes) YES=true ;;
    -*) echo "Usage: bash scripts/restore.sh <backup folder | name | latest> [--yes]" >&2; exit 2 ;;
    *) [ -z "$GIVEN" ] || die "Give one backup."; GIVEN=$arg ;;
  esac
done
[ -n "$GIVEN" ] || { echo "Usage: bash scripts/restore.sh <backup folder | name | latest> [--yes]" >&2; exit 2; }
BACKUP=$(resolve_backup "$GIVEN")

echo "==> Checking $BACKUP against its manifest..."
backup_js verify "$BACKUP" ro || die "Refusing to restore $BACKUP: it doesn't match its manifest."

cat << EOF

This replaces, with the backup's:
  - the whole opencms database (dropped first),
  - every file in the file store (files made since the backup are deleted).
Everything written since the backup was made is lost. The app is stopped meanwhile.
EOF
if ! $YES; then
  echo
  echo "Nothing changed. Run again with --yes to restore."
  exit 1
fi

trap 'echo "ERROR: the restore stopped part way; the app stays stopped. Fix the problem and run it again." >&2' ERR

echo "==> Stopping the app..."
compose stop opencms
compose up -d --wait mongo
compose up -d garage

echo "==> Restoring the database..."
restore_database < "$BACKUP/mongo.archive.gz"

echo "==> Restoring the files..."
backup_js restore "$BACKUP" ro

echo "==> Starting the app (it applies pending migrations first)..."
compose up -d --wait opencms
trap - ERR
echo "==> Restored $BACKUP."
