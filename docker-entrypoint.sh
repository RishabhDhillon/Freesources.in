#!/bin/sh
# Container entrypoint for the FreeResources web app.
#
# The database and uploaded documents must live on a persistent volume. Point
# DATABASE_PATH and STORAGE_DIR at that volume (see render.yaml). On the first
# boot the volume is empty, so reference metadata (universities, programmes,
# categories, FAQs, settings, admin account) is seeded. The seed script is
# idempotent: once universities exist it prints a message and exits 0.
set -e

DB_PATH="${DATABASE_PATH:-/app/db/freeresources.db}"
SITE_STORAGE="${STORAGE_DIR:-/app/storage/uploads}"
ACQ_STORAGE="${ACQUISITION_STORAGE_DIR:-/app/storage/acquisition}"

mkdir -p "$(dirname "$DB_PATH")" "$SITE_STORAGE" "$ACQ_STORAGE"

echo "[entrypoint] database: $DB_PATH"
echo "[entrypoint] storage:  $SITE_STORAGE"

node scripts/seed.mjs

exec npx next start -H 0.0.0.0 -p "${PORT:-3100}"
