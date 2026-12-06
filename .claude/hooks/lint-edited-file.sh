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
  *) exit 0 ;;
esac
cd "$top/apps/$app" || exit 0
[ -x "$cmd" ] || exit 0   # no node_modules in this worktree: the git hook will say so
out=$("./$cmd" "${rel#apps/$app/}" 2>&1) || { echo "$out" >&2; exit 2; }
exit 0
