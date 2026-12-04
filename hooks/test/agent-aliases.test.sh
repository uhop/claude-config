#!/usr/bin/env bash
# Tests for ../agent-aliases.sh (SessionStart): a shell that loads the aliases, then the file the hook
# wrote, then runs a command, as Claude Code's Bash tool does.
#
# Exit non-zero on any failure. No framework: the repo has none.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOOK="$HERE/agent-aliases.sh"
WORK=$(mktemp -d) || exit 2
trap 'rm -rf "$WORK"' EXIT

pass=0 fail=0
check() { if [[ "$2" == "$3" ]]; then ((++pass)); else ((++fail)); printf 'FAIL  %s: got %q, want %q\n' "$1" "$2" "$3"; fi; }

aliases="shopt -s expand_aliases
alias cp='command cp -iv' mv='command mv -iv' ln='command ln -i' rm='command rm -I' cat='echo kept'"
shell() { bash --norc -c "$aliases"$'\n'". '$1'"$'\n'"eval \"\$0\"" "$2" </dev/null 2>/dev/null; }
files() { printf one >"$WORK/a"; printf two >"$WORK/b"; }

env_file="$WORK/env"
: >"$WORK/none"
: >"$env_file"
CLAUDE_ENV_FILE="$env_file" bash "$HOOK"
check 'the hook exits 0' "$?" 0

files; shell "$WORK/none" "cp $WORK/a $WORK/b"; check 'without the hook, cp keeps the old file' "$(<"$WORK/b")" two
files; shell "$env_file" "cp $WORK/a $WORK/b"; check 'with it, cp overwrites' "$(<"$WORK/b")" one
files; shell "$env_file" "mv $WORK/a $WORK/b"; check 'mv overwrites' "$(<"$WORK/b")" one
mkdir "$WORK/d"; shell "$env_file" "rm -r $WORK/d"; check 'rm -r removes' "$([[ -e $WORK/d ]] && echo there)" ''
check 'another alias stays' "$(shell "$env_file" 'cat x')" 'kept x'

CLAUDE_ENV_FILE="$env_file" bash "$HOOK"
check 'a second session event adds nothing' "$(wc -l <"$env_file" | tr -d ' ')" 1
printf 'export KEPT=1\n' >"$WORK/other"
CLAUDE_ENV_FILE="$WORK/other" bash "$HOOK"
check "another hook's line stays" "$(head -1 "$WORK/other")" 'export KEPT=1'
env -u CLAUDE_ENV_FILE bash "$HOOK"
check 'no file named: exits 0' "$?" 0
CLAUDE_ENV_FILE="$WORK/no/such/file" bash "$HOOK"
check 'a file it cannot write: exits 0' "$?" 0

printf '%d passed, %d failed\n' "$pass" "$fail"
((fail == 0))
