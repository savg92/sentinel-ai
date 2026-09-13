#!/usr/bin/env bash
# Restore a Sentinel AI backup (08-deployment.md §7). Refuses to run against
# a live stack unless --force is given; --dry-run only lists the dump contents.
# Usage: ./scripts/restore.sh [--dry-run|--force] <dump-file>
set -euo pipefail
MODE="restore"
if [ "${1:-}" = "--dry-run" ]; then MODE="dry-run"; shift; fi
if [ "${1:-}" = "--force" ]; then MODE="force"; shift; fi
DUMP="${1:?usage: restore.sh [--dry-run|--force] <dump-file>}"
if [ ! -f "$DUMP" ]; then echo "ERROR: no such file: $DUMP"; exit 1; fi

if [ "$MODE" = "dry-run" ]; then
  echo "tables in $DUMP:"
  docker exec sentinel_postgres pg_restore --list "/tmp/restore-check.dump" 2>/dev/null || true
  docker cp "$DUMP" sentinel_postgres:/tmp/restore-check.dump
  docker exec sentinel_postgres pg_restore --list /tmp/restore-check.dump | grep -c "TABLE DATA" | xargs echo "data tables:"
  docker exec sentinel_postgres rm -f /tmp/restore-check.dump
  exit 0
fi

if docker ps --format '{{.Names}}' | grep -q '^sentinel_backend$' && [ "$MODE" != "force" ]; then
  echo "ERROR: backend is running — stop the stack first (docker compose down) or pass --force"
  exit 1
fi
echo "restoring $DUMP into a fresh sentinel_ai database"
docker exec sentinel_postgres psql -U sentinel -d postgres -c "DROP DATABASE IF EXISTS sentinel_ai;"
docker exec sentinel_postgres psql -U sentinel -d postgres -c "CREATE DATABASE sentinel_ai;"
docker cp "$DUMP" sentinel_postgres:/tmp/restore.dump
docker exec sentinel_postgres pg_restore -U sentinel -d sentinel_ai /tmp/restore.dump
docker exec sentinel_postgres rm -f /tmp/restore.dump
echo "restore complete — start the stack and run ./scripts/verify-stack.sh"
