#!/usr/bin/env bash
# Tests for ../rm-guard-gate.sh — feeds each command through the hook as a PreToolUse Bash
# payload and asserts the verdict from its exit code (0 = ALLOW, 2 = DENY). The first four
# DENY cases are the commands Claude Code's own check held 120 s.

set -uo pipefail

HOOK="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/rm-guard-gate.sh"
command -v jq >/dev/null || { echo "jq required" >&2; exit 2; }
WORK=$(mktemp -d) || exit 2
trap 'rm -rf "$WORK"' EXIT
export XDG_STATE_HOME="$WORK/state"

pass=0 fail=0
check() {
  local want="$1" cmd="$2"
  jq -nc --arg c "$cmd" '{tool_name:"Bash", tool_input:{command:$c}}' | bash "$HOOK" >/dev/null 2>&1
  local rc=$?
  local got=ALLOW; [ "$rc" -eq 2 ] && got=DENY
  if [ "$got" = "$want" ]; then
    ((++pass))
  else
    ((++fail)); printf 'FAIL  want=%-5s got=%-5s  %s\n' "$want" "$got" "$cmd"
  fi
}

check DENY 'command cd ~/Open/x || exit 1; L=/tmp/s/checks2; rm -f $L/*.log; bash $L/run.sh'
check DENY 'W=/tmp/tmp.A && for d in base a b; do rm -rf "$W/$d/node_modules" && echo "removed $d"; done'
check DENY 'O=$(cat /tmp/s/g7-out); rm -f $O/*.out; cd x'
check DENY 'W=/tmp/tmp.B; cd ~/Open/apodict && rm -f $W/*.harvest.json && node $W/coalesce.mjs'
check DENY 'rm -f ${O}/*.out'
check DENY 'command rm -f "$W"/a'
check DENY 'rm -rf -- $W/x'
check DENY 'rm -rf -- -odd $W/x'
check DENY "bash -c 'rm -rf \$S/x'"
check DENY 'echo $(rm -rf $S/x)'
check DENY $'bash <<\'EOF\'\nrm -rf $W/x\nEOF'

# ── a heredoc ends where bash ends it, so the commands after it are read ──
check DENY $'m="$(cat <<\'EOF\'\nsay "a # b"\nEOF\n)"; rm -rf $W/x'
check DENY $'m="$(cat <<EOF\nsay "a # b"\nEOF)"; rm -rf $W/x'
check DENY $'m="`cat <<\'EOF\'\nsay \'a\nEOF\n`"; rm -rf $W/x'
check DENY $'m=`cat <<\'EOF\'\nsay \'a\nEOF`; rm -rf $W/x'
check DENY $'m="$(cat <<< "a # b")"; rm -rf $W/x'
check DENY $'echo "a\nsee <<EOF there\n"\nrm -rf $W/x'
check DENY $'cat <<\\EOF\ndon\'t\nEOF\nrm -rf $W/x'
check DENY $'cat <<\'END X\'\ndon\'t\nEND X\nrm -rf $W/x'
check DENY $'cat <<A <<\'B\'\nit\'s\nA\n"b\nB\nrm -rf $W/x'
check DENY $'cat <<-EOF\n\tdon\'t\n\tEOF\nrm -rf $W/x'
check DENY $'cat <<EOF\ndon\'t\n EOF\nit\'s\nEOF\nrm -rf $W/x'
check DENY $'cat <<EOF\nx\n\tEOF\nit\'s\nEOF\nrm -rf $W/x'
check DENY $'cat <<EOF\nEOF2 it\'s\nEOF\nrm -rf $W/x'
check DENY $'cat <<EOF\nEOF) it\'s\nEOF\nrm -rf $W/x'
check DENY $'m="$(cat <<EOF\nit\'s 5" wide\nEOF)"; rm -rf $W/x'
check DENY $'cat <<<EOF\nrm -rf $W/x\nEOF'
check DENY $'cat <<A\nx\nA\ncat <<B\nx\nB\nrm -rf $W/x\nA'
check DENY $'cat <<EOF "x\ny"\ndon\'t\nEOF\nrm -rf $W/x'
check DENY $'cat <<EOF \\\n  -\ndon\'t\nEOF\nrm -rf $W/x'
check DENY $'x=$(cat <<EOF)\nrm -rf $W/x\nEOF'
check DENY $'echo $((1<<n))\nrm -rf $W/x'

# ── a body is code only for a shell, inside a string too ──
check DENY $'m="$(bash <<\'EOF\'\nrm -rf $W/x\nEOF\n)"'
check DENY $'m="$(cat <<\'EOF\' | bash\nrm -rf $W/x\nEOF\n)"'
check DENY $'bash \\\n  <<\'EOF\'\nrm -rf $W/x\nEOF'
check DENY $'cat <<A; bash <<B\na\nA\nrm -rf $W/x\nB'
check ALLOW $'m="$(cat <<\'EOF\'\nrm -rf $W/x\nEOF\n)"'
check ALLOW $'m="$(cat <<\'EOF\'\nsay "a"; rm -rf $W/x\nEOF\n)"; echo "$m"'
check ALLOW $'m="`cat <<\'EOF\'\nrm -rf $W/x\nEOF\n`"'
check ALLOW $'cat <<A <<\'B\'\na\nA\nrm -rf $W/x\nB'
check ALLOW $'cat <<\\EOF\nrm -rf $W/x\nEOF'
check ALLOW $'cat > a.sh <<\'A\'\nls\nA\ncat > n.md <<\'B\'\nrm -rf $W/x\nB\nbash a.sh'
check DENY 'printf "%s\n" a | xargs rm -f $W/z'
check DENY 'sudo rm -rf $TMPDIR/x'
check DENY 'nice -n 5 rm -rf $TMPDIR/x'

# a substitution inside a double-quoted string has quotes of its own, so it hides nothing after it
check DENY 'echo "$(echo "a # b")"; rm -rf "$W"/x'
check DENY 'echo "`echo "a # b"`"; rm -rf "$W"/x'
check DENY 'echo "$(echo "a # b"; rm -rf "$W"/x)"'
check ALLOW 'echo "$(echo "a # b; rm -rf $W/x")"'

# a redirection inside an unquoted substitution is the substitution's, and the word goes on past it
check DENY 'rm -rf $(cat f 2>/dev/null) $W/x'
check DENY 'rm -rf a$((1<2)) $W/x'
check DENY 'rm -rf $W/x 2>/dev/null'
check DENY $'x="$(ls  # see a)\nrm -rf $W/x\n)"'

check ALLOW 'rm -f "${L:?}"/*.log'
check ALLOW 'rm -rf "${W:?}/$d/node_modules"'
check ALLOW 'rm -rf "$WORK"'
check ALLOW 'WORK=$(mktemp -d) && echo hi > "$WORK/a" && rm -rf "$WORK"'
check ALLOW 'rm -f ./x /tmp/y'
check ALLOW 'rm -rf "$HOME/.cache/x"'
check ALLOW 'echo "rm -rf $W/x"'
check ALLOW 'git rm $W/x'
check ALLOW $'cat <<\'EOF\' > note.md\nrm -rf $W/x\nEOF'
check ALLOW 'ls $W/x'

jq -nc '{tool_name:"Edit", tool_input:{file_path:"x"}}' | bash "$HOOK" >/dev/null 2>&1
if [ $? -eq 0 ]; then ((++pass)); else ((++fail)); echo 'FAIL  another tool passes'; fi
printf 'not json' | bash "$HOOK" >/dev/null 2>&1
if [ $? -eq 0 ]; then ((++pass)); else ((++fail)); echo 'FAIL  a malformed payload passes'; fi

msg=$(jq -nc --arg c 'rm -f $L/*.log' '{tool_name:"Bash", tool_input:{command:$c}}' | bash "$HOOK" 2>&1 >/dev/null)
want='Spell it "${L:?}"/*.log'
if [[ "$msg" == *"$want"* ]]; then ((++pass)); else ((++fail)); printf 'FAIL  the message names the fix: %s\n' "$msg"; fi

printf '%d passed, %d failed\n' "$pass" "$fail"
((fail == 0))
