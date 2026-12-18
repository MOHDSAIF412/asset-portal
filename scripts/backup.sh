#!/bin/sh
# Database and document backups. POSIX sh so it runs in the postgres:16-alpine image (see docker-compose.yml)
# or on any machine with the PostgreSQL 16 client tools.
#
#   backup.sh once                       one backup now
#   backup.sh loop                       one backup now, then every BACKUP_INTERVAL_HOURS
#   backup.sh restore <db.dump> [<uploads.tar.gz>]   see docs/BACKUP-RESTORE.md first
#   backup.sh list                       what is in BACKUP_DIR
#
# Connection comes from the standard PG* variables (PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE).
set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
UPLOADS_DIR="${UPLOADS_DIR:-}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
INTERVAL_HOURS="${BACKUP_INTERVAL_HOURS:-24}"

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }

backup_once() {
  mkdir -p "$BACKUP_DIR"
  ts=$(date -u +%Y%m%d-%H%M%S)
  db="$BACKUP_DIR/db-$ts.dump"
  pg_dump -Fc --no-owner --no-privileges -f "$db.partial"
  # A dump that pg_restore can't read is not a backup. Check before keeping it.
  pg_restore --list "$db.partial" > /dev/null
  mv "$db.partial" "$db"
  log "database -> $db ($(du -h "$db" | cut -f1))"
  if [ -n "$UPLOADS_DIR" ] && [ -d "$UPLOADS_DIR" ]; then
    up="$BACKUP_DIR/uploads-$ts.tar.gz"
    tar -czf "$up.partial" -C "$UPLOADS_DIR" .
    mv "$up.partial" "$up"
    log "documents -> $up ($(du -h "$up" | cut -f1))"
  fi
  # Keep at least the newest 3 of each, whatever their age.
  for kind in db uploads; do
    # shellcheck disable=SC2012
    ls -1t "$BACKUP_DIR"/$kind-*.* 2>/dev/null | tail -n +4 | while read -r f; do
      if [ -n "$(find "$f" -mtime +"$KEEP_DAYS" 2>/dev/null)" ]; then rm -f "$f" && log "removed old $f"; fi
    done
  done
  echo "$ts" > "$BACKUP_DIR/LATEST"
}

restore() {
  dump="$1"
  uploads="${2:-}"
  [ -f "$dump" ] || { echo "No such file: $dump" >&2; exit 2; }
  pg_restore --list "$dump" > /dev/null || { echo "$dump is not a readable pg_dump file" >&2; exit 2; }
  if [ "${RESTORE_CONFIRM:-}" != "yes" ]; then
    echo "This replaces every table in database '${PGDATABASE:-?}' on '${PGHOST:-local}' with $dump." >&2
    echo "Stop the app first. Re-run with RESTORE_CONFIRM=yes to go ahead." >&2
    exit 3
  fi
  mkdir -p "$BACKUP_DIR"
  safety="$BACKUP_DIR/pre-restore-$(date -u +%Y%m%d-%H%M%S).dump"
  pg_dump -Fc --no-owner --no-privileges -f "$safety"
  log "current database saved first -> $safety"
  # Empty the schemas and load the dump in ONE transaction: if anything fails, the database is left
  # exactly as it was. Dropping first also removes tables added by migrations newer than the dump.
  # The SQL is written to a file first, so a dump that breaks half-way can never be half-applied.
  sqlf="$BACKUP_DIR/.restore-$$.sql"
  trap 'rm -f "$sqlf"' EXIT
  { echo "DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;"
    pg_restore --no-owner --no-privileges -f - "$dump"
  } > "$sqlf"
  PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 --single-transaction -d "${PGDATABASE}" -f "$sqlf" > /dev/null
  rm -f "$sqlf"
  log "database restored from $dump"
  if [ -n "$uploads" ]; then
    [ -n "$UPLOADS_DIR" ] || { echo "UPLOADS_DIR is not set" >&2; exit 2; }
    tar -tzf "$uploads" > /dev/null
    tar -xzf "$uploads" -C "$UPLOADS_DIR"
    log "documents restored from $uploads into $UPLOADS_DIR"
  fi
}

case "${1:-once}" in
  once) backup_once ;;
  loop)
    log "backups every ${INTERVAL_HOURS}h into $BACKUP_DIR, kept ${KEEP_DAYS} days"
    while true; do
      backup_once || log "BACKUP FAILED"
      sleep $((INTERVAL_HOURS * 3600))
    done
    ;;
  restore) shift; restore "$@" ;;
  list) ls -lh "$BACKUP_DIR" ;;
  *) echo "usage: backup.sh once|loop|list|restore <db.dump> [<uploads.tar.gz>]" >&2; exit 2 ;;
esac
