#!/bin/bash
# Deploys IMAGE on the Brainlings EC2 instance. Run as root by the deploy (via SSM) from the
# directory holding this repo's deploy/ files. Idempotent: safe to re-run.
#
# Order matters: everything before `up` is non-destructive, so a failure there leaves the
# running site alone. If the new app fails its health check, the previous image is restored.
set -euo pipefail
IMAGE="$1"
REGION=us-west-2
DIR=/opt/brainlings
COMPOSE_VERSION=v2.29.7
cd "$(dirname "$0")"

echo "== docker compose"
if ! docker compose version >/dev/null 2>&1; then
  mkdir -p /usr/local/lib/docker/cli-plugins
  curl -fsSL "https://github.com/docker/compose/releases/download/${COMPOSE_VERSION}/docker-compose-linux-$(uname -m)" \
    -o /usr/local/lib/docker/cli-plugins/docker-compose
  chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
fi

echo "== files"
mkdir -p "$DIR"
install -m 644 docker-compose.prod.yml "$DIR/docker-compose.yml"
install -m 644 Caddyfile "$DIR/Caddyfile"
install -m 755 backup.sh "$DIR/backup.sh"
install -m 755 restore.sh "$DIR/restore.sh"
install -m 644 brainlings-backup.service brainlings-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now brainlings-backup.timer

echo "== secrets"
DB_PASSWORD=$(aws ssm get-parameter --region "$REGION" --name /brainlings/db-password --with-decryption --query Parameter.Value --output text)
PREVIOUS=$(sed -n 's/^IMAGE=//p' "$DIR/.env" 2>/dev/null || true)
write_env() {
  umask 077
  printf 'IMAGE=%s\nDB_PASSWORD=%s\n' "$1" "$DB_PASSWORD" > "$DIR/.env"
}

echo "== pull"
aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "${IMAGE%%/*}"
docker pull "$IMAGE"

healthy() {
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:8080/api/health; then echo; return 0; fi
    sleep 2
  done
  return 1
}

echo "== start"
write_env "$IMAGE"
cd "$DIR"
docker compose up -d --remove-orphans
if healthy; then
  echo "== deployed $IMAGE"
  docker image prune -af --filter "until=168h" >/dev/null || true
  exit 0
fi

echo "== new app unhealthy"
docker compose logs --tail 50 app || true
if [ -n "$PREVIOUS" ] && [ "$PREVIOUS" != "$IMAGE" ]; then
  echo "== rolling back to $PREVIOUS"
  write_env "$PREVIOUS"
  docker compose up -d app
  healthy || echo "== rollback also unhealthy"
fi
exit 1
