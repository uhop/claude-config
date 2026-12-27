---
name: release-prep
description: Prepare a release for AI-doc-style projects (the AGENTS.md / llms.txt convention) across the fleet — version bump, two-tier release notes, dependency sweep, lockfile regeneration, wiki search index, and the full test matrix, ending in a clean digest. Mutates the working tree, so it runs only on an explicit ask to prepare or cut a release; a question about readiness is /release-check instead. Never commits, tags, or publishes. Use when the user says to prepare/cut a release or invokes /release-prep. Companion to /release-check and /ai-docs-update.
---

# Release Prep

Takes a project from "the check says we're ready" to "everything is staged for
the user to review, commit, tag, and publish."

**This skill writes.** Version bump, release notes, dependency edits, lockfile,
wiki search index. That is why its precondition is stricter than
`/release-check`'s, and why the two are separate skills at all.

## Step 0 — Precondition: an explicit ask to prepare a release

The user must have asked, in this turn, for the release to be **prepared or
cut** — "prepare the release", "cut 1.8.0", "let's release this",
`/release-prep`. That is the ask; nothing else is.

What is **not** the ask, and must route to `/release-check` instead:

- "are we ready to publish?" / "can we ship this?" / "is this releasable?" —
  questions about state. Answering a question by changing state is the exact
  failure this split exists to prevent.
- an unreleased changeset on `main`, however tempting.
- a docket or task list saying a release is pending — including one the agent
  wrote itself.
- a generic "deal with it" / "finish up" / "what's next".

The release decision *and its timing* are the user's; he may deliberately batch
more work before cutting a version. When the ask isn't explicit, run
`/release-check`, report, and stop.

## Step 1 — Run `/release-check` first

Run the read-only assessment end to end and take its output as this skill's
input: the tier, the digest `action` list, the docs-currency findings, and any
blockers. If the check's verdict is "nothing waits for a release", go on when the
user asked for a refresh or a technical release. Otherwise stop, report the last
release's date and the gap, and ask whether this is one of the two; do not
manufacture a patch to justify the run.

A blocker the check flagged (failing gate, private-dependency pointer,
undecided design question, an unfinished phase of a multi-phase change) is
resolved before anything below, or reported and the prep abandoned. Do not prep
on top of a known blocker.

The check's queue and ride-along findings (its 0c/0d) are decisions for the
user, not for this skill to overrule. The check asks the ride-along question
itself (its Step 3); take that answer as given. Ask here only when no check in
this session settled it, such as a prep run cold. Releasing past an unasked
ride-along is what causes the same-day second release.

## Step 1b — Ride-alongs first, one commit each

When the user takes a ride-along, land it **before** anything below, as a change
he can commit on its own: the code and its test, nothing from the steps that
follow. Stop after each one with "commit this" and continue the prep on his go;
when he is not around, leave a per-commit path plan whose path sets do not
overlap. The version bump, release notes, docs-currency fixes, dependency sweep,
lockfile, and wiki index then form the **last** commit. A bump commit that also
carries a fix hides the fix in the history.

**A wiki ride-along shares `search-index.json` with the release notes**, so when
he is not around, stage it instead of planning its paths. Before you edit the
notes or the README, format the ride-along's page, run
`~/.claude/skills/wiki-index/wiki-index.sh <wiki-dir>`, and stage the page and
the index in the wiki. Its commit is then what is staged. If the release edits
are already in the tree, copy them out, restore those files to `HEAD`, take the
same steps, and copy them back. Do the same for any other generated file that
two commits share. Only one ride-along can wait staged: a second one that
touches the same file waits for his commit.

## Step 2 — Version bump

Bump `version` in `package.json` per the tier the check picked. A plugin
repository keeps it in its plugins' manifests instead: bump each one the digest's
`pluginManifests` lists, and every other harness's copy
(`git grep -n '"version": "<the old version>"'`).

## Step 3 — Release history (two-tier) + version-tied docs

Check **both** locations and update each one that exists — they serve
different audiences ([[topics/two-tier-release-notes]]):

- `README.md` — **cliff-notes**: the 1–2–3 most memorable items for users,
  comma-separated. Optional `Thx [Contributor](https://github.com/handle)`
  credit. No internal changes, devDep bumps, test counts, or CI moves. **One
  footer line at the bottom of the section** (after the bullet list, blank
  line before it, once per section) linking the wiki release notes — omit the
  footer entirely when no wiki Release-notes page exists.
- `wiki/Release-notes.md` — the canonical longer-form history: a paragraph per
  substantive release with **bold** feature names, internal changes,
  calibration notes, credits; per-release date in the heading (dates from
  `git for-each-ref --sort=-creatordate --format='%(refname:short)
  %(creatordate:short)' refs/tags`). The wiki submodule gets its own commit +
  parent-pointer bump. If the page doesn't exist yet, create it starting with
  the *current* release, reproduce older README entries under "Earlier
  releases" (don't backfill detail you don't have), then trim the README entry
  to cliff-notes density. Never update only the README.

Write the notes with the digest's `typeSurface`, `testAssertions`, and
`testSetup` open. Each name in `added` or `changed` goes in the wiki entry, or
under a theme the entry states, and each entry in `testAssertions.removed` is
either a behavior change the notes call breaking or one you can say pinned no
behavior. Each default the check found changed is a behavior change too: the
notes say what a caller who sets nothing gets now. A prep that drops one says so
in its report, with the reason.

Fix the docs-currency findings the check reported here too — the falsified
absolutes and the under-reporting enumerations. They are release-blocking in
the sense that they ship wrong the moment the tag lands.

**Version-tied user docs default to docs-lead**: if any change in this release
inverts a claim in other published-version-tied docs (wiki API/guide pages,
migration guides, perf claims), update those ahead of the tag too — a claim
wrong about the *direction* of a change misleads worse than a dated one.
Avoid version-specific numbers when the bump isn't final. Docs-follow is the
exception (release uncertain/far-off, or the lead would actively mislead
published-version users). See [[topics/docs-lead-vs-follow-release]].

Put this version's number in place of each "the next release" on the wiki's
pages: `command grep -rniE 'next release|unreleased' wiki --include='*.md'`.

## Step 4 — Raise the dependencies and the lockfile

After every other `package.json` edit, step 2's version bump included, run:

```bash
~/.claude/skills/release-prep/refresh-deps.mjs
```

It raises every range to the version the digest's `depsOutdated` names, deletes
`node_modules` and the lockfile, installs, and audits. Run it even when nothing
is behind: the lockfile records the package version too. A version waits until
it is three days old, except one of our own packages and a security fix. Don't
raise a range with `npm install <pkg>@latest`, which skips that wait.

Read its answer:

- `changed` with `major: true`: read that package's release notes for what it
  breaks, and look for it here.
- `left`: ranges it doesn't write, such as a disjunction. Edit them by hand, then
  run it again.
- `young`: versions under three days old that `package.json` already asked for.
  `security`: versions taken early for a fix. Name both in the report, with
  `held`, the newer versions still waiting. One with `refusedBy` waits for a
  release of each package named there whose peer range accepts it; the refresh
  took the newest version they accept now.
- `backwards`: packages whose locked version went down. Say why in the report.
- `audit.after`: anything left has no fix it could install. `null` means the
  registry gave no audit: run `npm audit` again later.
- `error`: the package files are as they were. Report it, and don't go on.

When the project generates files from its packages, such as drawings, templates,
or bundles, build them with the old lockfile and the new one, and compare:
[[topics/dep-version-freshness]] says how.

## Step 5 — Run the gates

```bash
~/.claude/skills/release-prep/run-gates.mjs
```

It runs each gate the digest's `testMatrix` lists and reads its exit code. For a
gate in `failed`, read its whole `log`. For one in `uncounted`, read its output to
see that tests ran. After a Prettier update, `lint` can fail on new formatting:
run `npm run lint:fix`, review the diff, and run the gates again. Run one again
with its name, `run-gates.mjs . lint`. Leave a gate out only on a deviation the
project documents, and name it in the report.

## Step 6 — Regenerate the wiki search index, last

After every wiki edit **and after the formatter has run over them**, run
`~/.claude/skills/wiki-index/wiki-index.sh <wiki-dir>`. Order matters —
regenerating before `prettier --write` touches a wiki page re-stales the index
immediately, and the digest's `wikiSearchIndex` check will flag it on the
re-run. Leave this rebuild unstaged when step 1b staged a ride-along: the staged
index belongs to that commit, and this one to the last.

## Step 7 — Re-run the digest

After all edits, the digest must come back clean (`summary.clean: true`) —
this re-verifies the tarball against the bumped version and the regenerated
lockfile in one shot. `ci` is the one check a prep cannot clean, since it reads
a remote: step 9 reports it. `summary.review` is not part of clean: read
`typeSurface.unmentioned` against the notes you wrote.

## Step 8 — Project-specific release steps

If the digest flags `agentsReleasingSection` or `releaseCheckLocal`,
perform those steps too — they extend this checklist rather than replacing it
(the project carries only its delta; no fork to drift). Example: a
native-addon project verifying its tag-triggered CI binary build.

## Step 9 — Stop and report

Report the digest summary, gates run, notes written, and the full list of
uncommitted paths in every repo touched (parent + wiki submodule, wiki commit
before the parent pointer bump), grouped in commit order: each ride-along
(already committed under step 1b, its own path set, or what is staged), then
the wiki commit, then the parent commit that carries the bump, notes, lockfile,
and pointer. For a staged ride-along, say that its commit takes no `git add`,
since an `add` first merges it with the release commit. Do **not** commit, tag,
or publish — the user commits, tags, and publishes after their own review.

Report CI on what is already pushed, from step 7's `checks.ci.head`. Name every
entry in `notGreen`, with its jobs. While `pending` is true, say the run is
pending, never green. `noRuns` with a workflow a push fires means no result
exists for that commit. `unpushed` counts the commits with no result yet. A red
run stops the release: reproduce it on the failed configuration and fix it
locally ([[topics/ci-scope-convention]]).

End the report with the order after his commits, taken from `checks.ci`:

- **`waitCommands` holds a command:** push the release commit, wait for each
  run to finish green, and only then tag and publish. A red run stops the
  release before `npm publish`. Hand him the commands as the digest wrote them,
  in one block, to run a few seconds after the push, when GitHub has registered
  the run; `--exit-status` makes a watch exit non-zero on a failed run. A
  workflow with `pathFilter: true` can fire no run for a release commit outside
  its paths: read its filter and say which it is.
- **`waitCommands` is empty:** the push fires no CI run here, as in a repository
  that runs its tests on pull requests alone. Say so, name the local gates that
  stand in, from `testMatrix.gates`, and give the order as push, tag, and
  publish. Offer `dispatchCommands` as a choice when it holds one.

