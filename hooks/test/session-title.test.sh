#!/usr/bin/env bash
# Tests for ../session-title.sh (SessionStart): each case is a hook input; the verdict is the title
# the hook sets, or that it sets none.
#
# Exit non-zero on any failure. No framework: the repo has none.

set -uo pipefail

HOOK="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/session-title.sh"
command -v jq >/dev/null || { echo "jq required" >&2; exit 2; }

pass=0 fail=0
ok()  { ((++pass)); }
bad() { ((++fail)); printf 'FAIL  %s\n' "$1"; }

run() { out=$(printf '%s' "$1" | bash "$HOOK" 2>&1); rc=$?; }
titled() {
  run "$2"
  [[ $rc -eq 0 && "$(jq -r '.hookSpecificOutput | select(.hookEventName == "SessionStart") | .sessionTitle' <<<"$out" 2>/dev/null)" == "$3" ]] &&
    ok || bad "$1 must be titled $3 (rc=$rc out=$out)"
}
silent() { run "$2"; [[ $rc -eq 0 && -z "$out" ]] && ok || bad "$1 must set no title (rc=$rc out=$out)"; }

titled 'a new session'                 '{"source":"startup","cwd":"/home/u/Open/vault-storage"}' vault-storage
titled 'a session with a null title'   '{"source":"startup","cwd":"/home/u/Open/deep6","session_title":null}' deep6
titled 'a resumed session with none'   '{"source":"resume","cwd":"/home/u/Open/deep6"}' deep6
titled 'a folder with a space'         '{"source":"startup","cwd":"/home/u/my work"}' 'my work'
titled 'a folder named in quotes'      '{"source":"startup","cwd":"/home/u/a\"b"}' 'a"b'
titled 'a path with a closing slash'   '{"source":"startup","cwd":"/home/u/Open/deep6/"}' deep6
silent 'a session the person named'    '{"source":"resume","cwd":"/home/u/Open/deep6","session_title":"release week"}'
silent 'a session at the root'         '{"source":"startup","cwd":"/"}'
silent 'an input with no folder'       '{"source":"startup"}'
silent 'an unreadable input'           'not json'
silent 'an empty input'                ''

echo "session-title: $pass passed, $fail failed"
((fail == 0))
