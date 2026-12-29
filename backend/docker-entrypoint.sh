#!/bin/sh
set -e

# Run as PUID:PGID if both are given, otherwise as root
if [ -n "$PUID" ] && [ -n "$PGID" ]; then
  echo "Running as UID:GID $PUID:$PGID"
  if ! getent group "$PGID" > /dev/null 2>&1; then
    groupadd -g "$PGID" appgroup
  fi
  if ! getent passwd "$PUID" > /dev/null 2>&1; then
    useradd -u "$PUID" -g "$PGID" -m -s /bin/sh appuser
  fi
  # A folder mounted read-only or from a network drive can refuse this. Say so and
  # go on, because the files may already belong to the right user.
  chown -R "$PUID:$PGID" /app/data /app/logs /app/config ||
    echo "Warning: could not change the owner of all files in data, logs and config" >&2
  exec gosu "$PUID:$PGID" "$@"
fi

echo "Running as root (PUID/PGID not set)"
exec "$@"
