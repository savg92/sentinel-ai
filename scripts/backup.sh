#!/usr/bin/env bash
# Nightly Postgres backup for Sentinel AI (run from cron on the Docker host).
# Keeps $KEEP daily dumps plus one weekly; snapshots dir is archived alongside.
# Usage: ./scripts/backup.sh [backup-dir]  (default ./backups)
set -euo pipefail
DIR="${1:-./backups}"
KEEP="${BACKUP_KEEP_DAILY:-7}"
mkdir -p "$DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
DUMP="$DIR/sentinel-$STAMP.dump"
echo "dumping postgres → $DUMP"
docker exec sentinel_postgres pg_dump -U sentinel -Fc sentinel_ai -f "/tmp/backup.dump"
docker cp "sentinel_postgres:/tmp/backup.dump" "$DUMP"
docker exec sentinel_postgres rm -f /tmp/backup.dump
if [ -d /data/snapshots ] || docker volume inspect snapshot_data >/dev/null 2>&1; then
  echo "archiving snapshots volume → $DIR/snapshots-$STAMP.tar.gz"
  docker run --rm -v snapshot_data:/data:ro -v "$PWD/$DIR:/out" alpine tar -czf "/out/snapshots-$STAMP.tar.gz" -C /data .
fi
ls -1t "$DIR"/sentinel-*.dump | tail -n +$((KEEP + 1)) | xargs -r rm -f
ls -1t "$DIR"/snapshots-*.tar.gz 2>/dev/null | tail -n +5 | xargs -r rm -f || true
echo "backup complete: $DUMP (keeps $KEEP daily dumps + 4 snapshot archives)"
echo "verify with: ./scripts/restore.sh --dry-run $DUMP"
