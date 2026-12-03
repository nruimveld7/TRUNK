#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

usage() {
  cat <<'EOF'
Usage: scripts/SqlRun.sh <dev|prod> [database]

Examples:
  scripts/SqlRun.sh dev
  scripts/SqlRun.sh prod trunk
  scripts/SqlRun.sh dev <<'SQL'
  CREATE TABLE dbo.SingleCell (Value INT NOT NULL);
  INSERT INTO dbo.SingleCell (Value) VALUES (5);
  SQL
EOF
}

TARGET="${1:-}"
DB_NAME="${2:-trunk}"

if [[ -z "$TARGET" ]]; then
  usage
  exit 1
fi

case "$TARGET" in
  dev)
    PROJECT="trunk-dev"
    ENV_FILE="$ROOT_DIR/.env.dev"
    COMPOSE_FILES=(-f docker-compose.base.yml -f docker-compose.dev.yml)
    ;;
  prod)
    PROJECT="trunk-prod"
    ENV_FILE="$ROOT_DIR/.env.prod"
    COMPOSE_FILES=(-f docker-compose.base.yml -f docker-compose.prod.yml)
    ;;
  *)
    echo "Unknown target: $TARGET"
    usage
    exit 1
    ;;
esac

read_env_value() {
  local file_path="$1"
  local key="$2"
  local line
  line="$(grep -m 1 "^${key}=" "$file_path" || true)"
  if [[ -z "$line" ]]; then
    return 1
  fi
  local value="${line#*=}"
  value="${value%$'
'}"
  if [[ "$value" == \"*\" && "$value" == *\" ]]; then
    value="${value:1:${#value}-2}"
  elif [[ "$value" == \'*\' && "$value" == *\' ]]; then
    value="${value:1:${#value}-2}"
  fi
  printf "%s" "$value"
}

if [[ -z "${SA_PASSWORD:-}" && -f "$ENV_FILE" ]]; then
  SA_PASSWORD="$(read_env_value "$ENV_FILE" "SA_PASSWORD")"
fi

if [[ -z "${SA_PASSWORD:-}" ]]; then
  echo "SA_PASSWORD is not set. Export it, set it in your shell, or add it to $ENV_FILE."
  exit 1
fi

if [[ -t 0 ]]; then
  read -r -p "SQL> " SQL
else
  SQL="$(cat)"
fi

if [[ -z "${SQL// }" ]]; then
  echo "No SQL provided."
  exit 1
fi

docker compose --env-file "$ENV_FILE" -p "$PROJECT" \
  "${COMPOSE_FILES[@]}" \
  exec -T sqlserver \
  /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$SA_PASSWORD" -C -d "$DB_NAME" -Q "$SQL"
