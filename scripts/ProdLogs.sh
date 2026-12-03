#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

docker compose --env-file "$ROOT_DIR/.env.prod" -p trunk-prod \
  -f docker-compose.base.yml \
  -f docker-compose.prod.yml \
  logs -f --tail=200
