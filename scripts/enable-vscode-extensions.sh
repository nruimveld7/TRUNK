#!/usr/bin/env bash
set -euo pipefail

src_dir="${HOME}/.vscode-server/extensions-disabled"
dst_dir="${HOME}/.vscode-server/extensions"

if [[ ! -d "${src_dir}" ]]; then
  echo "No disabled extensions directory found at ${src_dir}."
  exit 0
fi

shopt -s nullglob

ext_globs=(
  "github.copilot-*"
  "github.copilot-chat-*"
  "github.vscode-pull-request-github-*"
)

for pattern in "${ext_globs[@]}"; do
  for ext_path in ${src_dir}/${pattern}; do
    mv "${ext_path}" "${dst_dir}/"
  done
done

echo "Re-enabled extensions moved back to ${dst_dir}."
