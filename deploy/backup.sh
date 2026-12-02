#!/bin/bash
# Nightly database backup to S3 (kept 14 days by the bucket's lifecycle rule).
set -euo pipefail
BUCKET="brainlings-backups-$(aws sts get-caller-identity --query Account --output text)-usw2"
KEY="db/$(date -u +%Y-%m-%dT%H%M%SZ).dump"
cd /opt/brainlings
docker compose exec -T db pg_dump -U brainlings -Fc brainlings | aws s3 cp - "s3://$BUCKET/$KEY" --region us-west-2
echo "backed up to s3://$BUCKET/$KEY"
