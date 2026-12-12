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
`/release-check`, report, and stop. (Origin: 2026-07-08 — an agent-authored
"housekeeping" docket label turned "deal with both housekeeping items" into an
unrequested 1.2.0 prep. Reinforced 2026-08-18 — "are we ready to publish?" was
read as a release ask and produced a full unrequested prep.)

## Step 1 — Run `/release-check` first

Run the read-only assessment end to end and take its output as this skill's
input: the tier, the digest `action` list, the docs-currency findings, and any
blockers. If the check's verdict is "nothing user-observable — no release",
stop and report that; do not manufacture a patch to justify the run.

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

When the user takes a ride-along, land it **before** anything below, as a
change he can commit on its own: the code and its test, nothing from the
steps that follow. Stop after each one with "commit this" and continue the
prep on his go; when he is not around, leave a per-commit path plan whose
path sets do not overlap. The version bump, release notes, docs-currency
fixes, dependency sweep, lockfile, and wiki index then form the **last**
commit. A bump commit that also carries a fix hides the fix in the history.
(Ruled 2026-09-08, install-artifact-from-github 1.8.1: the rebuild-message
ride-along, the bump, and the notes were staged as one change; Eugene split
them himself and asked that every prep sequence them this way — *"I would
prefer if all ride-alones were separate commits and the version bump and
final doc updates were the last commit. This way it is easy to track
changes."*)

## Step 2 — Version bump

Bump `version` in `package.json` per the tier the check picked. A plugin
repository keeps it in its plugins' manifests instead: bump each one the digest's
`plugin_manifests` lists, and every other harness's copy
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

Write the notes with the digest's `type_surface` and `test_assertions` open. Each
name in `added` or `changed` goes in the wiki entry, or under a theme the entry
states, and each entry in `test_assertions.removed` is either a behavior change
the notes call breaking or one you can say pinned no behavior. A prep that drops
one says so in its report, with the reason.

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

## Step 4 — Dependency sweep (hand-edit, then regen)

For every `deps_outdated` item, **hand-edit `package.json`** to the latest —
including the `reason: "declared_floor_behind"` ones, where the installed tree
is already current and only the declared range lags; raise the floor to the
version in `latest` —
majors included, in-range patches included (leaving them ships stale deps and
the next release-check sees the same diff). Land these edits alongside step 2's
version bump as one reviewable batch. Do **not** use `npm install <pkg>@latest
--save*` — it interleaves a `package.json` rewrite with an implicit lockfile
regen; the hand-edit-then-regen order is the pipeline this skill assumes. Full
rationale: [[dep-version-freshness]].

## Step 5 — Regenerate the lockfile (unconditional)

After all `package.json` edits: `npm install` (or `--package-lock-only`).
Unconditional even with nothing bumped — the lockfile records the package
version at root + self entries, and step 2 alone made those stale. Verify the
diff is minimal when no deps changed. Then re-run `npm run lint` — toolchain
patches occasionally introduce new style rules; `npm run lint:fix` and review.

## Step 6 — Run the test matrix

Run every gate the digest's `test_matrix.gates` lists: `npm test` is the
floor; `test:bun`, `test:deno`, `test:browser`, `ts-check`, `js-check` where
present ([[topics/js-runtime-matrix]]). Skip a runner only on a documented
project deviation (note it in the report).

## Step 7 — Regenerate the wiki search index, last

After every wiki edit **and after the formatter has run over them**, run
`~/.claude/skills/wiki-index/wiki-index.sh <wiki-dir>`. Order matters —
regenerating before `prettier --write` touches a wiki page re-stales the index
immediately, and the digest's `wiki_search_index` check will flag it on the
re-run. (Hit 2026-08-18.)

## Step 8 — Re-run the digest

After all edits, the digest must come back clean (`summary.clean: true`) —
this re-verifies the tarball against the bumped version and the regenerated
lockfile in one shot. `ci` is the one check a prep cannot clean, since it reads
a remote: step 10 reports it. `summary.review` is not part of clean: read
`type_surface.unmentioned` against the notes you wrote.

## Step 9 — Project-specific release steps

If the digest flags `agents_releasing_section` or `release_check_local`,
perform those steps too — they extend this checklist rather than replacing it
(the project carries only its delta; no fork to drift). Example: a
native-addon project verifying its tag-triggered CI binary build.

## Step 10 — Stop and report

Report the digest summary, gates run, notes written, and the full list of
uncommitted paths in every repo touched (parent + wiki submodule, wiki commit
before the parent pointer bump), grouped in commit order: each ride-along
(already committed under step 1b, or its own path set), then the wiki
commit, then the parent commit that carries the bump, notes, lockfile, and
pointer. Do **not** commit, tag, or publish — the user commits, tags, and
publishes after their own review.

Report CI on what is already pushed, from step 8's `checks.ci.head`. Name every
entry in `not_green`, with its jobs. While `pending` is true, say the run is
pending, never green. `no_runs` with a workflow a push fires means no result
exists for that commit. `unpushed` counts the commits with no result yet. A red
run stops the release: reproduce it on the failed configuration and fix it
locally ([[topics/ci-scope-convention]]). (Origin: tape-six 1.18.0, 2026-10-22 —
a prep began while the run on the commits it released was still going, and a
side agent flagged it.)

End the report with the order after his commits, taken from `checks.ci`:

- **`wait_commands` holds a command:** push the release commit, wait for each
  run to finish green, and only then tag and publish. A red run stops the
  release before `npm publish`. Hand him the commands as the digest wrote them,
  in one block, to run a few seconds after the push, when GitHub has registered
  the run; `--exit-status` makes a watch exit non-zero on a failed run. A
  workflow with `path_filter: true` can fire no run for a release commit outside
  its paths: read its filter and say which it is.
- **`wait_commands` is empty:** the push fires no CI run here, as in a repository
  that runs its tests on pull requests alone. Say so, name the local gates that
  stand in, from `test_matrix.gates`, and give the order as push, tag, and
  publish. Offer `dispatch_commands` as a choice when it holds one.

(Origin: tape-six 1.18.0, 2026-10-22 — the CI run on the release commit
failed on Node 24 macOS after the package was published, and nothing in the
flow waited for it. Eugene: _"of course, nobody notified me before
publishing"_. vault-storage's 0.19.0 adapter prep, 2026-10-28 — a handed wait
failed with `HTTP 404`, since that repository's tests run on pull requests and
manual dispatch alone. Eugene: _"Do we even have a CI for it?"_)
