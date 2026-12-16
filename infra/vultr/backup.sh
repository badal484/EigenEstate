#!/usr/bin/env bash
# Nightly backup of the one-server production (Vultr). Run by the eigen-backup.timer at 03:30 India
# time (no calls run then: calling hours are 09:00 to 21:00).
#
#   1. database dump (pg_dump custom format) and database roles (no passwords), encrypted
#   2. stored files (documents, recordings: the object storage volume), encrypted
#   3. restore check: the dump is decrypted and restored into a scratch database, which must have
#      the same migrations and companies as the live one and row-level security still forced
#   4. off-server copy, when /root/.eigen-backup-offsite exists (see README.md)
#   5. old local copies removed (database 14 nights, files 3), Docker build cache trimmed
#
# The result goes to $STATUS_DIR/backup.json, which the worker reads (OPS_STATUS_DIR) and emails
# platform support about when a night fails. Logs carry steps and sizes only, never data.
# Restore steps: docs/runbooks/backup-restore.md.
set -Eeuo pipefail

ROOT=${EIGEN_ROOT:-/opt/eigen}
BACKUP_DIR=${BACKUP_DIR:-/root/backups/nightly}
STATUS_DIR=${STATUS_DIR:-/root/backups/status}
KEY_FILE=${BACKUP_KEY_FILE:-/root/.eigen-backup-key}
OFFSITE_FILE=${BACKUP_OFFSITE_FILE:-/root/.eigen-backup-offsite}
DB=${BACKUP_DB:-eigen_dev}
SCRATCH=eigen_restore_check
FILES_VOLUME=${FILES_VOLUME:-eigen_minio-data}

compose() { docker compose -f "$ROOT/docker-compose.vultr.yml" --env-file "$ROOT/.env.prod" "$@"; }
psql_q() { compose exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -tA "$@"; }
enc() { openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:$KEY_FILE"; }
dec() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$KEY_FILE"; }

STEP="start"
OFFSITE="not configured"
write_status() {
  local ok=$1 tmp
  # Readable by the worker (it runs as an unprivileged user); the backups themselves stay root-only.
  install -d -m 755 "$STATUS_DIR"
  chmod 755 "$STATUS_DIR"
  tmp=$(mktemp "$STATUS_DIR/.backup.XXXXXX")
  if [ "$ok" = true ]; then
    printf '{"ok":true,"finishedAt":"%s","offsite":"%s","dbBytes":%s,"filesBytes":%s}\n' \
      "$(date -u +%FT%TZ)" "$OFFSITE" "${DB_BYTES:-0}" "${FILES_BYTES:-0}" >"$tmp"
  else
    printf '{"ok":false,"finishedAt":"%s","failedStep":"%s"}\n' "$(date -u +%FT%TZ)" "$STEP" >"$tmp"
  fi
  chmod 644 "$tmp"
  mv -f "$tmp" "$STATUS_DIR/backup.json"
}
on_error() {
  echo "backup FAILED at step: $STEP" >&2
  psql_q -c "DROP DATABASE IF EXISTS $SCRATCH" >/dev/null 2>&1 || true
  write_status false
}
trap on_error ERR

exec 9>/run/eigen-backup.lock
flock -n 9 || { echo "another backup is running" >&2; exit 0; }

umask 077
mkdir -p "$BACKUP_DIR"
if [ ! -s "$KEY_FILE" ]; then
  # First run: make the backup key. Keep a copy OFF this server (password manager): without it
  # no backup can be read. See docs/launch-checklist.md.
  openssl rand -base64 48 >"$KEY_FILE"
  chmod 600 "$KEY_FILE"
  echo "created a new backup key at $KEY_FILE: save a copy off the server" >&2
fi

STAMP=$(date -u +%Y%m%d-%H%M)
DB_FILE="$BACKUP_DIR/db-$STAMP.dump.enc"
ROLES_FILE="$BACKUP_DIR/roles-$STAMP.sql.enc"
FILES_FILE="$BACKUP_DIR/files-$STAMP.tar.enc"

STEP="database dump"
compose exec -T postgres pg_dump -U postgres -Fc "$DB" | enc >"$DB_FILE.part"
mv "$DB_FILE.part" "$DB_FILE"
compose exec -T postgres pg_dumpall -U postgres --roles-only --no-role-passwords | enc >"$ROLES_FILE"
DB_BYTES=$(stat -c %s "$DB_FILE")
echo "database dump: $DB_BYTES bytes"

STEP="files archive"
docker run --rm --entrypoint tar -v "$FILES_VOLUME:/data:ro" redis:7-alpine -C /data -cf - . \
  | enc >"$FILES_FILE.part"
mv "$FILES_FILE.part" "$FILES_FILE"
FILES_BYTES=$(stat -c %s "$FILES_FILE")
echo "files archive: $FILES_BYTES bytes"

STEP="restore check"
psql_q -c "DROP DATABASE IF EXISTS $SCRATCH" >/dev/null
psql_q -c "CREATE DATABASE $SCRATCH" >/dev/null
dec <"$DB_FILE" | compose exec -T postgres pg_restore -U postgres -d "$SCRATCH" --exit-on-error
count() { psql_q -d "$1" -c "$2" | tr -d '[:space:]'; }
MIGS_SQL="SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL"
ORGS_SQL="SELECT count(*) FROM organizations"
RLS_SQL="SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE relname = 'contacts' AND relnamespace = 'public'::regnamespace"
live_migs=$(count "$DB" "$MIGS_SQL")
back_migs=$(count "$SCRATCH" "$MIGS_SQL")
back_orgs=$(count "$SCRATCH" "$ORGS_SQL")
live_orgs=$(count "$DB" "$ORGS_SQL")
back_rls=$(count "$SCRATCH" "$RLS_SQL")
back_contacts=$(count "$SCRATCH" "SELECT count(*) FROM contacts")
psql_q -c "DROP DATABASE $SCRATCH" >/dev/null
if [ "$back_migs" != "$live_migs" ] || [ "$back_migs" = 0 ] || [ "$back_orgs" -gt "$live_orgs" ] \
  || [ "$back_orgs" = 0 ] || [ "$back_rls" != "t" ]; then
  echo "restore check: migrations $back_migs/$live_migs, companies $back_orgs/$live_orgs, rls $back_rls" >&2
  false
fi
echo "restore check passed: $back_migs migrations, $back_orgs companies, $back_contacts contacts, rls forced"

if [ -s "$OFFSITE_FILE" ]; then
  STEP="off-server copy"
  set -a
  # shellcheck disable=SC1090
  . "$OFFSITE_FILE"
  set +a
  if docker run --rm --env-file "$OFFSITE_FILE" -v "$BACKUP_DIR:/b:ro" minio/mc:latest \
    cp --quiet "/b/$(basename "$DB_FILE")" "/b/$(basename "$ROLES_FILE")" \
    "/b/$(basename "$FILES_FILE")" "off/$OFFSITE_BUCKET/eigen/"; then
    OFFSITE="copied"
    echo "off-server copy: done"
  else
    OFFSITE="failed"
    echo "off-server copy FAILED" >&2
  fi
fi

STEP="clean up"
find "$BACKUP_DIR" -name 'db-*.dump.enc' -mtime +14 -delete
find "$BACKUP_DIR" -name 'roles-*.sql.enc' -mtime +14 -delete
find "$BACKUP_DIR" -name '*.part' -delete
ls -1t "$BACKUP_DIR"/files-*.tar.enc 2>/dev/null | tail -n +4 | xargs -r rm -f
docker builder prune -f --keep-storage 10GB >/dev/null

write_status true
echo "backup finished (off-server: $OFFSITE)"
