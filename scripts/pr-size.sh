#!/usr/bin/env bash
# Checks the PR size rule from AGENTS.md: at most 500 changed lines and
# at most 19 files, not counting the paths in .github/pr-size-exempt.
# Usage: scripts/pr-size.sh <base-ref> [head-ref]
set -euo pipefail

base="${1:?usage: scripts/pr-size.sh <base-ref> [head-ref]}"
head="${2:-HEAD}"
max_lines=500
max_files=19

root="$(git rev-parse --show-toplevel)"
exempt_file="$root/.github/pr-size-exempt"
patterns="$(grep -vE '^\s*(#|$)' "$exempt_file" | paste -sd '|' -)"

lines=0
files=0
exempt=0
while IFS=$'\t' read -r added deleted path; do
  # Renames show as "old => new" or "dir/{old => new}"; count the new path.
  path="$(printf '%s' "$path" | sed -E 's/\{[^}]* => ([^}]*)\}/\1/; s/.* => //')"
  if printf '%s\n' "$path" | grep -qE "$patterns"; then
    exempt=$((exempt + 1))
    continue
  fi
  files=$((files + 1))
  # Binary files show "-" for both counts.
  [[ "$added" == "-" ]] && added=0
  [[ "$deleted" == "-" ]] && deleted=0
  lines=$((lines + added + deleted))
done < <(git diff --numstat -M "$base...$head")

echo "Changed lines: $lines (max $max_lines)"
echo "Changed files: $files (max $max_files)"
echo "Exempt files:  $exempt"

if (( lines > max_lines || files > max_files )); then
  echo "Too big. Split the PR, or ask André for the size-exemption label." >&2
  exit 1
fi

