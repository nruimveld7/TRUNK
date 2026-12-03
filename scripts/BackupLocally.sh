#!/usr/bin/env bash
set -euo pipefail
# Adapted from ELM's local staging helper for this repository's existing single Git history.
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/.." && pwd)"
cd "$repo_root"
test -d .git || { echo "Missing repository history at $repo_root/.git" >&2; exit 1; }
git add -A -- .
git diff --cached --stat
