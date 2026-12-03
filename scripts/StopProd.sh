#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

FULL_STOP=0
EXTRA_DOWN_ARGS=("--remove-orphans")
if [[ "${1:-}" == "--full" ]]; then
  FULL_STOP=1
  EXTRA_DOWN_ARGS+=("--volumes")
fi

docker compose -p trunk-prod   --env-file "$ROOT_DIR/.env.prod"   -f docker-compose.base.yml   -f docker-compose.prod.yml   down "${EXTRA_DOWN_ARGS[@]}"

if [[ "$FULL_STOP" -eq 1 ]]; then
  # Clean stale assets that `compose down` does not remove.
  docker image rm -f trunk:prod || true
fi
