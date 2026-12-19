#!/bin/sh
# ============================================================================
# entrypoint.sh — seed the runtime data store, then run the app.
#
# The dataset is a RUNTIME concern, not a build concern. It lives in a writable
# store at $DATA_DIR (a Railway Volume in production, a local bind mount in dev)
# and is NOT baked into the image. The image ships a one-time SEED copy at
# $SEED_DIR; on first boot — when the store is empty — the seed is copied in so
# the app has its baseline dataset. On later boots the store is non-empty
# (persisted uploads, or a bind mount of live edits), so the seed is skipped and
# the store is used as-is. That is exactly what lets uploaded files survive a
# redeploy: a redeploy reuses the persisted store instead of reseeding it.
#
# The step is idempotent and safe: it only writes when the store has no location
# files yet, and it never touches a populated store. Then it execs the container
# command (the Node server), replacing this shell so SIGTERM reaches node.
# ============================================================================
set -eu

# Where the live, writable dataset lives, and where the one-time seed lives.
# Both default to the container layout; either can be overridden via env.
DATA_DIR="${DATA_DIR:-/app/data}"
SEED_DIR="${SEED_DIR:-/app/data-seed}"

# A fresh volume or mount may not have created the directory yet.
mkdir -p "$DATA_DIR"

# Seed only when the store has no location files yet.
locations="$DATA_DIR/locations"
if [ ! -d "$locations" ] || [ -z "$(ls -A "$locations" 2>/dev/null)" ]; then
  if [ -d "$SEED_DIR" ]; then
    echo "[entrypoint] seeding $DATA_DIR from $SEED_DIR (first boot)"
    # Copy the seed's contents (locations/ + prices.schema.json) into the store.
    cp -R "$SEED_DIR/." "$DATA_DIR/"
  else
    echo "[entrypoint] no seed at $SEED_DIR; starting with an empty store"
  fi
else
  echo "[entrypoint] store $DATA_DIR already has data; using it as-is"
fi

# Ensure the data directory and contents are owned by the app user
chown -R app:app "$DATA_DIR"

# Hand off to the app as user 'app'. su-exec drops root privileges.
exec su-exec app "$@"
