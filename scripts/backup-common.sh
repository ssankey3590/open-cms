# shellcheck shell=bash
# Shared by scripts/backup.sh, restore.sh and restore-drill.sh (sourced, not run).
# Run from the stack directory: the repo root locally, /srv/stacks/apps/opencms on the
# servers. Docker CLI only.

cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1

# Locally the stack runs with the dev overlay; a server's stack directory has no server/.
if [ -f server/package.json ]; then
  COMPOSE_FILES=(-f compose.yaml -f compose.dev.yaml)
else
  COMPOSE_FILES=(-f compose.yaml)
fi
# Where backups go: one folder per backup, named by its UTC time (git- and docker-ignored).
BACKUP_ROOT="${OPENCMS_BACKUP_DIR:-./backups}"
BACKUP_NAME_GLOB='[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]-[0-9][0-9]-[0-9][0-9]Z'

compose() { docker compose "${COMPOSE_FILES[@]}" "$@"; }
die() { echo "ERROR: $*" >&2; exit 1; }

command -v docker > /dev/null 2>&1 || die "docker not found on PATH (on Windows, run this from WSL)."

# MongoDB's tools, run in the mongo container as root. The password is read from the
# container's secret, so it never appears on the host's command line.
# shellcheck disable=SC2016,SC2034  # expanded inside the container; used by the scripts
MONGO_ROOT_AUTH='--username root --password "$(cat /run/secrets/opencms_mongo_root_password)" --authenticationDatabase admin'

APP_DB=opencms   # the app's database (created by mongo-setup; MONGODB_DB defaults to it)

# Runs a command in the mongo container, showing its log only if it fails (MongoDB's tools
# log a line per collection). stdin and stdout pass through: dumps and archives.
in_mongo() {
  local log status=0
  log=$(mktemp)
  compose exec -T mongo sh -c "$1" 2> "$log" || status=$?
  if [ "$status" -ne 0 ]; then tail -n 20 "$log" >&2; fi
  rm -f "$log"
  return "$status"
}

dump_database() {   # > archive
  in_mongo "mongodump $MONGO_ROOT_AUTH --archive --gzip --oplog"
}

# Replaces the app's database with the archive's. Not `mongorestore --drop`: that drops and
# re-creates the database users too, which signs mongorestore itself out before it replays
# the oplog (applyOps "requires authentication"), and --oplogReplay can't be combined with
# --nsExclude. So the app's database is dropped first, and the archive's users (the same
# root and app users, made from the same secrets) are merged in.
restore_database() {   # < archive
  # shellcheck disable=SC2016  # expanded inside the container
  in_mongo "mongosh $MONGO_ROOT_AUTH --quiet $APP_DB --eval 'db.dropDatabase()' > /dev/null" < /dev/null
  in_mongo "mongorestore $MONGO_ROOT_AUTH --archive --gzip --oplogReplay"
}

# Runs the app image's backup.js (`backup`, `verify` or `restore`) against a backup folder
# (mode rw or ro). As root in the container: the app's secrets are readable only by its
# own user (uid 1000) and the folder only by whoever runs this, so root is the one user
# that can read both. A folder it writes to is then given to the caller. --no-deps: the
# app may be stopped.
backup_js() {
  local command=$1 folder=$2 mode=${3:-rw}
  # shellcheck disable=SC2016  # expanded inside the container
  compose run --rm --no-deps -T --user 0:0 -v "${folder}:/backup:${mode}" opencms \
    sh -ec 'node dist/backup.js "$1" /backup; if [ "$2" = rw ]; then chown -R "$3" /backup; fi' \
    backup.js "$command" "$mode" "$(id -u):$(id -g)"
}

# The newest complete backup (one with a manifest), or nothing.
latest_backup() {
  local dir found=""
  for dir in "$BACKUP_ROOT"/$BACKUP_NAME_GLOB; do
    [ -f "$dir/manifest.json" ] && found=$dir
  done
  [ -n "$found" ] && echo "$found"
}

# A backup given as a folder, a name under the backups folder, or "latest" → absolute path.
resolve_backup() {
  local given=${1:-latest} dir
  if [ "$given" = latest ]; then
    dir=$(latest_backup) || die "No backups in $BACKUP_ROOT yet."
  elif [ -d "$given" ]; then
    dir=$given
  elif [ -d "$BACKUP_ROOT/$given" ]; then
    dir="$BACKUP_ROOT/$given"
  else
    die "No backup called $given (give a folder, a name in $BACKUP_ROOT, or latest)."
  fi
  [ -f "$dir/manifest.json" ] || die "$dir has no manifest.json: it isn't a complete backup."
  (cd "$dir" && pwd)
}
