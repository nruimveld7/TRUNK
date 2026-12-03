#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_DIR="$(cd "${APP_DIR}/.." && pwd)"
CERT_DIR="${APP_DIR}/certs"

KEY_FILE="${CERT_DIR}/entra-client.key"
CERT_FILE="${CERT_DIR}/entra-client.crt"

ENV_DEV="${COMPOSE_DIR}/.env.dev"
ENV_PROD="${COMPOSE_DIR}/.env.prod"

remove_env_key() {
  local file="$1"
  local key="$2"

  if [[ ! -f "${file}" ]]; then
    return 0
  fi

  local tmp
  tmp="$(mktemp)"
  awk -v k="${key}" '$0 ~ "^"k"=" {next} {print}' "${file}" > "${tmp}"
  mv "${tmp}" "${file}"
}

rm -f "${KEY_FILE}" "${CERT_FILE}"

remove_env_key "${ENV_DEV}" "ENTRA_CLIENT_CERT_PRIVATE_KEY_PATH"
remove_env_key "${ENV_DEV}" "ENTRA_CLIENT_CERT_PUBLIC_CERT_PATH"
remove_env_key "${ENV_PROD}" "ENTRA_CLIENT_CERT_PRIVATE_KEY_PATH"
remove_env_key "${ENV_PROD}" "ENTRA_CLIENT_CERT_PUBLIC_CERT_PATH"

cat <<INFO
Deleted Entra client certs:
  ${KEY_FILE}
  ${CERT_FILE}

Removed cert env vars from (if present):
  ${ENV_DEV}
  ${ENV_PROD}
INFO
