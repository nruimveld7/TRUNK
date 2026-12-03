#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

ENV_FILE="$ROOT_DIR/.env.dev"

read_env_value() {
  local file_path="$1"
  local key="$2"
  local line
  line="$(awk -v k="$key" '$0 ~ ("^" k "=") { print; exit }' "$file_path")"
  if [[ -z "$line" ]]; then
    return 1
  fi
  local value="${line#*=}"
  value="${value%$'\r'}"
  if [[ "$value" == \"*\" && "$value" == *\" ]]; then
    value="${value:1:${#value}-2}"
  elif [[ "$value" == \'*\' && "$value" == *\' ]]; then
    value="${value:1:${#value}-2}"
  fi
  printf '%s' "$value"
}

SA_PASSWORD="$(read_env_value "$ENV_FILE" "SA_PASSWORD")"
if [[ -z "$SA_PASSWORD" ]]; then
  echo "SA_PASSWORD is missing in $ENV_FILE" >&2
  exit 1
fi

# Build before stopping the app, so a failed build leaves it available.
docker compose --env-file "$ENV_FILE" -p trunk-dev \
  -f docker-compose.base.yml \
  -f docker-compose.dev.yml \
  build trunk

# Remove only the dev app and its legacy anonymous dependency volume.
# Named volumes (including SQL data and dev_node_modules) are preserved.
docker compose --env-file "$ENV_FILE" -p trunk-dev \
  -f docker-compose.base.yml \
  -f docker-compose.dev.yml \
  rm --stop --force --volumes trunk

# A reused dependency volume can outlive the image's package versions.
# Synchronize it with the checked-in lockfile before starting the app.
docker compose --env-file "$ENV_FILE" -p trunk-dev \
  -f docker-compose.base.yml \
  -f docker-compose.dev.yml \
  run --rm --no-deps -T trunk \
  node .yarn/releases/yarn-4.10.3.cjs install --immutable

docker compose --env-file "$ENV_FILE" -p trunk-dev \
  -f docker-compose.base.yml \
  -f docker-compose.dev.yml \
  up -d --remove-orphans

until docker compose --env-file "$ENV_FILE" -p trunk-dev \
  -f docker-compose.base.yml \
  -f docker-compose.dev.yml \
  exec -T sqlserver \
  /opt/mssql-tools18/bin/sqlcmd -C -b -S localhost -U sa -P "$SA_PASSWORD" -d master -Q "SELECT 1" \
  >/dev/null 2>&1; do
  sleep 2
done

docker compose --env-file "$ENV_FILE" -p trunk-dev \
  -f docker-compose.base.yml \
  -f docker-compose.dev.yml \
  exec -T sqlserver \
  /opt/mssql-tools18/bin/sqlcmd -C -b -S localhost -U sa -P "$SA_PASSWORD" -d master -Q "IF DB_ID(N'trunk') IS NULL CREATE DATABASE [trunk];"

docker compose --env-file "$ENV_FILE" -p trunk-dev \
  -f docker-compose.base.yml \
  -f docker-compose.dev.yml \
  exec -T sqlserver \
  /opt/mssql-tools18/bin/sqlcmd -C -b -S localhost -U sa -P "$SA_PASSWORD" -d trunk -i /dev/stdin \
  < "$ROOT_DIR/TRUNK/db/schema.sql"

docker compose --env-file "$ENV_FILE" -p trunk-dev \
  -f docker-compose.base.yml \
  -f docker-compose.dev.yml \
  ps
