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

APP_SECRET_LENGTH_HEX=64

mkdir -p "${CERT_DIR}"

if [[ -f "${KEY_FILE}" || -f "${CERT_FILE}" ]]; then
  echo "Cert files already exist. Skipping regeneration."
  echo "  ${KEY_FILE}"
  echo "  ${CERT_FILE}"
else
  # Generate a self-signed client cert. This is used to authenticate to Entra.
  # You must upload the public cert to the Entra app registration.
  openssl req -x509 -newkey rsa:2048 -nodes \
    -keyout "${KEY_FILE}" \
    -out "${CERT_FILE}" \
    -days 365 \
    -subj "/CN=shiftschedule-entra-client"

  chmod 600 "${KEY_FILE}"
fi

upsert_env() {
  local file="$1"
  local key="$2"
  local value="$3"

  if [[ ! -f "${file}" ]]; then
    return 0
  fi

  if grep -q "^${key}=" "${file}"; then
    local tmp
    tmp="$(mktemp)"
    awk -v k="${key}" -v v="${value}" 'BEGIN{done=0} $0 ~ "^"k"=" {print k"="v; done=1; next} {print} END{if(!done) print k"="v}' "${file}" > "${tmp}"
    mv "${tmp}" "${file}"
  else
    echo "${key}=${value}" >> "${file}"
  fi
}

set_cert_envs() {
  local env_file="$1"
  upsert_env "${env_file}" "ENTRA_CLIENT_CERT_PRIVATE_KEY_PATH" "/app/certs/entra-client.key"
  upsert_env "${env_file}" "ENTRA_CLIENT_CERT_PUBLIC_CERT_PATH" "/app/certs/entra-client.crt"

  local current_secret
  current_secret="$(grep -E "^APP_SESSION_SECRET=" "${env_file}" | tail -n 1 | cut -d= -f2-)"
  if [[ -z "${current_secret}" ]]; then
    local secret
    secret="$(openssl rand -hex ${APP_SECRET_LENGTH_HEX})"
    upsert_env "${env_file}" "APP_SESSION_SECRET" "${secret}"
  fi
}

set_cert_envs "${ENV_DEV}"
set_cert_envs "${ENV_PROD}"

cat <<INFO
Created Entra client certs:
  ${KEY_FILE}
  ${CERT_FILE}

Updated env files (if present):
  ${ENV_DEV}
  ${ENV_PROD}

Next steps:
1) Upload ${CERT_FILE} to the Entra app registration as a client certificate.
2) Ensure ENTRA_TENANT_ID, ENTRA_CLIENT_ID, ENTRA_REDIRECT_URI, and BOOTSTRAP_MANAGER_OIDS are set in .env.dev/.env.prod.
INFO
