#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="${ROOT_DIR}/TRUNK"

ENV_ROOT="${ROOT_DIR}/.env"
ENV_DEV="${ROOT_DIR}/.env.dev"
ENV_PROD="${ROOT_DIR}/.env.prod"
NGINX_CERT_DIR="${ROOT_DIR}/nginx/tls"
ENTRA_ROTATE_SCRIPT="${APP_DIR}/certs/scripts/rotate-entra-certs.sh"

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
    awk -v k="${key}" -v v="${value}" '
      BEGIN { done=0 }
      $0 ~ "^" k "=" { print k "=" v; done=1; next }
      { print }
      END { if (!done) print k "=" v }
    ' "${file}" > "${tmp}"
    mv "${tmp}" "${file}"
  else
    echo "${key}=${value}" >> "${file}"
  fi
}

# Set only when missing: rotating FILE_SERVER_KEY makes saved file server passwords unreadable.
ensure_env() {
  local file="$1"
  local key="$2"
  local value="$3"

  if [[ -f "${file}" ]] && ! grep -q "^${key}=." "${file}"; then
    upsert_env "${file}" "${key}" "${value}"
  fi
}

SA_PASSWORD="Trunk$(openssl rand -hex 16)!"
APP_SESSION_SECRET_DEV="$(openssl rand -hex 64)"
APP_SESSION_SECRET_PROD="$(openssl rand -hex 64)"

mkdir -p "${NGINX_CERT_DIR}"

openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout "${NGINX_CERT_DIR}/server.key" \
  -out "${NGINX_CERT_DIR}/server.crt" \
  -days 365 \
  -subj "/CN=172.28.64.11" \
  -addext "subjectAltName=IP:172.28.64.11,IP:192.168.0.196,IP:172.28.64.54,DNS:trunk,DNS:localhost,IP:127.0.0.1"
chmod 600 "${NGINX_CERT_DIR}/server.key"

if [[ ! -x "${ENTRA_ROTATE_SCRIPT}" ]]; then
  echo "Missing rotate script: ${ENTRA_ROTATE_SCRIPT}" >&2
  exit 1
fi

"${ENTRA_ROTATE_SCRIPT}"

upsert_env "${ENV_ROOT}" "SA_PASSWORD" "${SA_PASSWORD}"

upsert_env "${ENV_DEV}" "SA_PASSWORD" "${SA_PASSWORD}"
upsert_env "${ENV_DEV}" "MSSQL_PASSWORD" "${SA_PASSWORD}"
upsert_env "${ENV_DEV}" "MSSQL_DATABASE" "trunk"
upsert_env "${ENV_DEV}" "APP_SESSION_SECRET" "${APP_SESSION_SECRET_DEV}"
ensure_env "${ENV_DEV}" "FILE_SERVER_KEY" "$(openssl rand -hex 32)"

upsert_env "${ENV_PROD}" "SA_PASSWORD" "${SA_PASSWORD}"
upsert_env "${ENV_PROD}" "MSSQL_PASSWORD" "${SA_PASSWORD}"
upsert_env "${ENV_PROD}" "MSSQL_DATABASE" "trunk"
upsert_env "${ENV_PROD}" "APP_SESSION_SECRET" "${APP_SESSION_SECRET_PROD}"
ensure_env "${ENV_PROD}" "FILE_SERVER_KEY" "$(openssl rand -hex 32)"

cat <<INFO
Regenerated:
- SQL SA password in .env, .env.dev, .env.prod
- App session secrets in .env.dev and .env.prod
- File server key in .env.dev and .env.prod, only where it was missing
- nginx TLS cert/key in nginx/tls
- Entra client cert/key in TRUNK/certs
INFO
