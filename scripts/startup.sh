#!/usr/bin/env bash
# Sets up OpenCMS for local development in one go: the README's "Local Development
# Setup" steps 2–8. Safe to run again: it keeps what's already set up unless you say
# otherwise.
#
#   bash scripts/startup.sh            # asks before replacing existing secrets or server/.env
#   bash scripts/startup.sh --reset    # starts over: new secrets, empty database and files, new .env
#
# Without a terminal to ask on, existing secrets and server/.env are kept and the dev
# servers aren't started.

set -euo pipefail

cd "$(dirname "$0")/.."
SECRETS_DIR="./secrets"
ENV_FILE="./server/.env"
COMPOSE=(docker compose -f compose.yaml -f compose.dev.yaml)

RESET=false
case "${1:-}" in
  --reset) RESET=true ;;
  "") ;;
  *) echo "Usage: bash scripts/startup.sh [--reset]" >&2; exit 2 ;;
esac

INTERACTIVE=false
[ -t 0 ] && INTERACTIVE=true

step() { echo ""; echo "==> $*"; }
fail() { echo "" >&2; echo "ERROR: $*" >&2; exit 1; }

# ask QUESTION DEFAULT(y|n): yes or no. Without a terminal, the default.
ask() {
  local hint="[y/N]" answer
  [ "$2" = y ] && hint="[Y/n]"
  if ! $INTERACTIVE; then
    echo "$1 $hint $([ "$2" = y ] && echo yes || echo no) (no terminal to ask on)"
    [ "$2" = y ]
    return
  fi
  read -r -p "$1 $hint " answer
  answer=${answer:-$2}
  [[ "$answer" =~ ^[yY] ]]
}

volume_exists() { docker volume inspect "$1" > /dev/null 2>&1; }
has_secrets() { [ -d "$SECRETS_DIR" ] && [ -n "$(ls -A "$SECRETS_DIR" 2>/dev/null)" ]; }

# Moves server/.env aside (git-ignored as .env.*.local), so a new one can be written.
backup_env() {
  local backup
  backup="./server/.env.$(date +%Y%m%d-%H%M%S).local"
  mv "$ENV_FILE" "$backup"
  echo "    Saved your previous server/.env as ${backup}"
}

# set_env KEY VALUE: sets KEY in server/.env, replacing its line or adding one.
set_env() {
  local tmp
  tmp=$(mktemp "${ENV_FILE}.XXXXXX")
  awk -v k="$1" -v v="$2" 'index($0, k "=") == 1 { if (!done) print k "=" v; done = 1; next } { print } END { if (!done) print k "=" v }' "$ENV_FILE" > "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

# ── 1. Prerequisites ─────────────────────────────────────────────────────────

step "Checking prerequisites"
command -v docker > /dev/null 2>&1 || fail "docker isn't installed (on Windows, run this from WSL with Docker Engine; see README Prerequisites)."
docker info > /dev/null 2>&1 || fail "Docker isn't running, or you can't use it without sudo (try: sudo service docker start)."
docker compose version > /dev/null 2>&1 || fail "the Docker Compose plugin isn't installed (docker compose)."
command -v npm > /dev/null 2>&1 || fail "Node.js / npm isn't installed (see README Prerequisites)."
echo "    docker, docker compose and npm found"

if ! docker network inspect proxy-network > /dev/null 2>&1; then
  docker network create proxy-network > /dev/null
  echo "    Created the proxy-network Docker network"
fi

# ── 2. Secrets, volumes and server/.env: keep or start over ──────────────────

NEW_ENV=false
if has_secrets; then
  if ! $RESET; then
    echo ""
    echo "Secrets already exist in ${SECRETS_DIR}/ (this machine was set up before)."
    echo "Starting over creates new ones, which also DELETES the local database and stored files"
    echo "(they only work with the secrets they were set up with)."
    ask "Delete them and start over?" n && RESET=true
  fi
elif volume_exists opencms_mongo_data || volume_exists opencms_garage_meta; then
  # Volumes from an earlier setup whose secrets are gone: MongoDB and Garage would keep
  # the old passwords and keys, so nothing could connect to them.
  echo ""
  echo "There are no secrets, but the database and file volumes from an earlier setup are still"
  echo "here. They were made with the old secrets, so they have to be removed (with their data)."
  ask "Remove the opencms_* volumes and their data?" n || fail "can't continue with volumes from old secrets. Remove them with: ${COMPOSE[*]} down -v"
  RESET=true
fi

if $RESET; then
  step "Starting over: removing the containers, volumes and secrets"
  "${COMPOSE[@]}" down -v --remove-orphans 2>&1 | sed 's/^/    /'
  rm -rf "$SECRETS_DIR"
  # Its values belong to the old secrets.
  if [ -e "$ENV_FILE" ]; then backup_env; NEW_ENV=true; fi
elif [ -e "$ENV_FILE" ]; then
  echo ""
  echo "server/.env already exists."
  if ask "Replace it with a new one made from the current secrets?" n; then backup_env; NEW_ENV=true; fi
else
  NEW_ENV=true
fi

step "Secrets"
# Never asks: whether to keep them was decided above.
bash scripts/init-secrets.sh < /dev/null | sed 's/^/    /'

# ── 3. Dependencies ──────────────────────────────────────────────────────────

step "Installing dependencies (npm install)"
npm install --no-audit --no-fund 2>&1 | tail -n 3 | sed 's/^/    /'

# ── 4. MongoDB and Garage ────────────────────────────────────────────────────

GARAGE_WAS_THERE=false
volume_exists opencms_garage_meta && GARAGE_WAS_THERE=true

step "Starting MongoDB and Garage"
if ! "${COMPOSE[@]}" up -d mongo mongo-setup garage 2>&1 | sed 's/^/    /'; then
  echo "    Last MongoDB log lines:"
  docker logs --tail 15 opencms-mongo 2>&1 | sed 's/^/      /'
  fail "MongoDB or Garage didn't start (see above)."
fi
# mongo-setup initiates the replica set and creates the app's database user, then exits.
if [ "$(docker wait opencms-mongo-setup)" != "0" ]; then
  docker logs --tail 15 opencms-mongo-setup 2>&1 | sed 's/^/      /'
  fail "mongo-setup didn't finish (see above)."
fi
echo "    MongoDB is ready"

# A new Garage (or missing key files) needs its layout, bucket and access key.
if ! $GARAGE_WAS_THERE || [ ! -s "${SECRETS_DIR}/opencms_garage_access_key_id.txt" ]; then
  step "Setting up Garage"
  bash scripts/init-garage.sh | grep -E '^(==>|    |ERROR)' | sed 's/^/    /'
  [ -s "${SECRETS_DIR}/opencms_garage_access_key_id.txt" ] || fail "Garage setup didn't write its key (see above)."
else
  echo "    Garage was already set up"
fi

# ── 5. server/.env ───────────────────────────────────────────────────────────

step "server/.env"
# init-secrets.sh wrote MONGODB_URI and JWT_SECRET if the file was missing; add Garage.
if $NEW_ENV || ! grep -q '^GARAGE_ACCESS_KEY_ID=' "$ENV_FILE"; then
  set_env GARAGE_ENDPOINT http://localhost:3900
  set_env GARAGE_REGION garage
  set_env GARAGE_BUCKET opencms-files
  set_env GARAGE_ACCESS_KEY_ID "$(cat "${SECRETS_DIR}/opencms_garage_access_key_id.txt")"
  set_env GARAGE_SECRET_ACCESS_KEY "$(cat "${SECRETS_DIR}/opencms_garage_secret_access_key.txt")"
  echo "    Garage settings added"
else
  echo "    Garage settings kept as they are"
fi
# draw.io, for diagram fields: copied out of the pinned jgraph/drawio image into ./drawio.
step "draw.io"
DRAWIO_WEBAPP="$(pwd)/drawio"
if bash scripts/drawio.sh 2>&1 | sed 's/^/    /'; then
  DRAWIO_SET=$(sed -n 's/^DRAWIO_DIR=//p' "$ENV_FILE" | tail -n 1)
  if [ "$DRAWIO_SET" = "$DRAWIO_WEBAPP" ]; then
    echo "    DRAWIO_DIR already points at it"
  elif [ -z "$DRAWIO_SET" ]; then
    set_env DRAWIO_DIR "$DRAWIO_WEBAPP"
    echo "    DRAWIO_DIR added to server/.env"
  else
    echo "    server/.env's DRAWIO_DIR is ${DRAWIO_SET}"
    if ask "Use the copy from the pinned image (${DRAWIO_WEBAPP}) instead?" y; then
      set_env DRAWIO_DIR "$DRAWIO_WEBAPP"
      echo "    DRAWIO_DIR updated (a ../drawio checkout is no longer needed)"
    fi
  fi
else
  echo "    draw.io couldn't be copied (see above): diagram fields won't work until it is."
  echo "    Run bash scripts/drawio.sh, then set DRAWIO_DIR=${DRAWIO_WEBAPP} in server/.env."
fi

# ── 6. Database ──────────────────────────────────────────────────────────────

step "Database migrations"
npm run migrate --silent 2>&1 | tail -n 5 | sed 's/^/    /'

if ask "Load the demo data (Demo Team and Demo Project, two test users)?" y; then
  step "Demo data"
  npm run seed --silent 2>&1 | tail -n 5 | sed 's/^/    /'
fi

# ── Done ─────────────────────────────────────────────────────────────────────

echo ""
echo "=========================================================="
echo "  OpenCMS is set up."
echo "  Start it with:   npm run dev"
echo "  Then open:       http://localhost:5173"
echo "  Demo sign-in:    admin@opencms.dev / password123"
echo "                   user@opencms.dev  / password123"
echo "=========================================================="

if $INTERACTIVE && ask "Start the dev servers now?" y; then
  exec npm run dev
fi
