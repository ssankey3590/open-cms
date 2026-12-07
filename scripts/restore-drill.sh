#!/usr/bin/env bash
# The restore drill: proves a backup can actually be restored, without touching the real
# stack. Restores the backup (the latest by default) into a throwaway Compose project with
# its own volumes, starts the app on it (which applies pending migrations), checks the app
# answers its health check and every file came back intact, reports what it restored, then
# removes the throwaway project and its volumes.
#
#   bash scripts/restore-drill.sh                          # the latest backup
#   bash scripts/restore-drill.sh 2026-12-05T03-00-00Z     # or a name, or a folder
#
# Exits 0 only if the drill passed. Needs the app image and the secrets/ folder (the
# drill's MongoDB starts with the same passwords). Run it after setting up backups and
# then regularly, e.g. monthly from cron (README, "Backups and restore").

set -euo pipefail
# shellcheck source=scripts/backup-common.sh
source "$(dirname "$0")/backup-common.sh"

[ $# -le 1 ] || { echo "Usage: bash scripts/restore-drill.sh [<backup folder | name | latest>]" >&2; exit 2; }
BACKUP=$(resolve_backup "${1:-latest}")
export OPENCMS_DRILL_BACKUP=$BACKUP

# Never the dev overlay: its published ports would clash with the running stack.
PROJECT="opencms-drill-$(date -u +%Y%m%d%H%M%S)"
COMPOSE_FILES=(-p "$PROJECT" -f compose.yaml -f scripts/restore-drill.compose.yaml)

cleanup() {
  echo "==> Removing the drill's containers and volumes ($PROJECT)..."
  compose down --volumes --remove-orphans --timeout 5 > /dev/null 2>&1 || true
}
trap cleanup EXIT
fail() { echo "RESTORE DRILL FAILED: $*" >&2; exit 1; }

started=$(date +%s)
echo "==> Restore drill of $BACKUP in the throwaway project $PROJECT"

echo "==> Checking the backup against its manifest..."
# As root, like backup_js: the folder may be readable only by whoever made it.
compose run --rm --no-deps -T --user 0:0 opencms node dist/backup.js verify /backup || fail "the backup doesn't match its manifest."

echo "==> Starting an empty MongoDB..."
compose run --rm -T mongo-setup > /dev/null || fail "the drill's MongoDB didn't start."

echo "==> Restoring the database..."
restore_database < "$BACKUP/mongo.archive.gz" || fail "mongorestore failed."

echo "==> Starting the app on the restored database (migrations run first)..."
compose up -d --wait opencms || { compose logs --tail 40 opencms >&2 || true; fail "the app didn't start on the restored database."; }

echo "==> Restoring the files..."
compose exec -T --user 0:0 opencms opencms-entrypoint.sh node dist/backup.js restore /backup || fail "the files couldn't be restored."

echo "==> Health check..."
health=$(compose exec -T opencms node -e "fetch('http://localhost:3001/api/health').then(async r => { console.log(await r.text()); process.exit(r.ok ? 0 : 1); }).catch(e => { console.error(e.message); process.exit(1); })") \
  || fail "the health check failed."
echo "    $health"

echo "==> What the restored database holds:"
# shellcheck disable=SC2016  # expanded inside the container
compose exec -T mongo sh -c "mongosh $MONGO_ROOT_AUTH --quiet opencms --eval '
  for (const c of [\"users\", \"teams\", \"projects\", \"content_types\", \"entries\", \"published_entries\", \"assets\", \"migrations\"])
    print(\"    \" + c.padEnd(18) + db.getCollection(c).countDocuments());
'" || fail "couldn't read the restored database."

echo "RESTORE DRILL PASSED in $(( $(date +%s) - started )) s: $BACKUP restores, migrates and serves."
