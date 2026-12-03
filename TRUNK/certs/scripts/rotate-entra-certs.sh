#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

"${SCRIPT_DIR}/delete-entra-certs.sh"
"${SCRIPT_DIR}/create-entra-certs.sh"
