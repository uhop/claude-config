#!/usr/bin/env bash
# Tests for ../pc-lease-gate.sh (PreToolUse, Bash): it reads a repository's lease and blocks a
# write-shaped command into a checkout another holder leases; it never claims, renews, or releases,
# since the Program Clerk plugin owns those. A local server stands in for the
# API, answering every lease lookup with the holder the case names; nothing here reaches Program Clerk.
#
# Exit non-zero on any failure. No framework: the repo has none.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GATE="$HERE/pc-lease-gate.sh"
command -v jq >/dev/null || { echo "jq required" >&2; exit 2; }
command -v node >/dev/null || { echo "node required" >&2; exit 2; }

pass=0 fail=0
ok()   { ((++pass)); }
bad()  { ((++fail)); printf 'FAIL  %s\n' "$1"; }

work=$(mktemp -d)
export XDG_CACHE_HOME="$work/cache" XDG_STATE_HOME="$work/state" PROGRAM_CLERK_KEY=pck PC_RETRY_DELAYS='0.05 0.05'
# run <payload-json> [env...]; sets rc, out (stdout), err (stderr)
run() {
  local payload="$1"; shift
  out=$(printf '%s' "$payload" | env "$@" bash "$GATE" 2>"$work/err"); rc=$?
  err=$(<"$work/err")
}
bash_payload() { jq -nc --arg cmd "$1" --arg c "$2" --arg s "$3" '{tool_name:"Bash",tool_input:{command:$cmd},session_id:$s,cwd:$c}'; }

W="$work/held"
git init -q "$W" && git -C "$W" remote add origin git@github.com:uhop/zz-lease-hook-test.git
git -C "$W" -c user.email=t@t -c user.name=t commit -q --allow-empty -m init
RES="repo:github.com/uhop/zz-lease-hook-test"
S1=aaaa1111beef; S2=bbbb2222beef
ME1="$(hostname -s)/${S1:0:8}"

# The server: every lookup of $RES answers the holder in $work/holder ("<holder>\t<kind>"), one of this
# host's lease the hold in $work/host ("<holder>\t<note>"), other resources nothing; a status in
# $work/status, when present, answers every request instead.
cat >"$work/server.mjs" <<'JS'
import http from 'node:http';
import {existsSync, readFileSync, appendFileSync, writeFileSync} from 'node:fs';
const [dir, res, host] = process.argv.slice(2);
const read = name => (existsSync(`${dir}/${name}`) ? readFileSync(`${dir}/${name}`, 'utf8') : '').replace(/\r?\n$/, '').split('\t');
const server = http.createServer((req, out) => {
  req.resume();
  req.on('end', () => {
    appendFileSync(`${dir}/requests`, `${req.method} ${req.url}\n`);
    writeFileSync(`${dir}/auth`, req.headers.authorization ?? '');
    const status = existsSync(`${dir}/status`) ? Number(readFileSync(`${dir}/status`, 'utf8')) : 200;
    if (status !== 200) {
      out.writeHead(status, {'content-type': 'application/json'});
      return out.end('{"code":"tooManyRequests"}');
    }
    const url = new URL(req.url, 'http://x');
    const asked = url.pathname === '/leases' ? url.searchParams.get('resource') : null;
    const [holder, kind] = read('holder');
    const [busy, attestation] = read('host');
    const items = asked === res && holder ? [{resource: res, holder, holderKind: kind}]
      : asked === host && busy
        ? [{resource: host, holder: busy, holderKind: 'agent', attestation, expiresAt: '2026-12-29T06:12:26.100Z'}]
        : [];
    out.writeHead(200, {'content-type': 'application/json'});
    out.end(JSON.stringify({count: items.length, items}));
  });
});
server.listen(0, '127.0.0.1', () => process.stdout.write(`${server.address().port}\n`));
JS
printf '%s\tagent\n' "$ME1" >"$work/holder"
HOST="host:$(hostname -s)"
node "$work/server.mjs" "$work" "$RES" "$HOST" >"$work/port" 2>/dev/null &
server=$!
for _ in $(seq 50); do [[ -s $work/port ]] && break; sleep 0.1; done
export PROGRAM_CLERK_URL="http://127.0.0.1:$(cat "$work/port")"
fresh() { rm -rf "$XDG_CACHE_HOME"; }

# ── fail-open ────────────────────────────────────────────────────────────
run "$(bash_payload "command sed -i 's/a/b/' $W/a.txt" /tmp "$S2")" PROGRAM_CLERK_URL= PROGRAM_CLERK_KEY=
[[ $rc -eq 0 ]] && ok || bad "no settings must allow (rc=$rc)"
run "$(jq -nc --arg f "$W/a.txt" '{tool_name:"Edit",tool_input:{file_path:$f},session_id:"bbbb2222beef",cwd:"/tmp"}')"
[[ $rc -eq 0 ]] && ok || bad "an edit tool is the plugin's, never this hook's (rc=$rc)"
: >"$work/requests"
run "$(bash_payload "ls -la $W" /tmp "$S2")"
[[ $rc -eq 0 && ! -s "$work/requests" ]] && ok || bad "a command with no write indicator must pass without a lookup (rc=$rc)"
fresh
run "$(bash_payload "command sed -i 's/a/b/' $W/a.txt" /tmp "$S2")" PROGRAM_CLERK_URL=http://127.0.0.1:1
[[ $rc -eq 0 ]] && ok || bad "an unreachable server must allow (rc=$rc)"
fresh
printf '429' >"$work/status"
run "$(bash_payload "command sed -i 's/a/b/' $W/a.txt" /tmp "$S2")"
[[ $rc -eq 0 && -z "$out$err" ]] && ok || bad "a refused lookup must allow silently (rc=$rc out=$out err=$err)"
rm -f "$work/status"

# ── reads only: the hook never writes a lease ────────────────────────────
fresh
: >"$work/requests"
run "$(bash_payload "command sed -i 's/a/b/' $W/a.txt" /tmp "$S2")"
[[ $rc -eq 2 && "$err" == *"held by $ME1"* && "$err" == *"to: \"$RES\""* ]] && ok ||
  bad "a write into a held checkout must block, naming the holder and the handoff address (rc=$rc err=$err)"
[[ -z "$(grep -v '^GET ' "$work/requests")" ]] && ok || bad "the hook sends lookups only: $(cat "$work/requests")"
[[ $(<"$work/auth") == 'Bearer pck' ]] && ok || bad "with no key file, the variable's key is sent ($(<"$work/auth"))"
# The plugin's key file, which it renews, comes first; with it, the variable is not needed.
mkdir -p "$XDG_STATE_HOME/program-clerk" && printf 'file-key\n' >"$XDG_STATE_HOME/program-clerk/key"
fresh
run "$(bash_payload "command sed -i 's/a/b/' $W/a.txt" /tmp "$S2")"
[[ $rc -eq 2 && $(<"$work/auth") == 'Bearer file-key' ]] && ok ||
  bad "the key file wins over the variable (rc=$rc auth=$(<"$work/auth"))"
fresh
run "$(bash_payload "command sed -i 's/a/b/' $W/a.txt" /tmp "$S2")" PROGRAM_CLERK_KEY=
[[ $rc -eq 2 && $(<"$work/auth") == 'Bearer file-key' ]] && ok ||
  bad "the key file alone is enough (rc=$rc auth=$(<"$work/auth"))"
rm -rf "$XDG_STATE_HOME"
printf '\tagent\n' >"$work/holder"
fresh
run "$(bash_payload "command sed -i 's/a/b/' $W/a.txt" "$W" "$S1")"
[[ $rc -eq 0 ]] && ok || bad "an unheld checkout must allow, and is not claimed (rc=$rc)"
[[ -z "$(grep -v '^GET ' "$work/requests")" ]] && ok || bad "still lookups only: $(cat "$work/requests")"
printf 'eugene\thuman\n' >"$work/holder"
fresh
run "$(bash_payload "command sed -i 's/a/b/' $W/a.txt" /tmp "$S1")"
[[ $rc -eq 2 && "$err" == *"(a person)"* ]] && ok || bad "a person's lease must block with its own message (rc=$rc err=$err)"
printf '%s\tagent\n' "$ME1" >"$work/holder"
fresh

# ── what counts as a write into the held checkout ────────────────────────
bashrun() { run "$(bash_payload "$1" "$2" "$3")"; }
bashrun "cd $W && command sed -i 's/a/b/' a.txt" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: cd into held && sed -i must block (rc=$rc)"
bashrun $'cat >> '"$W"$'/a.txt <<\'EOF\'\nx\nEOF' /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: >> into held must block (rc=$rc)"
bashrun "command cp /tmp/nothing $W/y.txt" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: cp into held must block (rc=$rc)"
bashrun "sed -i 's/a/b/' a.txt" "$W" "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a relative sed -i with cwd inside held must block (rc=$rc)"
bashrun "git -C $W am /tmp/p.patch" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: git am into held must block (rc=$rc)"
bashrun "command sed -i \"s|a|b|\" $W/a.txt 2>/dev/null" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a pipe character inside quotes must not split the command (rc=$rc)"
bashrun "grep -rn foo $W" /tmp "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: a read of held must pass (rc=$rc)"
bashrun "cat $W/a.txt > /tmp/out.txt 2>/dev/null" /tmp "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: a redirect to scratch must pass (rc=$rc)"
bashrun $'cat > /tmp/f.sh <<\'EOF\'\necho hi > '"$W"$'/z.txt\nEOF' /tmp "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: a heredoc body naming held is data and must pass (rc=$rc)"
bashrun "git -C $W worktree add /tmp/xyz-wt -b topic" /tmp "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: worktree add on held is the sanctioned path and must pass (rc=$rc)"
bashrun "git -C $W apply --check /tmp/p.patch" /tmp "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: apply --check is a read and must pass (rc=$rc)"
bashrun "node /tmp/ledger.js record --store $W/records/x.json /tmp/batch.json" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: --store into held must block (rc=$rc)"
bashrun "node /tmp/tool.js --out=$W/out.json" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: --out= into held must block (rc=$rc)"
bashrun "sort -o $W/sorted.txt /tmp/in.txt" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: -o into held must block (rc=$rc)"
bashrun "node /tmp/ledger.js record --store /tmp/scratch.json /tmp/batch.json" /tmp "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: --store into scratch must pass (rc=$rc)"
bashrun "grep -o foo.bar $W/a.txt" /tmp "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: grep -o takes no value and must pass (rc=$rc)"
bashrun "ps -o pid,args" "$W" "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: a non-path -o value must pass (rc=$rc)"
bashrun "command sed -i 's/a/b/' $W/a.txt" /tmp "$S1"
[[ $rc -eq 0 ]] && ok || bad "bash: the holder's own write must pass (rc=$rc)"
# 13b. a variable the command assigns is followed; a directory that stays unknown is allowed
bashrun "WT=/tmp/xyz-wt && cd \"\$WT\" && prettier --write a.txt" "$W" "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: cd into an assigned scratch path must not read as the cwd (rc=$rc)"
bashrun "D=\$(mktemp -d) && cd \"\$D\" && prettier --write a.txt" "$W" "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: cd into a fresh mktemp must not read as the cwd (rc=$rc)"
bashrun "cd \"\$UNSET\" && prettier --write a.txt" "$W" "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: a write after an unknown cd must pass (rc=$rc)"
bashrun "cd \"\$UNSET\" && command sed -i 's/a/b/' a.txt" "$W" "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: sed -i after an unknown cd must pass (rc=$rc)"
bashrun "git -C \"\$UNSET\" add a.txt" "$W" "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: git -C at an unknown directory must pass (rc=$rc)"
bashrun "R=$W; cd \"\$R\" && command sed -i 's/a/b/' a.txt" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: cd into held through a variable must block (rc=$rc)"
bashrun "R=$W; command sed -i 's/a/b/' \"\$R/a.txt\"" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a write into held through a variable must block (rc=$rc)"
# 13c. a write behind shell syntax or `xargs` is a write; a subshell's cd ends with it
bashrun "for f in a; do command sed -i 's/a/b/' a.txt; done" "$W" "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: sed -i in a loop must block (rc=$rc)"
bashrun "if true; then command sed -i 's/a/b/' a.txt; fi" "$W" "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: sed -i behind then must block (rc=$rc)"
bashrun "xargs command rm $W/a.txt" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: rm behind xargs must block (rc=$rc)"
bashrun "(cd /tmp && true); command sed -i 's/a/b/' a.txt" "$W" "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a subshell's cd must not move the write out of held (rc=$rc)"
bashrun "(cd $W && true); command sed -i 's/a/b/' a.txt" /tmp "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: a subshell's cd must not move the write into held (rc=$rc)"
bashrun "find . -name x -exec rm {} \\;" "$W" "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: find's placeholder names no path (rc=$rc)"
bashrun "echo \$'a\\'b' ; command sed -i 's/a/b/' a.txt" "$W" "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a write after a \$'...' string with an escaped quote must block, 8g (rc=$rc)"
bashrun "x=\$(command sed -i 's/a/b/' $W/a.txt)" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a write inside a substitution must block, 8q (rc=$rc)"
bashrun "bash -c 'command cp /tmp/nothing $W/y.txt'" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a write inside bash -c must block, 8q (rc=$rc)"
bashrun "cd $W && x=\$(command sed -i 's/a/b/' a.txt)" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a substitution's write after a cd into held must block, 8q (rc=$rc)"
bashrun $'bash <<\'EOF\'\ncommand sed -i s/a/b/ '"$W"$'/a.txt\nEOF' /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a write in a heredoc a shell runs must block, 8t (rc=$rc)"
bashrun $'cat > /tmp/s.sh <<\'EOF\'\ncommand sed -i s/a/b/ a.txt\nEOF\ncd '"$W"$'; bash /tmp/s.sh' /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a script's write after a cd into held must block where it runs, 8s (rc=$rc)"
bashrun $'cat > /tmp/s.sh <<\'EOF\'\ncommand sed -i s/a/b/ a.txt\nEOF\ncd /tmp; bash /tmp/s.sh' "$W" "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: a script run after a cd out of held must pass, 8s (rc=$rc)"
bashrun "x=\"\$(echo \$'\\')'; command sed -i 's/a/b/' $W/a.txt)\"" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a substitution's write past a \$'...' string with an escaped quote must block, 8x (rc=$rc)"
bashrun "x=\`echo \\\`command sed -i 's/a/b/' $W/a.txt\\\`\`" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a write in a nested backtick must block, 8y (rc=$rc)"
bashrun "X=\$(echo hi) command sed -i 's/a/b/' a.txt" "$W" "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a write behind an assignment prefix holding a spaced substitution must block, 8z (rc=$rc)"
bashrun "echo \"\$(echo \"a # b\")\"; command sed -i 's/a/b/' $W/a.txt" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a write after a quoted # in a double-quoted substitution must block, 10f (rc=$rc)"
bashrun "echo \"\$(echo \"a > $W/a.txt\")\"" /tmp "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: a redirection quoted inside a double-quoted substitution writes nothing, 10f (rc=$rc)"
bashrun "S=\$(git -C $W stash create) && git -C $W stash list && git -C $W stash show" /tmp "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: git stash create, list, and show read the tree and must pass, 8q (rc=$rc)"
bashrun "git -C $W stash" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: git stash writes the tree and must block (rc=$rc)"
bashrun "command c''p /tmp/nothing $W/y.txt" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a write verb split by quotes must block, 8n (rc=$rc)"
bashrun "command \$'\\x63p' /tmp/nothing $W/y.txt" /tmp "$S2"
[[ $rc -eq 2 ]] && ok || bad "bash: a write verb spelled with a \$'...' escape must block, 8n (rc=$rc)"
# Linked worktrees of a held repository are never blocked: the sanctioned path.
WT="$work/wt"
git -C "$W" worktree add -q "$WT" -b wt-test 2>/dev/null
bashrun "command sed -i 's/a/b/' $WT/a.txt" /tmp "$S2"
[[ $rc -eq 0 ]] && ok || bad "bash: a write inside a linked worktree must pass (rc=$rc)"

# ── a command that loads every core, while the host is held for a timed run ──
hold() { printf '%s\t%s\n' "$1" "$2" >"$work/host"; fresh; }
heavy() { # <want-rc> <command>
  bashrun "$2" /tmp "$S1"
  [[ $rc -eq $1 ]] && ok || bad "timed hold: want rc=$1, got $rc: ${2//$'\n'/⏎}"
}
OTHER="$(hostname -s)/cccc3333"
hold "$OTHER" "timed: a growth check, about 15 minutes"
for c in 'npm test' 'npm run test' 'npm run test:bun' 'npm run build' 'npm run build:ui' 'npm rebuild' 'yarn test' 'bun test' \
         'cd /tmp && npm test 2>&1 | tail -3' 'bash -c "npm test"' 'x=$(npm test)' 'nice -n 19 npm test' 'timeout 600 npm test' \
         'npx tape6 --flags FO' 'npx -y tape6' 'npx tape6-proc tests/test-*.js' 'node --test' 'node --test $(git ls-files "*.test.mjs")' \
         'npx node-gyp build -j 8' './node_modules/.bin/node-gyp rebuild' 'make -j8' 'docker build -t x .' 'docker buildx build .' \
         'npm test -- a.js b.js c.js d.js e.js f.js g.js' $'bash <<\'EOF\'\nnpm test\nEOF'; do
  heavy 2 "$c"
done
for c in 'npm run lint' 'npm run ts-check' 'npm install' 'npm view test' 'npm run test:seq' 'npm run test:seq:bun' 'npx tape6-server' \
         'npx tape6 --flags F tests/test-one.js' 'npx tape6-proc a.js b.js c.js d.js e.js f.js' 'npm run test:pg -- tests/pg/test-one.ts' 'npm test -- tests/test-one.js' 'node --test a.test.mjs' 'node --test --test-concurrency=1' \
         'node script.js --tests' 'taskset -c 0,1 npm test' 'taskset -c 0,1 bash -c "npm test"' 'ssh host1 "npm test"' 'echo "npm test"' \
         'npx tape6 --help' 'bun test --help' 'npx tape6 --par 1 --flags FO' 'npx tape6 --par=1' \
         $'ssh host1 bash -l -s -- /tmp/x <<\'EOF\'\nnpm test\nEOF' $'cat <<\'EOF\' | ssh host1 bash\nnpm test\nEOF' \
         'grep -rn "npm test" .' 'node-gyp configure' 'docker ps' 'git commit-tree make' $'cat > n.md <<\'EOF\'\nnpm test\nEOF'; do
  heavy 0 "$c"
done
fresh
bashrun 'npm run -s test:deno -- --flags FO' /tmp "$S1"
[[ $rc -eq 2 && "$err" == *"\`npm run test:deno\`"* && "$err" == *"$HOST"* && "$err" == *"$OTHER"* && "$err" == *"a growth check"* && "$err" == *taskset* ]] && ok ||
  bad "the refusal names the command, the host, the holder, its note, and a way on (rc=$rc err=$err)"
grep -qE ', until [0-2][0-9]:[0-5][0-9] at the latest' <<<"$err" && ok || bad "the refusal says when the hold ends (err=$err)"
: >"$work/requests"
bashrun 'npm run test:bun' /tmp "$S1"
[[ $rc -eq 2 && ! -s "$work/requests" && "$err" == *"a growth check"* ]] && ok || bad "a second command answers from the cache, its note included (rc=$rc)"
hold "$OTHER" "vault-storage's suites, about ten minutes"
heavy 0 'npm test'
hold "$OTHER" ""
heavy 0 'npm test'
hold "$ME1" "timed: mine"
heavy 0 'npm test'
hold "$ME1-growth" "timed: mine, under a name with a suffix"
heavy 0 'npm test'
hold "$OTHER" "Timed: a capital"
heavy 2 'npm test'
printf '429' >"$work/status"; fresh
heavy 0 'npm test'
rm -f "$work/status" "$work/host"; fresh
heavy 0 'npm test'
printf '%s\ttimed: x\n' "$OTHER" >"$work/host"; fresh
bashrun "npm test && command sed -i 's/a/b/' $W/a.txt" /tmp "$S2"
[[ $rc -eq 2 && "$err" == *"$HOST"* ]] && ok || bad "a heavy command that also writes is refused for the load first (rc=$rc)"
rm -f "$work/host"; fresh
bashrun "npm test && command sed -i 's/a/b/' $W/a.txt" /tmp "$S2"
[[ $rc -eq 2 && "$err" == *"$RES"* ]] && ok || bad "with the host free, the write into a held checkout still blocks (rc=$rc)"

kill "$server" 2>/dev/null
wait "$server" 2>/dev/null
rm -rf "$work"
echo "pass=$pass fail=$fail"
[[ $fail -eq 0 ]]
