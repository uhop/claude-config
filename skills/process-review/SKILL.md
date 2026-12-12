---
name: process-review
description: Analyze one repository's git history for process signals — the same change reaching sibling files weeks apart, lines added-removed-re-added, many small commits where one belonged, releases of one package clustered too close together, existing test assertions removed or rewritten. Use when the user invokes /process-review, asks "what can we learn from this project's history", or wants to find workflow inefficiencies that show up in how work landed rather than in the code. Report-only, so it proposes where each finding belongs and changes nothing. Backed by `process-review.mjs` over `git log`.
license: BSD-3-Clause
compatibility: Node.js 22 or later, and git. npm is read for publish times when it is there.
user_invocable: true
---

# /process-review — learn the process from the commit history

Reads one repository's `git log` and answers how its work landed, whoever made
the commits.

**Report-only.** Findings are candidates for judgment, never auto-applied — see
§ What it cannot see.

## Invocation

```
/process-review                          # current repo, last 300 commits
/process-review <repo>                   # another repo by path
/process-review --since=2026-06-01       # window by date instead of count
/process-review --limit=500              # deeper history
/process-review --min-gap=7              # only lags >= 7 days (default 3)
/process-review --top=15                 # findings per category (default 8)
/process-review --with-transcripts       # annotate commits with the session + turn that drove them
```

The script exits `1` when anything was found, `0` on a clean repo — so run it in
its **own** call, never beside others, since some agents cancel a batch when one
call in it exits non-zero.

## The detectors

All structural, all over `git log -U0`. Generated and vendored paths
(lockfiles, `dist/`, `search-index.json`, `*.min.*`, snapshots) are excluded
everywhere — identical boilerplate lines there recur across unrelated contexts
and match meaninglessly.

### `splitChange` — the same change reached sibling files late

The highest-value signal. Added-line content from one commit reappearing in a
*different* file in a later commit — ≥ 2 shared lines, ≥ 50% Jaccard overlap,
≥ `--min-gap` days apart.

A hit means: someone fixed N call sites, shipped, and found the N+1th weeks
later. A search for every sibling before the first fix prevents it.

Findings group by **commit pair**, not file pair: four ports fixed in one commit
and the fifth caught a month later is *one* lag, not four rows.

### `releaseCluster` — releases of one package close together

Releases of one package clustered within 3 days. A release is found from npm's
publish times first, then the commits that change a `package.json`'s
`"version"`, and each carries its tag or `MISSING`; commit subjects are the
fallback for a repository with no `package.json`. A tag counts in any of the
common forms: `1.2.3`, `v1.2.3`, `<package>@1.2.3`, and for a package in a
subfolder `<folder or package>-1.2.3`. Two releases of one project in a day
should signal a critical bug, not a release cut too early.

### `burst` — many small commits where one belonged

≥ 4 touches of one file inside 3 days averaging ≤ 40 lines each. Often benign
(an active feature under construction); interesting when the subjects read as
successive corrections of one idea rather than steps in a plan.

### `churn` — a line added, removed, and re-added

Oscillation across **separate** commits. Lines both added and removed inside one
commit are moves or reindents, not churn, and are excluded — without that filter
the detector reports every refactor. Also filtered: lines appearing in more than
three files (boilerplate, not a decision).

The noisiest of the first four. Read the subjects before believing a hit: legitimate
design iteration looks identical to thrash in the diff.

### `assertionEdit` — an existing assertion removed or rewritten

A commit whose test files lose an assertion that it does not put back, the shape of
a test weakened to make a change pass. Each finding carries `withSource`, whether a
source file changed beside it, and those beside a source change sort first. What
counts as a test and as an assertion lives in `test-assertions.mjs`. A line that
only moved or was reindented is left out.

A count never shows weakening: most hits follow a real change, and a commit can
weaken a test while adding more assertions than it removes. Read the lines. Its
blind spots: an assertion's arguments on later lines of a multi-line call go unread,
a check written without an assertion method goes unread, and a reformat that
rewraps a call reads as a rewrite.

## Procedure

1. **Run the scanner** in its own Bash call:

   ```bash
   WORK=$(mktemp -d) && node "${CLAUDE_SKILL_DIR}/process-review.mjs" <repo> --out="$WORK/scan.json"
   ```

   Where `${CLAUDE_SKILL_DIR}` still shows as written, put the folder that holds
   this file in its place.

2. **Read every finding against the actual commits before believing it.** The
   detectors are structural; only `git show <sha>` tells you whether a `churn`
   hit was thrash or a design that legitimately changed its mind twice. Do not
   write a finding up from the scan excerpt.

3. **Dedupe against what is already written.** A `splitChange` hit whose lag is
   already recorded in the project's issues, decisions, or instruction file is
   history, not news. Read them before proposing anything.

4. **Propose where each survivor goes, and let the person place it.** When their
   instructions name a home for rules or work, such as a notes server or a
   tracker, use that one. Otherwise:

   | Finding shape | Proposed home |
   | --- | --- |
   | A lag that a rule would have prevented, in any project | the person's own instruction file, such as `~/.claude/CLAUDE.md` |
   | A lag specific to this project's layout (N ports, N docs) | the project's instruction file, such as `AGENTS.md` or `CLAUDE.md` |
   | A concrete missed change still un-applied | the project's tracker or task list |
   | Ambiguous — thrash or legitimate iteration? | a question to the person, with the commits |

5. **Report** in the session, each finding with the commits you read for it.

## Transcript enrichment (`--with-transcripts`)

Git says a release cluster happened; the transcript says **why**. With the flag,
every commit inside a finding is annotated with the session it was made in and
the user turn that immediately preceded it — so a `releaseCluster` reads:

```
2026-07-23  5dac30bb  New version: 1.16.1.
    driven by: the helper is internal, so this is a patch: 1.16.1.
```

That is the difference between "you released twice" and "here is the reasoning,
judge it". It reads Claude Code's transcripts on this machine,
`~/.claude/projects`; other agents' are not read.

**Coverage is deliberately sparse and the flag is off by default.** Transcripts
are per-machine and shallow — Claude Code deletes old ones — while git reaches
back years. So a missing annotation means "no transcript", never "no cause", and
the enrichment must never be used as a filter.

## What it cannot see

**Git shows what landed, never what was discussed.** A `churn` hit cannot
distinguish an agent thrashing from a design that legitimately reversed twice
after new information. A `burst` cannot tell exploratory work from indecision. A
`splitChange` cannot tell a missed sweep from a deliberate staged rollout.

That is why this is report-only and why step 2 is not optional. The detector
finds *shapes*; only the commits, and sometimes only the person, supply the
meaning. Treating a structural hit as a verdict is the failure this skill would
otherwise cause.

Three more limits worth stating:

- **Squashed or rewritten history hides the signal.** A repo whose branches land
  as single squashed commits shows no bursts and no churn by construction.
- **Renames break content matching.** `git log --follow` is per-path and does not
  compose with the whole-history diff walk, so a file renamed mid-window reads as
  two files.
- **Unwrapping a block re-indents its survivors, which reads as a
  `splitChange`.** Removing a `try`/`catch` (or an `if`) around existing lines
  rewrites them at a shallower indent, so they appear as *additions* in the
  later commit and match the earlier file. The churn detector filters
  same-commit add+remove as moves; `splitChange` has no equivalent across
  commits. **Read `shared lines` before `% overlap`** — a 2-shared-line hit at
  50–67% is the tiny-denominator shape and is usually this artifact or
  boilerplate, while the real hits carry either many shared lines or a
  recognizably class-shaped change.
