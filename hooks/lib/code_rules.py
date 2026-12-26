"""The code rules a program can check: `code-rules-gate.sh` refuses an Edit or a
Write that introduces one, with the rule and its reason. A new checkable rule joins RULES, never
the global CLAUDE.md, so a session pays for its wording only when it breaks it.

An allow comment is an exception a person approves: one the edit adds makes the gate answer `ask`,
which Claude Code turns into a permission prompt (in auto mode too, and a refusal under
`claude -p`), and one already in the file stays approved. A rule with `agent_allows` leaves the
exception to the agent, so its comment passes with no prompt. A `shipped` rule guards what users run on
machines we don't know, so a file outside every repository, such as a scratch script, is not read
for it."""

import json
import os
import re
import sys
from collections import Counter

JS = {'.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx'}
PY = {'.py'}

# Bidirectional controls, zero-width characters, the byte-order mark, and tag characters, by code
# point: this file holds none of them.
BOM = chr(0xFEFF)
HIDDEN = ''.join(f'{chr(first)}-{chr(last)}' for first, last in (
    (0x061C, 0x061C), (0x200B, 0x200F), (0x202A, 0x202E), (0x2060, 0x2060), (0x2066, 0x2069),
    (0xFEFF, 0xFEFF), (0xE0000, 0xE007F)))
UNSEEN = re.compile(f'[{chr(0)}{HIDDEN}]')

RULES = [
    {
        'id': 'split-lf',
        'shipped': True,
        'applies': lambda ext: ext in JS | PY,
        'pattern': re.compile(r"""\.split\(\s*(?:'\\n'|"\\n"|`\\n`|/\\n/)\s*\)"""),
        'rule': "split text into lines on /\\r?\\n/, or with a utility that reads both endings "
                "(Python's re.split(r'\\r?\\n', text) or str.splitlines(), Node's readline). "
                "str.splitlines() also splits at a lone \\r, a form feed, and U+2028 and U+2029, "
                "so it cuts a JSONL record whose string holds one. The rule is for cross-platform "
                "code, which users run where we can't know; a file outside a repository passes",
        'why': "a file written or checked out on Windows ends its lines in CRLF, and a split on "
               "'\\n' leaves a \\r on each line, so a test such as line === '---' fails. "
               "A lone \\r was classic Mac OS's separator and is no longer written. Text that is a "
               "bash command or a bash script's output may keep '\\n', since bash runs on "
               "Unix-like systems only",
    },
    {
        'id': 'lookbehind',
        'applies': lambda ext: ext in JS | PY,
        'pattern': re.compile(r'\(\?<[=!]'),
        'agent_allows': True,
        'rule': 'no regex lookbehind, (?<= or (?<!: state the condition another way, with the u '
                'flag (a surrogate pair is one code point there), a consuming match the '
                'replacement puts back, or a check in code. On input we control, where its time is '
                'known to be bounded, keep it and mark the line `code-rules: allow lookbehind`',
        'why': "a lookbehind's time is bad and unpredictable on input we don't control, which "
               'opens it to ReDoS. It also fails older engines: Safari before 16.4 cannot parse '
               'one, so the whole module fails to load',
    },
    {
        'id': 'bare-symbol',
        'applies': lambda ext: ext in JS,
        # Only a direct export is seen here; the rule covers every way a symbol leaves its module.
        'pattern': re.compile(
            r'^\s*export\s+(?:default|(?:const|let)\s+[\w$]+\s*(?::[^=]*)?=)\s*Symbol\('),
        'rule': "a symbol that leaves its module is Symbol.for(), never Symbol(), keyed under the "
                "project's own prefix (its AGENTS.md names it); one used only inside its module "
                "may be a plain Symbol()",
        'why': "a well-known name is a protocol without a dependency: another library can produce "
               "or recognize the package's markers by defining the same symbol, where a Symbol() "
               "marker can only be imported",
    },
    {
        'id': 'raw-nul',
        'applies': lambda ext: True,
        'unseen': True,
        'pattern': re.compile('\x00'),
        'rule': "no raw NUL byte in a text file: write the two-character escape ('\\0' or '\\t' "
                "for a compound key's separator) in source",
        'why': 'one raw NUL makes git classify the file binary, so its diff becomes unreviewable '
               '("Binary files differ")',
    },
    {
        'id': 'hidden-char',
        'applies': lambda ext: True,
        'unseen': True,
        'pattern': re.compile(f'[{HIDDEN}]'),
        'rule': 'no raw invisible character in a text file: a bidirectional control, a zero-width '
                'character, a tag character, or a byte-order mark past the first character. Build '
                'it from its code point, as String.fromCodePoint(0x202E) or chr(0x202E), and name '
                'it U+202E in prose',
        'why': 'it can show a reader other text than a program runs, and a review cannot see it. A '
               'backslash-u escape in a tool call can arrive as the character itself',
    },
]


EOL = re.compile(r'\r?\n')


def is_allowed(rule, line):
    return f"code-rules: allow {rule['id']}" in line


def tally(rule, text):
    plain, allowed = 0, []
    for line in EOL.split(text):
        n = len(rule['pattern'].findall(line))
        if not n:
            continue
        if is_allowed(rule, line):
            allowed.append(line.strip())
        else:
            plain += n
    return plain, allowed


def in_repository(path):
    at = os.path.dirname(os.path.realpath(path))
    while not os.path.exists(os.path.join(at, '.git')):
        up = os.path.dirname(at)
        if up == at:
            return False
        at = up
    return True


def verdicts(path, old, new):
    ext = os.path.splitext(path)[1].lower()
    refused, asked = [], []
    held = [r for r in RULES if r['applies'](ext)]
    if any(r.get('shipped') for r in held) and not in_repository(path):
        held = [r for r in held if not r.get('shipped')]
    for rule in held:
        old_plain, old_allowed = tally(rule, old)
        new_plain, new_allowed = tally(rule, new)
        if new_plain > old_plain:
            refused.append(rule)
        added = list((Counter(new_allowed) - Counter(old_allowed)).elements())
        if added and not rule.get('agent_allows'):
            asked.append((rule, added))
    return refused, asked


def shown(text):
    return UNSEEN.sub(lambda hit: f'<U+{ord(hit[0]):04X}>', text)


def places(rule, old, new):
    kept = Counter(EOL.split(old))
    found = []
    for number, line in enumerate(EOL.split(new), 1):
        hit = rule['pattern'].search(line)
        if not hit or is_allowed(rule, line):
            continue
        if kept[line]:
            kept[line] -= 1
            continue
        around = line[max(0, hit.start() - 40):hit.end() + 40]
        found.append(f'  in the new text, line {number}: {shown(around)}')
    rest = len(found) - 5
    return found[:5] + ([f'  and {rest} more'] if rest > 0 else [])


def texts(tool, ti):
    if tool == 'Edit':
        return ti.get('old_string') or '', ti.get('new_string') or ''
    if tool != 'Write':
        return None
    try:
        with open(ti.get('file_path') or '', encoding='utf-8-sig', errors='replace') as f:
            old = f.read()
    except OSError:
        old = ''
    return old, (ti.get('content') or '').removeprefix(BOM)


def main():
    payload = json.load(sys.stdin)
    ti = payload.get('tool_input') or {}
    pair = texts(payload.get('tool_name'), ti)
    if pair is None:
        return 0
    path = ti.get('file_path') or ''
    refused, asked = verdicts(path, *pair)
    if refused:
        lines = [f'code-rules: this edit to {path} adds what a house rule forbids:']
        for r in refused:
            lines.append(f"- {r['id']}: {r['rule']}. Why: {r['why']}.")
            if r.get('unseen'):
                lines += places(r, *pair)
        lines.append('Rewrite it.')
        if not all(r.get('agent_allows') for r in refused):
            lines[-1] += (' A line that is a real exception takes the comment '
                          '`code-rules: allow <id>`, and the gate then asks Eugene to approve the edit.')
        print('\n'.join(lines), file=sys.stderr)
        return 2
    if asked:
        lines = [f'code-rules: this edit to {path} adds an exception to a house rule:']
        lines += [f"- {r['id']} ({r['rule']}): {shown(line)}"
                  for r, added in asked for line in added]
        reason = '\n'.join(lines + ['Approve to keep it; deny to have it rewritten.'])
        print(json.dumps({'hookSpecificOutput': {
            'hookEventName': 'PreToolUse',
            'permissionDecision': 'ask',
            'permissionDecisionReason': reason,
        }}))
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception:
        sys.exit(0)
