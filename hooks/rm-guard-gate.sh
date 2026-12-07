#!/bin/bash
# rm-guard-gate.sh — PreToolUse hook for Bash: refuses an `rm` whose path starts with an
# unguarded variable and names the `"${VAR:?}"/…` spelling (CLAUDE.md § Scratch files).
# Claude Code's own check holds such a command 120 s on a permission prompt nobody answers,
# then refuses it, for 16 of 844 since 2026-09-01 by no visible pattern (reflect 2026-12-07,
# P1). `$HOME` passes: a shell without it is not a setup we support.
#
# Contract: stdin JSON {tool_name, tool_input:{command}}; exit 2 blocks, stderr shown.
# Fails open on a malformed payload, or without jq or /usr/bin/python3.

payload=$(cat)
command -v jq >/dev/null 2>&1 || exit 0
[[ $(jq -r '.tool_name // ""' <<<"$payload" 2>/dev/null) == Bash ]] || exit 0
cmd=$(jq -r '.tool_input.command // ""' <<<"$payload" 2>/dev/null)
[[ "$cmd" == *rm* && "$cmd" == *'$'* ]] || exit 0
lib="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib"
[[ -x /usr/bin/python3 && -f "$lib/shell_segments.py" ]] || exit 0

# Prints "<operand>\037<name>\037<rest>" for the first unguarded path, nothing otherwise.
# The heredoc sits in a function: Bash 3.2 can fail to parse one directly inside `$( … )`.
first_unguarded() {
  CMD="$cmd" PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 - "$lib" <<'PY' 2>/dev/null
import os, re, sys
sys.path.insert(0, sys.argv[1])
from shell_segments import parse_heredocs, heredoc_runs, segments, run_tokens, substitutions, SHELLS, DEPTH

LEAD = re.compile(r'\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))(/.*)', re.S)

def operands(args):
    ended = False
    for a in args:
        if not ended and a == '--':
            ended = True
        elif ended or not a.startswith('-'):
            yield a

def find(cmd, depth=0):
    if depth > DEPTH:
        return None
    text, bodies = parse_heredocs(cmd)
    nested = substitutions(text)
    for prefix, body, quoted, rest in bodies:
        if heredoc_runs(prefix, rest, text):
            nested.append(body)
        if not quoted:
            nested += substitutions(body, quotes=False)
    for seg in segments(text):
        toks = run_tokens(seg)
        if not toks:
            continue
        name = os.path.basename(toks[0])
        if name == 'rm':
            for a in operands(toks[1:]):
                m = LEAD.fullmatch(a)
                var = m and (m.group(1) or m.group(2))
                if var and var != 'HOME':
                    return a, var, m.group(3)
        elif name in SHELLS:
            nested += [a for a in toks[1:] if not a.startswith('-')]
    for n in nested:
        hit = find(n, depth + 1)
        if hit:
            return hit
    return None

hit = find(os.environ.get('CMD', ''))
if hit:
    sys.stdout.write('\037'.join(hit))
PY
}

deny() {
  cat >&2 <<EOF
BLOCKED by ~/.claude/hooks/rm-guard-gate.sh:
\`rm\` path \`$1\` starts with an unguarded variable.
Spell it "\${$2:?}"$3 (CLAUDE.md § Scratch files):
an unset $2 would turn it into $3.
EOF
  exit 2
}

hit=$(first_unguarded)
[[ -z "$hit" ]] && exit 0
IFS=$'\037' read -r path name rest <<<"$hit"
deny "$path" "$name" "$rest"
