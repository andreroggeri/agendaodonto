#!/bin/sh
# PostToolUse hook: lint the one file Claude just edited. Exit 2 = show errors to Claude.
file=$(jq -r '.tool_input.file_path // empty')
[ -f "$file" ] || exit 0
file=$(cd -P "$(dirname "$file")" && pwd)/$(basename "$file")   # resolve symlinks, as git does
top=$(git -C "$(dirname "$file")" rev-parse --show-toplevel 2>/dev/null) || exit 0
rel=${file#"$top"/}
case "$rel" in
  apps/webapp/src/api/generated/*|apps/webapp/src/routeTree.gen.ts) exit 0 ;;
  apps/webapp/src/*.ts|apps/webapp/src/*.tsx) app=webapp; cmd="node_modules/.bin/oxlint" ;;
  apps/messaging/src/*.ts|apps/messaging/test/*.ts) app=messaging; cmd="node_modules/.bin/oxlint" ;;
  apps/backend/*/migrations/*) exit 0 ;;
  apps/backend/*.py)
    # Backend folder comes from the file's path: $CLAUDE_PROJECT_DIR stays on the main checkout in worktrees.
    cd "$top/apps/backend" || exit 0
    command -v uv >/dev/null || exit 0
    f=${rel#apps/backend/}
    # Fix first, then format (same order as the Lefthook job): a removed import can leave blank lines.
    # The last check only reports, so line numbers match the formatted file.
    uv run --frozen ruff check --fix --quiet "$f" >/dev/null 2>&1
    uv run --frozen ruff format --quiet "$f" >/dev/null 2>&1
    out=$(uv run --frozen ruff check --output-format concise "$f" 2>&1) || { echo "$out" >&2; exit 2; }
    out=$(uv run --frozen ty check "$f" 2>&1) || { echo "$out" >&2; exit 2; }
    exit 0 ;;
  *) exit 0 ;;
esac
cd "$top/apps/$app" || exit 0
[ -x "$cmd" ] || exit 0   # no node_modules in this worktree: the git hook will say so
out=$("./$cmd" "${rel#apps/$app/}" 2>&1) || { echo "$out" >&2; exit 2; }
exit 0
