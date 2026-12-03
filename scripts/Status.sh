#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "== DEV (trunk-dev) =="
docker compose --env-file "$ROOT_DIR/.env.dev" -p trunk-dev \
  -f docker-compose.base.yml \
  -f docker-compose.dev.yml \
  ps || true

echo
echo "DEV endpoint: https://localhost:444/TRUNK/ (nginx TLS)"

echo
echo "== PROD (trunk-prod) =="
docker compose --env-file "$ROOT_DIR/.env.prod" -p trunk-prod \
  -f docker-compose.base.yml \
  -f docker-compose.prod.yml \
  ps || true

echo
echo "PROD endpoint: https://localhost/TRUNK/ (nginx TLS)"
