#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Stop prod first so dev keeps port 443 if something restarts
"$SCRIPT_DIR/StopProd.sh" "${1:-}"
"$SCRIPT_DIR/StopDev.sh" "${1:-}"
