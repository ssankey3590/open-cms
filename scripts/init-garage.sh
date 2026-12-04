#!/usr/bin/env bash
# One-time Garage initialization script.
# Run after `compose up -d` to set up the cluster layout, access key, and bucket.
# Writes the key to ./secrets/ for the app container and prints the values
# for server/.env (host-based dev). Needs no published ports — talks to Garage
# via `exec`, so it works the same locally and on the servers.
# To re-initialise, delete the opencms_garage_meta and opencms_garage_data volumes first.
#
# NOTE: Garage CLI always exits 1 (INFO logs go to stderr), so we use `|| true`
# and capture stdout separately with 2>/dev/null throughout.

set -uo pipefail   # -e intentionally omitted — garage CLI always exits 1

cd "$(dirname "$0")/.."
SECRETS_DIR="./secrets"
BUCKET="opencms-files"
KEY_NAME="opencms-app"
CONTAINER="opencms-garage"   # container_name in compose.yaml

if ! command -v docker > /dev/null 2>&1; then
  echo "ERROR: docker not found on PATH (on Windows, run this from WSL)." >&2; exit 1
fi

garage() { docker exec "$CONTAINER" /garage "$@" 2>/dev/null || true; }

# ── Wait for Garage, then read the node ID (stdout only — stderr has INFO noise)
echo "==> Waiting for Garage to be ready..."
NODE_ID=""
for _ in $(seq 1 30); do
  NODE_ID=$(garage status | grep -Eo '^[[:space:]]*[0-9a-f]{16}' | head -1 | tr -d '[:space:]')
  [ -n "$NODE_ID" ] && break
  sleep 1
done
if [ -z "$NODE_ID" ]; then
  echo "ERROR: Garage did not become ready (is the $CONTAINER container running?)" >&2
  exit 1
fi
echo "    Node: ${NODE_ID}"

# ── Layout ────────────────────────────────────────────────────────────────────
echo "==> Assigning layout (zone=dc1, capacity=1GB)..."
garage layout assign -z dc1 -c 1GB "$NODE_ID" > /dev/null

echo "==> Applying layout (version 1)..."
garage layout apply --version 1 > /dev/null
echo "    Layout applied."

# ── Access key ────────────────────────────────────────────────────────────────
echo "==> Creating access key '${KEY_NAME}'..."
KEY_OUT=$(garage key create "$KEY_NAME")
ACCESS_KEY_ID=$(echo "$KEY_OUT" | grep '^Key ID:' | sed 's/^Key ID:[[:space:]]*//')
SECRET_KEY=$(echo "$KEY_OUT"    | grep '^Secret key:' | sed 's/^Secret key:[[:space:]]*//')

if [ -z "$ACCESS_KEY_ID" ] || [ -z "$SECRET_KEY" ]; then
  echo "ERROR: Could not parse key credentials. Raw output:" >&2
  echo "$KEY_OUT" >&2
  exit 1
fi

# ── Bucket ────────────────────────────────────────────────────────────────────
echo "==> Creating bucket '${BUCKET}'..."
garage bucket create "$BUCKET" > /dev/null

echo "==> Granting read/write on bucket to key..."
garage bucket allow --read --write "$BUCKET" --key "$ACCESS_KEY_ID" > /dev/null

# ── Output ────────────────────────────────────────────────────────────────────
mkdir -p "$SECRETS_DIR"
chmod 700 "$SECRETS_DIR"
printf '%s' "$ACCESS_KEY_ID" > "${SECRETS_DIR}/opencms_garage_access_key_id.txt"
printf '%s' "$SECRET_KEY"    > "${SECRETS_DIR}/opencms_garage_secret_access_key.txt"
chmod 600 "${SECRETS_DIR}"/opencms_garage_*.txt

echo ""
echo "=========================================================="
echo "  Garage initialised. Key written to ${SECRETS_DIR}/opencms_garage_*.txt"
echo "  For host-based dev, add these to server/.env:"
echo "=========================================================="
echo "GARAGE_ENDPOINT=http://localhost:3900"
echo "GARAGE_REGION=garage"
echo "GARAGE_BUCKET=${BUCKET}"
echo "GARAGE_ACCESS_KEY_ID=${ACCESS_KEY_ID}"
echo "GARAGE_SECRET_ACCESS_KEY=${SECRET_KEY}"
echo "=========================================================="
