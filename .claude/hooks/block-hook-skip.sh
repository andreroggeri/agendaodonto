#!/bin/sh
# PreToolUse hook: refuse Bash commands that skip git hooks. Exit 2 = block and tell Claude.
cmd=$(jq -r '.tool_input.command // empty')
case "$cmd" in
  *--no-verify*|*LEFTHOOK=0*)
    echo "Don't skip git hooks (--no-verify, LEFTHOOK=0). Fix the failing check instead. See AGENTS.md." >&2
    exit 2 ;;
esac
exit 0
