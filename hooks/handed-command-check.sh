#!/usr/bin/env bash
# handed-command-check.sh — Stop hook: a command block in the turn's closing message that holds a
# `<word>` placeholder or a scratch path sends the agent back once, since a command he runs carries
# no placeholder the session can fill (CLAUDE.md § Tools) and the scratchpad is no delivery location
# (§ Scratch files). claude-config D46. Also a quoted value holding an instruction ("paste", "fill
# in", an ellipsis) and a `git push` behind `!`, which the pre-push hook stops in the session (D86).
#
# It reads shell-labeled fences and unlabeled ones, where handed commands also land, and leaves
# heredoc bodies alone. A scratch path on a `!` line passes: it runs at once, in this session. A quoted `<word>` counts, since `ACCOUNT='<account>'` is the measured form,
# so a block that greps for `'<title>'` costs one extra turn: the re-entry carries
# `stop_hook_active: true`, on which this hook exits 0.
#
# FAILS OPEN, silently: no jq, no python, no closing message, or a sub-agent run all exit 0.
#
# Hook contract: stdin JSON {stop_hook_active, last_assistant_message?, agent_id?}; stdout JSON on
# block.

set -u

payload=$(cat)

command -v jq >/dev/null 2>&1 || exit 0
[[ -x /usr/bin/python3 ]] || exit 0

agent_id=$(jq -r '.agent_id // ""' <<<"$payload" 2>/dev/null) || exit 0
[[ -z "$agent_id" ]] || exit 0

active=$(jq -r '.stop_hook_active // false' <<<"$payload" 2>/dev/null) || exit 0
[[ "$active" != "true" ]] || exit 0

message=$(jq -r '.last_assistant_message // ""' <<<"$payload" 2>/dev/null) || exit 0
[[ "$message" == *'```'* || "$message" == *'~~~'* ]] || exit 0

lib="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib"

# In a function, since Bash 3.2 can fail to parse a heredoc inside `$( … )` (hook-syntax.test.mjs).
findings() {
  MESSAGE="$message" PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 - "$lib" <<'PY' 2>/dev/null
import os, re, sys
sys.path.insert(0, sys.argv[1])
from shell_segments import strip_heredocs

LANGS = {'bash', 'sh', 'shell', 'zsh', 'console', ''}
FENCE = re.compile(r'^(?P<ind> {0,3})(?P<f>`{3,}|~{3,})(?P<lang>[^\n`]*)\n(?P<body>.*?)^(?P=ind)(?P=f)[ \t]*$', re.M | re.S)
PLACEHOLDER = re.compile(r'(?:^|[^<\w])(<[A-Za-z][A-Za-z0-9_.-]*(?: [A-Za-z0-9_.-]+)*>)')
BANG_PUSH = re.compile(r'^\s*!\s*(?:\S+=\S*\s+)*(?:command\s+)?git(?:\s+-[Cc]\s+\S+)*\s+push\b')
INSTRUCTION = re.compile(r"'[^'\n]*(?:\bpaste\b|\bfill in\b|…)[^'\n]*'" r'|"[^"\n]*(?:\bpaste\b|\bfill in\b|…)[^"\n]*"', re.I)
# A prompt of `read` is the block reading the value, as the rule asks; behind `!` nobody can type it.
READ_PROMPT = re.compile(r'''\bread(?:\s+-\w+(?:\s+\d+)?)*?\s+-\w*p\s+(?:'[^'\n]*'|"[^"\n]*")''')
SCRATCH = re.compile(r'''[^\s'"=;&|()]*/claude-[^/\s]+/[^\s'"=;&|()]*/scratchpad[^\s'"=;&|()]*|[^\s'"=;&|()]*/(?:tmp|T)/tmp\.[A-Za-z0-9]+[^\s'"=;&|()]*''')

seen = []
def note(kind, what):
    if (kind, what) not in seen:
        seen.append((kind, what))

for m in FENCE.finditer(os.environ.get('MESSAGE', '')):
    lang = m.group('lang').strip().split(' ')[0].lower()
    # An unlabeled fence of four or more marks holds Markdown he reads or pastes, never a command.
    if lang not in LANGS or (not lang and len(m.group('f')) > 3):
        continue
    text, _ = strip_heredocs(m.group('body'))
    lines = text.split('\n')
    # `!` runs the block at once in this session, where a scratch path exists (D46).
    at_once = lines[0].lstrip().startswith('!')
    for line in lines:
        # An unlabeled block can be a tool's --help, whose lines start at an option.
        if not lang and line.lstrip().startswith('-'):
            continue
        for p in PLACEHOLDER.finditer(line):
            note('placeholder', p.group(1))
        if BANG_PUSH.match(line):
            note('bangpush', line.strip())
        bang = at_once or line.lstrip().startswith('!')
        for q in INSTRUCTION.finditer(line if bang else READ_PROMPT.sub('read', line)):
            note('instruction', q.group(0))
        if bang:
            continue
        for s in SCRATCH.findall(line):
            note('scratch', s)

for kind, what in seen:
    print(f'{kind}\t{what}')
PY
}

found=$(findings) || exit 0
[[ -n "$found" ]] || exit 0

places=$(awk -F'\t' '$1 == "placeholder" {printf "%s%s", (n++ ? ", " : ""), $2}' <<<"$found")
paths=$(awk -F'\t' '$1 == "scratch" {printf "%s%s", (n++ ? ", " : ""), $2}' <<<"$found")
pushes=$(awk -F'\t' '$1 == "bangpush" {printf "%s%s", (n++ ? ", " : ""), $2}' <<<"$found")
asks=$(awk -F'\t' '$1 == "instruction" {printf "%s%s", (n++ ? ", " : ""), $2}' <<<"$found")

reason="[handed-command] A command block in your closing message"
if [[ -n "$places" ]]; then
  reason+=" holds $places: look the value up and put it in the block; when only he can know it, have the block read it, for a terminal of his own, since a command run with ! gets no keyboard input, or its first line say where it comes from."
fi
if [[ -n "$paths" ]]; then
  reason+=" ${places:+It also }names a scratch path, $paths: copy what he needs to where he will look (~/.cache/<project>/, a vault note), or say in one line why the scratch path is right here."
fi
also=""
[[ -z "$places$paths" ]] || also="It also "
if [[ -n "$asks" ]]; then
  reason+=" ${also}holds an instruction where a value goes, $asks: look the value up and put it in, or have the block read it, for a terminal of his own, since a command run with ! gets no keyboard input."
  also="It also "
fi
if [[ -n "$pushes" ]]; then
  reason+=" ${also}runs a push behind \`!\`, $pushes, which runs it in this session, where the dotfiles' pre-push hook stops an agent session's push: hand it without \`!\`, for his own terminal."
fi
[[ -z "$places$paths$asks" ]] ||
  reason+=" A block that is not a command takes a label, such as \`http\` or \`json\`."
reason+=" Then finish."

jq -n --arg r "$reason" '{decision: "block", reason: $r}'
