#!/bin/sh
# Docker secrets support: for every VAR_FILE environment variable, export VAR
# with the contents of that file (e.g. JWT_SECRET_FILE=/run/secrets/opencms_jwt_secret).
# Then run the container command.
#
# `docker exec` sessions don't inherit these exports — prefix one-off commands
# with this script, e.g.: docker exec opencms opencms-entrypoint.sh node dist/seed.js
set -eu

for var in $(env | sed -n 's/^\([A-Z0-9_]*\)_FILE=.*/\1/p'); do
  file=$(printenv "${var}_FILE")
  if [ ! -r "$file" ]; then
    echo "opencms-entrypoint: cannot read $file (for $var)" >&2
    exit 1
  fi
  export "$var=$(cat "$file")"
  unset "${var}_FILE"
done

exec "$@"
