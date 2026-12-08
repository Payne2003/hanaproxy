#!/usr/bin/env bash
set -euo pipefail

# Encrypted PostgreSQL backup script (AES-256-CBC + PBKDF2)
# Usage: BACKUP_ENCRYPTION_KEY="strong-passphrase" DATABASE_URL="..." bash scripts/backup-db.sh

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL is required"
  exit 1
fi
if [ -z "${BACKUP_ENCRYPTION_KEY:-}" ]; then
  echo "ERROR: BACKUP_ENCRYPTION_KEY is required"
  exit 1
fi

OUT_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${OUT_DIR}/hanaproxy_${STAMP}.sql.gz.enc"

pg_dump "$DATABASE_URL" --no-owner --no-acl | gzip -9 | \
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_ENCRYPTION_KEY -out "$OUT_FILE"

chmod 600 "$OUT_FILE"
echo "[backup-db] Encrypted backup written to: $OUT_FILE"
