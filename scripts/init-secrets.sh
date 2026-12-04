#!/usr/bin/env bash
# Creates the Docker secret files compose.yaml expects under ./secrets/, and (in a
# source checkout) server/.env for host-based dev if it doesn't exist yet.
# Run from the stack directory (repo root locally, /srv/stacks/apps/opencms on the
# servers). The Garage key files are written by scripts/init-garage.sh afterwards.
#
#   bash scripts/init-secrets.sh           # asks before replacing existing secrets
#   bash scripts/init-secrets.sh --reset   # replaces them without asking
#
# Without a terminal to ask on (a pipe, CI), existing secrets are kept and only
# missing files are written.

set -euo pipefail

cd "$(dirname "$0")/.."
SECRETS_DIR="./secrets"
ENV_FILE="./server/.env"
DB_USER="opencms"   # created by the mongo-setup service in compose.yaml
DB_NAME="opencms"   # the app's database (MONGODB_DB defaults to this)
# Locally the stack runs with the dev overlay; a server's stack directory has no server/.
if [ -f server/package.json ]; then COMPOSE="docker compose -f compose.yaml -f compose.dev.yaml"; else COMPOSE="docker compose"; fi

RESET=false
case "${1:-}" in
  --reset) RESET=true ;;
  "") ;;
  *) echo "Usage: bash scripts/init-secrets.sh [--reset]" >&2; exit 2 ;;
esac

rand_hex() {
  if command -v openssl > /dev/null 2>&1; then openssl rand -hex "$1"
  else head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

# Write without a trailing newline; skip if the file already exists.
write_secret() {
  local path="${SECRETS_DIR}/$1.txt"
  if [ -e "$path" ]; then
    echo "    exists, skipped: $path"
  else
    printf '%s' "$2" > "$path"
    chmod 600 "$path"
    echo "    created:         $path"
  fi
}

# The value of KEY in an env file, or nothing.
env_value() {
  sed -n "s/^$1=//p" "$2" | tail -n 1
}

# ── Existing secrets: keep them, or start over ───────────────────────────────

if [ -d "$SECRETS_DIR" ] && [ -n "$(ls -A "$SECRETS_DIR" 2>/dev/null)" ]; then
  if ! $RESET && [ -t 0 ]; then
    echo "Secrets already exist in ${SECRETS_DIR}/."
    echo "Replacing them only works with a new, empty database and file store: MongoDB and"
    echo "Garage keep the old passwords and keys in their volumes, so their data has to go too."
    read -r -p "Delete ${SECRETS_DIR}/ and create new secrets? [y/N] " answer
    case "$answer" in [yY] | [yY][eE][sS]) RESET=true ;; esac
  elif ! $RESET; then
    echo "Secrets already exist in ${SECRETS_DIR}/; keeping them (run with --reset to replace them)."
  fi

  if $RESET; then
    rm -rf "$SECRETS_DIR"
    echo "==> Deleted ${SECRETS_DIR}/"
    # The volumes were set up with the old secrets; say so if they're still there.
    if command -v docker > /dev/null 2>&1 \
      && docker volume ls -q --filter name=opencms_ 2>/dev/null | grep -qE '^opencms_(mongo_data|garage_meta)$'; then
      echo ""
      echo "WARNING: the opencms_* Docker volumes still hold the database and files made with the old"
      echo "secrets. Remove them (this deletes their data) before starting the stack again:"
      echo "  ${COMPOSE} down -v"
      echo "Then run scripts/init-garage.sh again after Garage starts."
    fi
  fi
fi

# ── Secrets ──────────────────────────────────────────────────────────────────

mkdir -p "$SECRETS_DIR"
chmod 700 "$SECRETS_DIR"
umask 077

echo ""
echo "==> Writing secrets to ${SECRETS_DIR}/"
if [ -e "${SECRETS_DIR}/opencms_mongo_app_password.txt" ]; then
  DB_PASSWORD=$(cat "${SECRETS_DIR}/opencms_mongo_app_password.txt")
else
  DB_PASSWORD=$(rand_hex 24)   # hex keeps it URL-safe for MONGODB_URI
fi
write_secret opencms_mongo_root_password "$(rand_hex 24)"
write_secret opencms_mongo_app_password  "$DB_PASSWORD"
# Replica-set member auth. Hex is within the keyfile's allowed (base64) character set.
write_secret opencms_mongo_keyfile       "$(rand_hex 384)"
write_secret opencms_mongodb_uri         "mongodb://${DB_USER}:${DB_PASSWORD}@mongo:27017/${DB_NAME}?authSource=admin&replicaSet=rs0"
write_secret opencms_jwt_secret          "$(rand_hex 48)"

# The app runs as the image's `node` user (uid 1000) and reads its secrets
# directly, so the files must be readable by that uid.
if [ "$(id -u)" != "1000" ]; then
  echo ""
  echo "NOTE: you are not uid 1000. Make the app's secrets readable by the container user:"
  echo "  sudo chown 1000:1000 ${SECRETS_DIR}/opencms_mongodb_uri.txt ${SECRETS_DIR}/opencms_jwt_secret.txt ${SECRETS_DIR}/opencms_garage_*.txt"
fi

# ── server/.env for host-based dev (npm run dev) ─────────────────────────────

# directConnection: the replica set advertises its member as mongo:27017, which
# only resolves inside the compose network.
HOST_URI="mongodb://${DB_USER}:${DB_PASSWORD}@localhost:27017/${DB_NAME}?authSource=admin&directConnection=true"
JWT_SECRET=$(cat "${SECRETS_DIR}/opencms_jwt_secret.txt")

echo ""
if [ ! -f server/package.json ]; then
  : # Not a source checkout (a server's stack directory): there's no dev server to configure.
elif [ ! -e "$ENV_FILE" ]; then
  {
    echo "# Host-based dev (npm run dev). Written by scripts/init-secrets.sh; see server/.env.example"
    echo "# for the other settings. Add the GARAGE_* values that scripts/init-garage.sh prints to"
    echo "# store files in Garage; without them, files go to a local folder."
    echo "MONGODB_URI=${HOST_URI}"
    echo "JWT_SECRET=${JWT_SECRET}"
  } > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "==> Created ${ENV_FILE} with MONGODB_URI and JWT_SECRET"
elif [ "$(env_value MONGODB_URI "$ENV_FILE")" = "$HOST_URI" ] && [ "$(env_value JWT_SECRET "$ENV_FILE")" = "$JWT_SECRET" ]; then
  echo "==> ${ENV_FILE} already matches these secrets"
else
  echo "==> ${ENV_FILE} exists but doesn't match these secrets. Set these two lines in it:"
  echo "  MONGODB_URI=${HOST_URI}"
  echo "  JWT_SECRET=${JWT_SECRET}"
fi
