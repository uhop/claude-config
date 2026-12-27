#!/usr/bin/env bash
# Tests for ../bg-shells-open.sh (Stop) and the lister under it, on transcripts built here: a shell
# is quiet in the turn that launched it, raised once at a later Stop while it is live, and left
# alone when the closing message names it with a `sleep` timer live, or when it ended or was
# stopped. Named with no timer live, it is raised once for the timer.
#
# Exit non-zero on any failure. No framework: the repo has none.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOOK="$HERE/bg-shells-open.sh"
command -v jq >/dev/null || { echo "jq required" >&2; exit 2; }
command -v node >/dev/null || { echo "node required" >&2; exit 2; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
export XDG_CACHE_HOME="$WORK/cache"

pass=0 fail=0
ok()  { ((++pass)); }
bad() { ((++fail)); printf 'FAIL  %s\n' "$1"; }

n=0
fresh() { ((++n)); T="$WORK/t$n.jsonl"; S="session-$n"; : >"$T"; }

user() { jq -nc --arg t "$1" '{type: "user", message: {role: "user", content: $t}}' >>"$T"; }
meta() { jq -nc --arg t "$1" '{type: "user", isMeta: true, message: {role: "user", content: $t}}' >>"$T"; }
say() { jq -nc --arg t "$1" '{type: "assistant", message: {role: "assistant", content: [{type: "text", text: $t}]}}' >>"$T"; }
queued() { jq -nc --arg t "$1" '{type: "attachment", attachment: {type: "queued_command", prompt: $t}}' >>"$T"; }

# launch <id> [description] [command]: the tool_use and its modern result.
launch() {
  jq -nc --arg u "use-$1" --arg d "${2-Run the long job}" --arg c "${3:-npm run census}" \
    '{type: "assistant", message: {role: "assistant", content: [{type: "tool_use", id: $u, name: "Bash", input: {command: $c, description: $d}}]}}' >>"$T"
  jq -nc --arg u "use-$1" --arg i "$1" \
    '{type: "user", toolUseResult: {backgroundTaskId: $i}, message: {role: "user", content: [{type: "tool_result", tool_use_id: $u, content: "started"}]}}' >>"$T"
}

# A foreground call between rows, so a tool result is in the turn.
tool() {
  jq -nc '{type: "assistant", message: {role: "assistant", content: [{type: "tool_use", id: "fg", name: "Read", input: {}}]}}' >>"$T"
  jq -nc '{type: "user", toolUseResult: {}, message: {role: "user", content: [{type: "tool_result", tool_use_id: "fg", content: "ok"}]}}' >>"$T"
}

stopped() {
  jq -nc --arg i "$1" '{type: "assistant", message: {role: "assistant", content: [{type: "tool_use", id: "k", name: "TaskStop", input: {task_id: $i}}]}}' >>"$T"
}

notify() {
  jq -nc --arg i "$1" --arg s "<task-notification><task-id>$1</task-id><status>completed</status><summary>done (exit code 0)</summary></task-notification>" \
    '{type: "user", message: {role: "user", content: $s}}' >>"$T"
}

# stop [closing]: the hook's stdout at a Stop; rc in $rc.
stop() {
  out=$(jq -nc --arg t "$T" --arg s "$S" --arg c "${1-}" \
    '{session_id: $s, transcript_path: $t, stop_hook_active: false} + (if $c == "" then {} else {last_assistant_message: $c} end)' |
    bash "$HOOK" 2>/dev/null)
  rc=$?
}

quiet() { [[ $rc -eq 0 && -z "$out" ]] && ok || bad "$1 (rc=$rc out=$out)"; }
raised() { [[ $rc -eq 0 && "$out" == *'"decision"'*'"block"'* && "$out" == *"$2"* ]] && ok || bad "$1 (rc=$rc out=$out)"; }
timer() { launch "$1" 'Wake at the estimate' "${2:-sleep 900}"; }

# ── a shell is quiet in the turn that launched it ──
fresh; user 'go'; launch bshell01; say 'Waiting.'
stop 'Waiting on the census.'; quiet 'quiet in the turn that launched it'
fresh; user 'go'; launch bshell01; tool; tool; say 'Still at it.'
stop 'Still at it.'; quiet 'tool results stay in the turn'
fresh; user 'go'; launch bshell01; queued 'a message typed meanwhile'; say 'Noted.'
stop 'Noted.'; quiet 'a message typed during the turn stays in the turn'
fresh; user 'go'; launch bshell01; meta 'a system reminder'; say 'Noted.'
stop 'Noted.'; quiet 'a meta row stays in the turn'
fresh; user 'go'; launch bshell01; user 'Stop hook feedback: something else'; say 'Noted.'
stop 'Noted.'; quiet "another hook's feedback stays in the turn"

# ── raised at a later Stop while it is live, once ──
fresh; user 'go'; launch bshell02 'Run the census over the targets'; say 'Started.'
stop 'Started.'; quiet 'the first turn is quiet'
user 'and another thing'; say 'Done with that.'
stop 'Done with that.'; raised 'raised at the next Stop' bshell02
[[ "$out" == *'Run the census'* ]] && ok || bad "the block names its description (out=$out)"
user 'more'; say 'Done again.'
stop 'Done again.'; quiet 'raised once per shell'

fresh; user 'go'; launch bshell03; launch bshell04; say 'Started.'
stop 'Started.'; quiet 'two shells, first turn'
user 'next'; say 'Later.'
stop 'Later.'; raised 'two shells raised together' bshell03
[[ "$out" == *bshell04* && "$out" == *'2 background shell(s)'* ]] && ok || bad "both are in the block (out=$out)"

fresh; user 'go'; launch bshell05; say 'Started.'
stop 'Started.'; quiet 'first turn, for the wake-up case'
notify other-shell; say 'The other one ended.'
stop 'The other one ended.'; raised "another shell's notification starts a new turn" bshell05

# Launched in an earlier turn, with another launched in this one: only the older is raised.
fresh; user 'go'; launch bshell06; say 'Started.'
stop 'Started.'; quiet 'first turn, for the mixed case'
user 'next'; launch bshell07; say 'Both now.'
stop 'Both now.'; raised 'the older one is raised' bshell06
[[ "$out" != *bshell07* ]] && ok || bad "the one launched this turn stays out (out=$out)"
user 'next again'; say 'Later.'
stop 'Later.'; raised 'and the younger at its own later Stop' bshell07

# A shell a REPL script leaves running has no description, so its command stands in.
several=$'cd census\nnpm run census\tall\necho done'
fresh; user 'go'; launch bshell24 '' "$several"; say 'Started.'
stop 'Started.'; quiet 'a command of several lines is quiet in its own turn'
user 'next'; say 'Later.'
stop 'Later.'; raised 'a command of several lines is raised at a later Stop' bshell24
[[ "$out" == *'1 background shell(s)'* ]] && ok || bad "it counts as one shell (out=$out)"
[[ "$out" == *'cd census npm run census all echo done'* ]] && ok || bad "its command is on one line (out=$out)"
[[ "$(cat "$XDG_CACHE_HOME/claude-bg-shells/$S.reported")" == bshell24 ]] && ok || bad 'its id alone is recorded'
fresh; user 'go'; launch bshell25 '' "$several"; timer btimer25; say 'bshell25 keeps running.'
stop 'bshell25 keeps running.'; quiet 'a command of several lines, named with a timer: no block'

# ── the closing message names it ──
fresh; user 'go'; launch bshell08; say 'Started.'
stop 'Started.'; quiet 'first turn, for the naming case'
user 'next'; timer btimer08; say 'bshell08 must keep running.'
stop 'bshell08 must keep running.'; quiet 'named in a later turn with a timer: no block'
user 'more'; say 'Fine.'
stop 'Fine.'; quiet 'a timer beside its live run is not raised'
user 'more'; notify bshell08; say 'The run ended.'
stop 'The run ended.'; raised 'a timer left after its run ends is raised like any shell' btimer08
[[ "$out" != *bshell08* ]] && ok || bad "the declared shell stays declared (out=$out)"

# A timer started on the hook's own ask and named in that re-entry turn is recorded there.
fresh; user 'go'; launch bshell18; say 'Started.'
stop 'Started.'; quiet 'first turn, for the re-entry case'
user 'next'; say 'bshell18 must keep running.'
stop 'bshell18 must keep running.'; raised 'named with no timer, for the re-entry case' bshell18
timer btimer18; say 'Timer btimer18 fires at the estimate.'
out=$(jq -nc --arg t "$T" --arg s "$S" --arg c 'Timer btimer18 fires at the estimate.' \
  '{session_id: $s, transcript_path: $t, stop_hook_active: true, last_assistant_message: $c}' | bash "$HOOK" 2>/dev/null); rc=$?
quiet 'a re-entry Stop never blocks'
user 'more'; notify bshell18; say 'The run ended.'
stop 'The run ended.'; quiet 'a timer named in the re-entry turn stays declared'

fresh; user 'go'; launch bshell09; timer btimer09 'sleep 600; echo past the estimate'; say 'bshell09 keeps running.'
stop 'bshell09 keeps running.'; quiet 'named in its own turn with a timer: no block'
user 'next'; notify btimer09; say 'Later.'
stop 'Later.'; quiet 'and it stays declared after that'

# The REPL tool stops a background command that begins with sleep, so a timer there says something first.
fresh; user 'go'; launch bshell19
timer btimer19 'echo "timer beside the census; ends at its estimate"; sleep 960; tail -3 census.log'; say 'bshell19 keeps running.'
stop 'bshell19 keeps running.'; quiet 'a timer that echoes first is a timer'
fresh; user 'go'; launch bshell20; timer btimer20 'true && sleep 2364 && echo done'; say 'bshell20 keeps running.'
stop 'bshell20 keeps running.'; quiet 'a timer behind true is a timer'
fresh; user 'go'; launch bshell21; timer btimer21 "bash -c 'sleep 6163; echo done'"; say 'bshell21 keeps running.'
stop 'bshell21 keeps running.'; quiet 'a timer in a bash -c string is a timer'
fresh; user 'go'; launch bshell22; launch bwatch22 'Wait for the census' 'until grep -q done census.log; do sleep 5; done'; say 'bshell22 and bwatch22 keep running.'
stop 'bshell22 and bwatch22 keep running.'; raised 'a polling loop is no timer' bshell22
fresh; user 'go'; launch bshell23 'Run the census' 'echo start; npm run census; sleep 600'; say 'bshell23 keeps running.'
stop 'bshell23 keeps running.'; raised 'a run before a sleep is no timer' bshell23

# Named with no timer live: raised once, for the timer.
fresh; user 'go'; launch bshell14 'Run the mutation pass'; say 'bshell14 must keep running.'
stop 'bshell14 must keep running.'; raised 'named with no timer: raised for one' bshell14
[[ "$out" == *'no timer'* && "$out" == *'sleep'* ]] && ok || bad "the block asks for a timer (out=$out)"
[[ "$out" != *'still live'* ]] && ok || bad "a declared shell is not called forgotten (out=$out)"
user 'next'; say 'Fine.'
stop 'Fine.'; quiet 'raised for the timer once per shell'

fresh; user 'go'; launch bshell15; say 'Started.'
stop 'Started.'; quiet 'first turn, for the late naming with no timer'
user 'next'; launch bshell16; say 'bshell15 must keep running.'
stop 'bshell15 must keep running.'; raised 'named in a later turn with no timer: raised' bshell15
[[ "$out" != *bshell16* ]] && ok || bad "the shell launched this turn stays out (out=$out)"

fresh; user 'go'; timer btimer17; say 'btimer17 wakes me at the estimate.'
stop 'btimer17 wakes me at the estimate.'; quiet 'a named timer needs no timer of its own'

# With no last_assistant_message, the transcript's last text is the closing message.
fresh; user 'go'; launch bshell10; say 'Started.'
stop ''; quiet 'first turn, for the fallback case'
user 'next'; timer btimer10; say 'bshell10 must keep running.'
stop ''; quiet 'the transcript names it when the payload has no closing message'

# ── it ended, or was stopped ──
fresh; user 'go'; launch bshell11; say 'Started.'
stop 'Started.'; quiet 'first turn, for the ended case'
notify bshell11; say 'It finished.'
stop 'It finished.'; quiet 'a completed shell is not raised'
fresh; user 'go'; launch bshell12; say 'Started.'
stop 'Started.'; quiet 'first turn, for the stopped case'
user 'next'; stopped bshell12; say 'Stopped it.'
stop 'Stopped it.'; quiet 'a stopped shell is not raised'

# ── a background agent with no timer is raised once, by its description ──
# agent <id> [description] [subagent_type]: an async Agent launch and its result; the id is never
# quoted to him.
agent() {
  jq -nc --arg u "use-$1" --arg d "${2:-Read the vault-storage turns}" --arg t "${3:-}" \
    '{type: "assistant", message: {role: "assistant", content: [{type: "tool_use", id: $u, name: "Agent", input: ({description: $d, prompt: "x"} + (if $t == "" then {} else {subagent_type: $t} end))}]}}' >>"$T"
  jq -nc --arg u "use-$1" --arg b "Async agent launched successfully.
agentId: $1 (internal ID - do not mention to user.)" \
    '{type: "user", toolUseResult: {status: "async_launched"}, message: {role: "user", content: [{type: "tool_result", tool_use_id: $u, content: [{type: "text", text: $b}]}]}}' >>"$T"
}
fresh; user 'go'; agent a1b2c3; say 'Readers are working.'
stop 'Readers are working.'; raised 'an agent running with no timer is raised in its own turn' 'Read the vault-storage turns'
[[ "$out" != *a1b2c3* ]] && ok || bad "the agent's id stays out of the reason (out=$out)"
stop 'Readers are working.'; quiet 'an agent is raised once'
fresh; user 'go'; agent a4b5c6; timer btimer9; say 'Readers are working; a timer is set.'
stop 'Readers are working; a timer is set.'; quiet 'an agent with a timer live is not raised'
fresh; user 'go'; agent a7b8c9; notify a7b8c9; say 'The reader finished.'
stop 'The reader finished.'; quiet 'a finished agent is not raised'
fresh; user 'go'; agent a7b8d0; stopped a7b8d0; say 'Stopped the reader.'
stop 'Stopped the reader.'; quiet 'a stopped agent is not raised'
# The two kinds that report within a minute are not raised.
fresh; user 'go'; agent a9c1d2 'Fresh read of question 30' design-reader; say 'A fresh reader is checking them.'
stop 'A fresh reader is checking them.'; quiet 'a design-reader agent is not raised'
fresh; user 'go'; agent a9c1d3 'Regroup a learnings piece' program-clerk:sweep; say 'The sweep runs.'
stop 'The sweep runs.'; quiet 'a program-clerk:sweep agent is not raised'
fresh; user 'go'; agent a9c1d5 'Fresh read of question 31' design-reader; timer btimer8; say 'Reading, with a timer.'
stop 'Reading, with a timer.'; quiet 'first turn, for the timer beside a design-reader'
user 'next'; say 'Later.'
stop 'Later.'; quiet 'a timer beside a live design-reader is not raised'
fresh; user 'go'; agent a9c1d4 'Survey C front ends' general-purpose; say 'A survey runs.'
stop 'A survey runs.'; raised 'a general-purpose agent is still raised' 'Survey C front ends'
fresh; user 'go'
jq -nc '{type: "assistant", message: {role: "assistant", content: [{type: "tool_use", id: "use-fg", name: "Agent", input: {description: "Look it up", prompt: "x"}}]}}' >>"$T"
jq -nc '{type: "user", toolUseResult: {status: "completed"}, message: {role: "user", content: [{type: "tool_result", tool_use_id: "use-fg", content: [{type: "text", text: "The answer is 4."}]}]}}' >>"$T"
say 'Done.'
stop 'Done.'; quiet 'a foreground agent is not raised'

# ── no shells, a re-entry, a sub-agent, and a missing transcript all pass ──
fresh; user 'go'; say 'Nothing started.'
stop 'Nothing started.'; quiet 'no shells'
fresh; user 'go'; launch bshell13; say 'Started.'; user 'next'; say 'Later.'
out=$(jq -nc --arg t "$T" --arg s "$S" '{session_id: $s, transcript_path: $t, stop_hook_active: true}' | bash "$HOOK" 2>/dev/null); rc=$?
quiet 'stop_hook_active exits quietly'
out=$(jq -nc --arg t "$T" --arg s "$S" '{session_id: $s, transcript_path: $t, agent_id: "sub-1"}' | bash "$HOOK" 2>/dev/null); rc=$?
quiet 'a sub-agent exits quietly'
out=$(jq -nc --arg s "$S" '{session_id: $s, transcript_path: "/nonexistent/x.jsonl"}' | bash "$HOOK" 2>/dev/null); rc=$?
quiet 'a missing transcript exits quietly'

# ── the lister's JSON names its fields in camelCase ──
fresh; user 'go'; launch bshell14; agent a9c1d9 'A long read'
fields=$(node "$(dirname "$HOOK")/../skills/bg-shells/bg-shells.mjs" --json --session="$T" 2>/dev/null | jq -r '[.[]|keys[], (.shells[]|keys[])]|unique|join(" ")')
[[ "$fields" == *shellId* && "$fields" != *_* ]] && ok || bad "the lister's fields (fields=$fields)"

echo "pass=$pass fail=$fail"
[[ $fail -eq 0 ]]
