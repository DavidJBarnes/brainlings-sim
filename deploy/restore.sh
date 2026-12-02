#!/bin/bash
# Restores a backup. With no argument: the newest. With --check: restores into a scratch
# database, counts the rows, and drops it (the production data is untouched).
# Usage: restore.sh [--check] [s3-key]
set -euo pipefail
CHECK=no
if [ "${1:-}" = "--check" ]; then CHECK=yes; shift; fi
BUCKET="brainlings-backups-$(aws sts get-caller-identity --query Account --output text)-usw2"
KEY="${1:-$(aws s3 ls "s3://$BUCKET/db/" --region us-west-2 | sort | tail -1 | awk '{print "db/"$4}')}"
cd /opt/brainlings
TARGET=brainlings
if [ "$CHECK" = yes ]; then
  TARGET=restore_check
  docker compose exec -T db dropdb -U brainlings --if-exists "$TARGET"
  docker compose exec -T db createdb -U brainlings "$TARGET"
fi
echo "restoring s3://$BUCKET/$KEY into $TARGET"
aws s3 cp "s3://$BUCKET/$KEY" - --region us-west-2 |
  docker compose exec -T db pg_restore -U brainlings -d "$TARGET" --clean --if-exists --no-owner
if [ "$CHECK" = yes ]; then
  docker compose exec -T db psql -U brainlings -d "$TARGET" -Atc \
    "SELECT 'families=' || count(*) FROM families UNION ALL SELECT 'brainlings=' || count(*) FROM brainlings"
  docker compose exec -T db dropdb -U brainlings "$TARGET"
  echo "restore check passed"
fi
