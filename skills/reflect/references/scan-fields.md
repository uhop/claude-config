# Reading the scan

What `/reflect` step 2 reads before it uses `scan.json`: what each signal means and how the report
treats it. Step numbers are `SKILL.md`'s.

**The shape of `scan.json`.** A `?` after a name marks a field that a row carries only when it
applies.

```json
{
  "scan_window": {"since": "...", "start_iso": "...", "end_iso": "...", "earliest_row_iso": "..."},
  "filters": {"project": null, "include_sidechain": false, "include_automated": false},
  "totals": {"corrections": N, "confirmations": N, "stuck_loops": N, "repeated_failures": N, "surprises": N, "multi_release": N, "release_alerts": N, "side_notes": N, "gate_gaps": N, "hook_firings": N},
  "sessions_scanned": N,
  "automated": {"count": N, "included": false, "sessions": [{project, session_id, entrypoint, rows, first_turn}]},
  "transcripts_seen": N,
  "prior_report": "[[projects/agent-workflow/reports/<name>]] — this host's previous report, null on a first run",
  "live_sessions": [{project, session_id, path, mtime_iso, age_seconds, first_row_iso}],
  "state_watermark_iso": "...",
  "session_git": [{project, session_id, start_iso, end_iso, first_turn, repo, commits, correction_driven_commits, shas, releases: [{package, version, ts_iso, sha, tag}], npm: {<package>: "ok" | "unpublished" | "not checked"}}],
  "user_turns": [{project, session_id, ts, ts_iso, first_line, chars, pasted?, answer?, picked?, side_note?, addendum?, queued?, adjacent?, correction?, withheld?, after_api_error?}],
  "gate_gap_scan": {"commands": N, "error": null},
  "signals": {
    "corrections":       [{kind, project, session_id, ts, ts_iso, matched_text, excerpt, queued?, unlanded?, scope_extension?}],
    "confirmations":     [{kind, project, session_id, ts, ts_iso, matched_text, excerpt, queued?}],
    "stuck_loops":       [{kind, project, session_id, ts, ts_iso, tool, repetitions, excerpt}],
    "repeated_failures": [{kind, occurrences, sessions, tool, project, session_id, ts, ts_iso, error_text, excerpt}],
    "surprises":         [{kind, project, session_id, ts, ts_iso, matched_text, excerpt, queued?}],
    "multi_release":     [{kind, project, session_id, ts, ts_iso, sessions, repo, package, count, span_min, releases: [{version, session_id, sha, subject, npm_iso, tag, driver}], note}],
    "release_alerts":    [{kind, project, session_id, repo, package, version, ts, ts_iso, tag_expected?, unrecorded?}],
    "side_notes":        [{kind, project, session_id, ts, ts_iso, title, heads_up, note, addendum?, queued?}],
    "gate_gaps":         [{kind, item, title, shape, project, session_id, ts, ts_iso, matched, command}],
    "hook_firings":      [{kind, project, session_id, ts, ts_iso, hook, first_line}]
  }
}
```

**Pass 4 — git correlation (`session_git`, `multi_release`).** Transcripts say what was asked; git
says what landed. The scanner joins them per session via the shared correlator
`skills/process-review/git-correlate.mjs`: the project dir maps to a repo path, the session's row
window selects the commits made inside it, and each commit is attributed to the user turn that
immediately preceded it. This is enrichment and **fails open** — no repo, no git, no
transcript-to-repo match means no correlation, never a failed scan.

Two things it buys: `correction_driven_commits` per session (a commit whose driving turn was
classified a correction is rework, so a high ratio is a direct measure of a session that needed
steering), and the session's releases, behind the `multi_release` signal below.

**A release comes from npm first, never from a commit subject.** For every `package.json` the
repository tracks, a version npm published inside the session's window is a release, and so is a
commit that changes a `package.json`'s `"version"`; a private package has only the second. Each
release then looks for its tag, naked `X.Y.Z` at the root and `<pkg>-X.Y.Z` in a subfolder. Subjects
are the fallback for a repository with no `package.json`. npm comes first because it survives what
git does not: a publish from changes never pushed, on another machine, leaves no commit here.
Offline, `session_git[].npm` says `not checked` and the bumps alone stand. `multi_release` is one
signal per run of a package's releases less than 24 hours apart, across the whole window: one
session or several, each release naming its `session_id` and the signal listing `sessions`.
**`release_alerts` go to Eugene as alerts, not proposals:** a release with no tag (`tag_expected`
names what was looked for), or `unrecorded: true`, a version npm has that no commit on any ref
carries. List each in the report with the package, version, and what is missing; reconciling it is
his call. Note the first is only as good as the correction classifier, which is the floor of what
git correlation can see.

**`scope_extension: true`** marks a correction fired by the short-turn scope-extension cue (`…too`,
`do the rest`, `finish X, then do Y`, `Did you fix … in …?` — turn ≤ 160 chars, after an assistant
turn). These carry no corrective vocabulary; they are the user appending the sibling the agent left
out. Read them as a _cluster_: several in one session on one defect class is the CLAUDE.md § Fix the
class signal ("sweep means fix, not file"), and one alone is usually just the next task. Some are
misses: planning talk that happens to end in "too".

**Read `matched_text`, not `excerpt`, to see what fired.** `excerpt` is the preceding context
(mostly the assistant's tool output); the user turn that tripped the classifier is `matched_text`.
Then render the moment with
`~/.claude/skills/reflect/reflect-context.mjs --project=<dir> --session=<prefix> --at=<ts>` for the
reply, in human time.

**Two populations: `sessions_scanned` and `automated`.** `sessions_scanned` counts human sessions
only. A headless `claude -p` transcript carries `entrypoint: "sdk-cli"` on every row (an interactive
one carries `"cli"`). They are listed under `automated.sessions` with their first turn, and analyzed
only with `--include-automated` — their "user" turns are a launcher's prompt, and Pass 4 would
otherwise attribute the launcher's commits to them. Report the `automated.count` in the stats line
beside `sessions_scanned`, never fold it in.

**`user_turns` is the reading pass.** Every human-authored turn of every analyzed session, by its
first line (capped at 220 characters; the turn is never hidden, so a one-line ruling is truncated
and a short ask over a long paste keeps its line), with `correction: true` where the classifier
fired and `adjacent: true` where the turn came one assistant reply after the previous human turn.
Read every unmarked turn, since this pass carries proposals the regexes miss. A run of `adjacent`
turns is the fix-the-class cluster shape; a short `first_line` over a large `chars` is a short ask
carrying a paste, the shape most worth opening. The cues read only the words he typed, never a
pasted block's, so no signal comes from a paste. `pasted: true` marks a turn that is a paste and
nothing else, listed by the first line pasted: most are logs and emails, and now and then one is his
own text written elsewhere, so read it as his when it reads as his. Two more markers:
`withheld: true` is an ask for what the report should have held: a name, a commit subject, a pick, a
step's detail, or "What is 4f?" after a bare locator. A domain question or a fresh request reads the
same, so say which rule each one broke. A bare "Did you …?" carries no mark: it is a request to
confirm, never a correction; `after_api_error: true` means the reply before the turn was the
harness's `API Error:` row, so a run of such turns is an outage, not a cluster. `queued: true` marks
a message typed while the agent was working: Claude Code stores it as an `attachment` row of type
`queued_command`, not a `user` row. These are the turns typed while watching the work, so they carry
the densest steering; read them first. `answer: true` is his answer to `AskUserQuestion`, which
arrives as a tool result: his own words, free text or an option's notes, are a turn like any other,
and a pick of an offered label lists as `[picked] <label>` with `picked: true`, unclassified, since
the label is the agent's text. A meta row (`isMeta`: hook feedback, an image note, `/context`) is
never his turn. A Stop hook's feedback is counted apart, in `hook_firings` (its `hook` is the
bracketed tag, `bg-shells`, `unchecked`, `handed-command`): that list is how a gate's week is
judged, so the report gives each gate its count and reads the firings when a decision says to.

**`side_notes` are the side agent's findings, relayed by Eugene.** The built-in
`cc-plugin-you-should-know` plugin watches a session and writes a heads-up; a turn that opens "Here
is a note offered by a side agent:" is one he passed to the main agent. The scanner lists it here by
its bold `title`, keeps it out of `corrections`, marks its `user_turns` entry `side_note: true`, and
classifies only his own words after the note (`addendum`) as his turn. A note can catch a rule on
record being broken, so never file one as a false positive unread. Read each one against the
transcript with `reflect-context.mjs`, since a note is a claim and can overstate its case. In the
report, give each a row: the session, the note's title, the rule on record it shows broken (or
"none": a consequence or a review), and how the main agent answered. Read `addendum` as Eugene's
turn in the reading pass.

**Reader agents are asked for, with an estimate.** When the reading pass and the side notes are more
than the main session reads, say how many readers you would dispatch, the tokens (about 15K per side
note read against its transcript), and the wall time, and ask before dispatching. Offer the cheaper
path beside it: the main session reads the side notes and turns that fired a cue or show a rule
broken, and lists the rest by title; or a Jev `rule` rank orders the reading first.

**Jev is on demand here, never a step**, and you can suggest when to use it. By the measurements of
the arm in `skills/reflect/jev-marker/`, on corrections alone the model loses to the cues above; a
`rule` criterion, the engineer stating how the agent should work in general, finds the standing
preferences no cue can name; `withheld` separates the "what is the name of arc N" ask at 0.7 with
about 1.3% of turns flagged; `sibling` ranks the "…too" turns beside the `scope_extension` cue.
Numbers and hand reads: Program Clerk's
`projects/claude-config/measurements/2026-09-22-jev-reflect-marker`. Suggest a run, one line in the
report, when the window is large (over about 400 turns, where a two-cent rank beats reading in scan
order); when the prior report's headline came from this reading pass rather than the cues, twice
running; when a queue item asks for a read of one turn class over weeks; or when a feedback sweep is
wanted, since a `rule` pass over a month lists the preferences stated in-session and captured
nowhere. The run is `build --scan <scan.json>`, `ask --arm rule --all`, `score --arm rule`, then
read `top_rule` and `top_withheld`; a flag orders the reading and never hides a turn. A queued turn
counts as a reply to the agent for the correction and `withheld` gates, and the same mark appears on
its signals.

**`repeated_failures` aggregates across sessions and project directories; `sessions` says how
many.** The signature is the tool's own error line — ANSI stripped, `/tmp/tmp.*` and the session
scratchpad normalized, the harness's `Exit code N` line and stack frames dropped — so an agent's
`echo` lines and a `mktemp` path don't split one failure into several. A result that is only
`Exit code N` has no signature and is not counted. A command that waited at a prompt until its
timeout is no error row; it counts here as `stopped at a prompt: …`, with the file names dropped.

**The window under-sizes a stable signature.** A repeated failure with a fixed error line recurs
outside the window too. Before sizing such a failure in the report, count its sessions across the
host's transcripts and report both numbers: match `tool_result` rows with `is_error`, read their
`tool_use` input, and leave out the running session's transcript, since a search writes its own
pattern there and the count runs one session high.

**`gate_gaps` watches the gate spellings that wait until a session writes one.** Some spellings the
gates leave unread wait for a real use before anyone fixes them, each under an `item` of its own,
such as `glued-field` or `child-shell`. A gate passes them without a word, so this list is the only
place a use shows up. `gate-gaps.py` reads every Bash command in the window with the gates' own
parser (`hooks/lib/shell_segments.py`), sub-agent and headless sessions' included without
`--include-sidechain` or `--include-automated`, since the gates read those commands too. Each hit
names its `item`, the queue title in `title`, the `shape` it matched, and the `command`; a
sub-agent's `session_id` is `<session>/agent-<id>`. Read each command before acting on it. A gate
test, a fixture that makes commits in a temporary repository, code that only names a command, and a
run script that sets a name to the value it already held are listed in the report and dismissed. A
real use ends the item's wait: say so as an alert, and place the item in claude-config's plan.
`gate_gap_scan` says how many commands the watcher read; a non-null `error` means it did not run,
which the report says.
