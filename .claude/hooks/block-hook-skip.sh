#!/bin/sh
# PreToolUse hook: refuse Bash commands that skip git hooks. Exit 2 = block and tell Claude.
# Fires only on `git ... --no-verify` or a `LEFTHOOK=0` env assignment, not on text that
# merely mentions them (heredoc bodies and quoted strings are ignored).
jq -r '.tool_input.command // empty' | perl -0777 -ne '
  s/<<-?[ \t]*([\x27"]?)(\w+)\1([^\n]*)\n(?:.*?\n)?[ \t]*\2[ \t]*(?=\n|\z)/$3/gs;  # heredoc bodies
  s/\x27[^\x27]*\x27/\x27\x27/g; s/"(?:[^"\\]|\\.)*"/""/gs;                        # quoted strings
  my $seg = qr/(?:^|[;&|(\n])[ \t]*/;
  my $vars = qr/(?:[A-Za-z_]\w*=\S*[ \t]+)*/;
  if (/$seg(?:env[ \t]+)?$vars git\b[^;&|\n]*[ \t]--no-verify\b/x
      || /$seg(?:export[ \t]+|env[ \t]+)?$vars LEFTHOOK=(?:0|false)\b/x) {
    print STDERR "Don\x27t skip git hooks (--no-verify, LEFTHOOK=0). Fix the failing check instead. See AGENTS.md.\n";
    exit 2;
  }'
