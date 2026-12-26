#!/usr/bin/env bash
# Tests for ../code-rules-gate.sh (PreToolUse): each case is an Edit or a Write; the
# verdict is whether the gate refuses it, and for which rule.
#
# Exit non-zero on any failure. No framework: the repo has none.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOOK="$HERE/code-rules-gate.sh"
command -v jq >/dev/null || { echo "jq required" >&2; exit 2; }

# a repository, since a rule on code we ship passes a file outside one
W=$(mktemp -d)
S=$(mktemp -d)
trap 'command rm -rf "${W:?}" "${S:?}"' EXIT
git init -q "$W"
mkdir -p "$W/src/lib"

pass=0 fail=0
ok()  { ((++pass)); }
bad() { ((++fail)); printf 'FAIL  %s\n' "$1"; }

run_json() { out=$(printf '%s' "$1" | bash "$HOOK" 2>"$W/err"); rc=$?; err=$(<"$W/err"); }
write() { run_json "$(jq -nc --arg p "$1" --arg c "$2" '{tool_name: "Write", tool_input: {file_path: $p, content: $c}}')"; }
edit()  { run_json "$(jq -nc --arg p "$1" --arg o "$2" --arg n "$3" '{tool_name: "Edit", tool_input: {file_path: $p, old_string: $o, new_string: $n}}')"; }
refused() { [[ $rc -eq 2 && "$err" == *"- $2:"* && "$err" == *'Why:'* && -z "$out" ]] && ok || bad "$1 must be refused for $2 (rc=$rc err=$err out=$out)"; }
allowed() { [[ $rc -eq 0 && -z "$err" && -z "$out" ]] && ok || bad "$1 must pass (rc=$rc err=$err out=$out)"; }
asks() {
  local d r
  d=$(jq -r '.hookSpecificOutput.permissionDecision // ""' <<<"$out" 2>/dev/null)
  r=$(jq -r '.hookSpecificOutput.permissionDecisionReason // ""' <<<"$out" 2>/dev/null)
  [[ $rc -eq 0 && -z "$err" && "$d" == ask && "$r" == *"- $2 ("* ]] && ok || bad "$1 must ask for $2 (rc=$rc err=$err out=$out)"
}

# ── split-lf ──
write "$W/a.mjs" "const lines = text.split('\n');";           refused 'a JS split on a quoted LF' split-lf
write "$W/a.mjs" 'const lines = text.split("\n");';           refused 'a double-quoted LF' split-lf
write "$W/a.mjs" 'const lines = text.split(/\n/);';           refused 'a regex LF' split-lf
write "$W/a.mjs" 'const lines = text.split(`\n`);';           refused 'a template LF' split-lf
write "$W/a.ts"  "const lines = text.split( '\n' );";         refused 'a TS split with spaces' split-lf
write "$W/a.py"  "lines = text.split('\n')";                  refused 'a Python split' split-lf
write "$W/a.mjs" 'const lines = text.split(/\r?\n/);';        allowed 'a split on CRLF or LF'
write "$W/a.py"  'lines = text.splitlines()';                 allowed "Python's splitlines"
write "$W/a.py"  "lines = re.split(r'\r?\n', text)";          allowed "Python's re.split on CRLF or LF"
write "$W/a.sh"  'jq -Rsc '"'"'split("\n")'"'";                allowed 'a shell script'
write "$W/a.md"  "Never \`text.split('\n')\`.";               allowed 'a Markdown file'
write "$W/a.mjs" "text.split('\n'); // code-rules: allow lookbehind"; refused 'an allow comment for another rule' split-lf

# ── split-lf holds in a repository alone: code outside one reaches no user ──
write "$W/src/lib/a.mjs" "text.split('\n');"; refused 'a split deep in a repository' split-lf
write "$W/src/new/a.mjs" "text.split('\n');"; refused 'a split in a folder the Write makes' split-lf
write "$S/a.mjs" "text.split('\n');";         allowed 'a split in a scratch script'
write "$S/a.py" "text.split('\n')";           allowed 'a split in a scratch Python script'
write "$S/a.mjs" 'const re = /(?<=a)b/;';     refused 'another rule in a scratch script' lookbehind
git -C "$W" -c user.name=t -c user.email=t@t commit -q --allow-empty -m zero
git -C "$W" worktree add -q --detach "$S/tree"
write "$S/tree/a.mjs" "text.split('\n');";    refused 'a split in a worktree under a temp folder' split-lf

# ── an allow comment is his to approve ──
write "$W/a.mjs" "text.split('\n'); // code-rules: allow split-lf"; asks 'a new line with the allow comment' split-lf
[[ "$(jq -r '.hookSpecificOutput.permissionDecisionReason' <<<"$out")" == *"text.split('\n'); // code-rules: allow split-lf"* ]] && ok || bad "the prompt shows the line (out=$out)"
edit "$W/h.mjs" "a(); // code-rules: allow bare-symbol" "a(); b(); // code-rules: allow split-lf"; allowed 'an allow comment on a line with no break'
edit "$W/h.mjs" "x = s.split('\n'); // code-rules: allow split-lf
y = 1;" "x = s.split('\n'); // code-rules: allow split-lf
y = 2;";                                                                     allowed 'an Edit keeping an approved allow comment'
printf "export const k = Symbol('m'); // code-rules: allow bare-symbol\n" > "$W/i.mjs"
write "$W/i.mjs" "export const k = Symbol('m'); // code-rules: allow bare-symbol
const a = 1;";                                                               allowed 'a Write keeping the file'"'"'s approved comment'
write "$W/i.mjs" "export const k = Symbol('m'); // code-rules: allow bare-symbol
export const j = Symbol('n'); // code-rules: allow bare-symbol";             asks 'a Write adding a second allow comment' bare-symbol
write "$W/j.mjs" "x = s.split('\n'); y = /(?<=a)b/; // code-rules: allow split-lf"; refused 'an allowed line that also breaks another rule' lookbehind
c="x = s.split('\n'); z = '$(printf '\342\200\250')'; // code-rules: allow split-lf"
write "$W/k.mjs" "$c"; asks 'a U+2028 between a break and its allow comment keeps them on one line' split-lf

# ── only what the edit adds ──
edit "$W/b.mjs" 'const a = 1;' "const lines = text.split('\n');";             refused 'an Edit that adds a split' split-lf
edit "$W/b.mjs" "lines = text.split('\n'); a = 1;" "lines = text.split('\n'); a = 2;"; allowed 'an Edit whose old text holds the same split'
edit "$W/b.mjs" "lines = text.split('\n');" "lines = text.split(/\r?\n/);";   allowed 'an Edit that fixes a split'
printf "const a = text.split('\\\\n');\n" > "$W/c.mjs"
printf "const a = text.split('\\\\n');\n" | grep -q "split('\\\\n')" && ok || bad 'the fixture holds a split'
write "$W/c.mjs" "const a = text.split('\n');
const b = 2;";                                                               allowed 'a Write that keeps the file'"'"'s one split'
write "$W/c.mjs" "const a = text.split('\n');
const b = text.split('\n');";                                                refused 'a Write that adds a second split' split-lf

# ── lookbehind ──
write "$W/d.js" 'const re = /(?<=a)b/;';                       refused 'a positive lookbehind' lookbehind
write "$W/d.js" 'const re = /(?<!a)b/u;';                      refused 'a negative lookbehind' lookbehind
write "$W/d.py" "re.compile(r'(?<=a)b')";                      refused 'a Python lookbehind' lookbehind
[[ "$err" == *'input we control'* && "$err" == *'code-rules: allow lookbehind'* && "$err" != *'asks Eugene'* ]] && ok || bad "the message says when a lookbehind is fine, with no approval (err=$err)"
write "$W/d.js" 'const re = /(?<=a)b/; // code-rules: allow lookbehind'; allowed 'a lookbehind the agent marks as bounded'
write "$W/d.js" "const re = /(?<=a)b/, l = s.split('\n'); // code-rules: allow lookbehind"; refused 'a marked lookbehind beside another break' split-lf
[[ "$err" == *'asks Eugene'* ]] && ok || bad "another rule's exception still asks (err=$err)"
write "$W/d.js" 'const re = /(?<name>a)b/;';                   allowed 'a named group'
write "$W/d.js" 'const re = /(?=a)b(?!c)/;';                   allowed 'a lookahead'

# ── bare-symbol ──
write "$W/e.mjs" "export const k = Symbol('x');";              refused 'an exported Symbol()' bare-symbol
write "$W/e.mjs" "export const k = Symbol();";                 refused 'an exported empty Symbol()' bare-symbol
write "$W/e.ts"  "export const k: unique symbol = Symbol('x');"; refused 'an exported typed Symbol()' bare-symbol
write "$W/e.mjs" "export default Symbol('x');";                refused 'a Symbol() exported as the default' bare-symbol
write "$W/e.mjs" "const k = Symbol('x');";                     allowed 'a Symbol() its module keeps'
write "$W/e.mjs" "export const f = () => { const k = Symbol(); return o => o[k]; };"; allowed 'a Symbol() inside an exported function'
write "$W/e.mjs" "export const k = Symbol.for('pkg.x');";      allowed 'an exported Symbol.for'
write "$W/e.mjs" 'for (const x of o[Symbol.iterator]()) {}';   allowed 'a well-known symbol'
write "$W/e.mjs" "export const k = obj.Symbol('x');";          allowed 'a method named Symbol'
write "$W/e.py"  "k = Symbol('x')";                            allowed 'Symbol in Python'

# ── raw-nul ──
run_json '{"tool_name":"Write","tool_input":{"file_path":"/nowhere/f.md","content":"a\u0000b"}}'
refused 'a raw NUL in Markdown' raw-nul
write "$W/f.mjs" "const SEP = '\\\\0';";                       allowed 'the escape written as text'

# ── hidden-char ──
# Each is spelled in octal, since macOS's bash 3.2 reads no \u in printf.
raw() { printf "$1"; }
while read -r name bytes; do
  write "$W/l.md" "a$(raw "$bytes")b";                         refused "a raw $name" hidden-char
  [[ "$err" == *"line 1: a<$name>b"* ]] && ok || bad "the message places $name (err=$err)"
done <<'EOF'
U+061C \330\234
U+200B \342\200\213
U+200C \342\200\214
U+200D \342\200\215
U+200E \342\200\216
U+200F \342\200\217
U+202A \342\200\252
U+202E \342\200\256
U+2060 \342\201\240
U+2066 \342\201\246
U+2069 \342\201\251
U+FEFF \357\273\277
U+E0000 \363\240\200\200
U+E0041 \363\240\201\201
U+E007F \363\240\201\277
EOF
while read -r name bytes; do
  write "$W/l.md" "a$(raw "$bytes")b";                         allowed "the neighbor $name"
done <<'EOF'
U+061B \330\233
U+200A \342\200\212
U+2010 \342\200\220
U+2029 \342\200\251
U+202F \342\200\257
U+2061 \342\201\241
U+2065 \342\201\245
U+206A \342\201\252
U+FE0F \357\270\217
U+E0080 \363\240\202\200
EOF
write "$W/l.mjs" 'const RLO = String.fromCodePoint(0x202e), re = /\u{202e}/u;'; allowed 'a character named by its code point or an escape'
B='\'
run_json '{"tool_name":"Write","tool_input":{"file_path":"/nowhere/l.sql","content":"-- a '"$B"'u202e b"}}'
refused 'an escape the tool call itself decodes' hidden-char
run_json '{"tool_name":"Write","tool_input":{"file_path":"/nowhere/l.sql","content":"-- a '"$B"'udb40'"$B"'udc41 b"}}'
refused 'a tag character sent as a surrogate pair' hidden-char

BOM=$(raw '\357\273\277') RLO=$(raw '\342\200\256')
write "$W/m.csv" "${BOM}a,b";                                  allowed 'a byte-order mark as the first character of a file'
write "$W/m.csv" "${BOM}${BOM}a,b";                            refused 'a second byte-order mark' hidden-char
printf 'a,b' > "$W/n.csv"
write "$W/n.csv" "${BOM}a,b";                                  allowed 'a Write that gives a file its byte-order mark'
printf '\357\273\277a,b' > "$W/n.csv"
write "$W/n.csv" "a${BOM},b";                                  refused 'a Write that moves the mark past the first character' hidden-char
edit "$W/n.csv" 'a,b' "a${BOM},b";                             refused 'an Edit that adds a byte-order mark' hidden-char
edit "$W/n.csv" "${BOM}a" "${BOM}c";                           allowed 'an Edit that keeps one'

edit "$W/o.md" "a${RLO}b" "a${RLO}c";                          allowed 'an Edit whose old text holds the same character'
edit "$W/o.md" "a${RLO}b" 'ab';                                allowed 'an Edit that removes one'
printf 'one\342\200\256\ntwo\n' > "$W/p.md"
write "$W/p.md" "one${RLO}
two
thr${RLO}ee";                                                  refused 'a Write that adds a second one' hidden-char
[[ "$err" == *'line 3: thr<U+202E>ee'* && "$err" != *'line 1:'* ]] && ok || bad "only the added line is placed (err=$err)"
write "$W/q.md" "$(for i in 1 2 3 4 5 6 7; do printf '%s\342\200\256\n' "$i"; done)"
[[ "$err" == *'line 5: 5<U+202E>'* && "$err" != *'line 6:'* && "$err" == *'and 2 more'* ]] && ok || bad "a long list is cut, and says so (err=$err)"
write "$W/q.md" "$(printf '%0500d' 0)${RLO}$(printf '%0500d' 0)"
[[ "$err" == *'0<U+202E>0'* && "$err" != *"$(printf '%050d' 0)"* ]] && ok || bad "a long line is cut on both sides of the character (err=$err)"
write "$W/q.md" "x${RLO}y <!-- code-rules: allow hidden-char -->
z${RLO}"
[[ "$err" == *'line 2: z<U+202E>'* && "$err" != *'line 1:'* ]] && ok || bad "an allowed line is not placed (err=$err)"
write "$W/r.md" "x${RLO}y <!-- code-rules: allow hidden-char -->"; asks 'a line with the allow comment' hidden-char
[[ "$(jq -r '.hookSpecificOutput.permissionDecisionReason' <<<"$out")" == *'x<U+202E>y'* ]] && ok || bad "the prompt shows the character by name (out=$out)"
run_json '{"tool_name":"Write","tool_input":{"file_path":"/nowhere/s.md","content":"a\nb\u0000c"}}'
[[ "$err" == *'line 2: b<U+0000>c'* ]] && ok || bad "a raw NUL is placed too (err=$err)"

# ── the message ──
write "$W/g.mjs" "export const k = Symbol('x'); const l = s.split('\n');"
[[ "$err" == *'- split-lf:'* && "$err" == *'- bare-symbol:'* && "$err" == *"$W/g.mjs"* ]] && ok || bad "both rules and the path are named (err=$err)"

# ── fails open ──
run_json 'not json';                                                          allowed 'unreadable input'
run_json '{"tool_name":"Bash","tool_input":{"command":"x.split(\"\\n\")"}}'; allowed 'another tool'
run_json '{"tool_name":"Write"}';                                             allowed 'a Write with no input'

echo "code-rules-gate: $pass passed, $fail failed"
((fail == 0))
