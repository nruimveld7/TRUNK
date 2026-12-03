#!/usr/bin/env bash
set -euo pipefail

src_dir="${HOME}/.vscode-server/extensions"
dst_dir="${HOME}/.vscode-server/extensions-disabled"

mkdir -p "${dst_dir}"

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

echo "Disabled extensions moved to ${dst_dir}."
