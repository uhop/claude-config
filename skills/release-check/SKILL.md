---
name: release-check
description: "Read-only release-readiness assessment for AI-doc-style projects (the AGENTS.md / llms.txt convention) across the fleet. Answers \"are we ready to publish?\" — runs the bundled `release-digest.mjs`, judges whether anything here is worth releasing, picks the tier, and audits docs currency, then reports a verdict and stops. Writes nothing: no version bump, no release notes, no dep bumps, no lockfile. Use when the user asks whether a project is ready to ship, invokes /release-check, or wants to know what a release would involve. The mutating half is /release-prep; companion to /ai-docs-update."
---

# Release Check

Answers one question — **is this project ready to publish, and what would the
release be?** — for any project following the AGENTS.md / llms.txt convention.

**This skill writes nothing.** No version bump, no release notes, no dependency
edits, no lockfile regeneration, no index regeneration. It reads, judges, and
reports. Every problem it finds is reported as a finding, never fixed in place —
fixing is `/release-prep`'s job, and a question about readiness must never
mutate the tree it is asking about.

That is the whole point of the split: "are we ready?" is a question, and it has
to be safe to ask. If the user wants the release actually prepared, that is an
explicit, separate ask — hand off to `/release-prep`.

## Step 0 — Readiness: four questions, not one

[[topics/semver-and-release-cadence]] is canonical for all of this — read it
before answering, don't reconstruct it from memory. The four questions below
are what "are we ready to release?" actually asks.

### 0a — Does anything trigger a release?

Any one of three triggers is enough:

- **Something waits for it:** a change the user can observe as a benefit, such as
  a bugfix, a perf improvement, new functionality, or a corrected behavior.
- **The last release was long ago.** A refresh is then a reason of its own, even
  when new dependencies are all it carries. No length is set for "long ago":
  report the date, `git.lastTagDate`, and the gap, and leave the judgment to the
  user.
- **It is a technical release,** such as a transitional one that the next release
  needs. The user or the project's notes say so; never infer it from the commits.

Internal changes (CI updates, repackaging, dev-dep bumps, dependency syncs,
fleet-conventions sweeps, internal refactors) accumulate while the last release
is recent. They never make a patch by themselves.

The digest's `git.commitsSince` block (step 1) is the change list. Run from a
package below the repository root, it reads that directory's history since the
directory's own `<dir>-<version>` tag. If no commit
is user-observable, and the user has asked for neither a refresh nor a technical
release, the verdict is "nothing waits for a release", with the last release's
date and the gap. Say so and stop; do not reach for a patch to justify the run.
The note's § Negative form is the checklist for this.

### 0b — What tier?

Per the note's tier rule: patch = safe-to-downgrade fix, or a refresh that adds
no API; minor = additive advertised API; major = "practically a new project".
Ask **what the contract requires**, not whether *an* argument exists for the
higher tier — there always is one, so that question ratchets upward every time.
Reachability is not API.

### 0c — Is the work finished?

**An exhausted queue is the trigger.** Releasing mid-body-of-work is the thing
to avoid, so check the project's queue rather than assuming:

```
~/.claude/skills/pc-notes/queue-items.mjs list <name>   # either shape of queue
```

- **Active must hold no actionable item.** One that is genuinely blocked or
  deferred pending an external trigger does not block the release — say which,
  and why, rather than reporting an empty check.
- **Sweep the Backlog for ride-alongs.** If small items could land in the same
  patch or minor, doing them first is better than a second release next week.
- **A multi-phase change ships whole.** Don't release between phase 1 and
  phase 2 unless phase 1 independently fixes something important and urgent on
  its own.
- **Two natural exceptions:** a "rewrite everything"-shaped Backlog item is a
  wall to release *against*, not a blocker; and a planned major is a hard wall
  — nothing rides along into it late.

### 0d — What else should ride along, and what would churn?

**Surface everything known-but-unqueued, now** — before the release, not after.
Anything this session turned up and didn't file, any defect *class* only
partially swept, any adjacent item you can see but nobody has written down:
name it here and propose queueing it. The agent sitting on unfiled work at the
moment the release decision is made is what manufactures a false "done", and
the follow-up release lands within the hour.

If you can see work that *should* exist but doesn't yet — a gap the release
makes obvious, a sibling of the thing just fixed — **suggest it now**. Waiting
until after the tag is what turns one release into three.

The goal behind 0c and 0d is **avoiding version and package churn**. Batching
beats a stream of releases; two releases of the same project in one day should
be an exception that was surfaced in advance, never a same-day repeat caused by
cutting the first one early.

## Step 1 — Run the digest

```bash
~/.claude/skills/release-check/release-digest.mjs        # from the project root
```

One JSON report, each check `ok | action | skip | error`; exit 1 when
anything needs attention (run it solo or `|| true` in parallel Bash batches).
`--no-network` skips the `npm outdated` registry call and the read of CI's runs
and lists both under `summary.unchecked`, so an offline digest is never clean:
a skipped check is not a pass. The wiki index joins them when npm has no cached
builder to check it with. It probes: last tag, its date, and the
commits since (step 0's input), `.d.ts` sidecar pairing + `@ts-self-types`
directives, the names each module exports against the names its sidecar declares
(`sidecarExports`, read by the project's own `tsc`, so no module runs), the
retired-artifact removable set (mirrors, uppercase COPILOT,
`.windsurf/`, promoted-skill `.claude/commands/` copies), AI-docs presence,
`package.json` `files` / `exports` / `bin` modes, project metadata
(`description`, `keywords`, and the npm-link fields `repository` / `homepage` /
`bugs` / `funding` — `pkgMeta.absent` names any that are missing),
LICENSE year, release-notes surfaces, the wiki search index against a rebuild of
it (`wiki-index.sh --check`, which reads the project files it folds in too),
dependency freshness (`depsOutdated`: an installed version behind, and a declared
range floor behind, which `npm outdated` structurally cannot see — each item
carries `reason: "installedBehind" | "declaredFloorBehind"` and the `declared`
range; `held` names newer versions that wait, under three days old or, with
`refusedBy`, outside the peer range of a package named there, and are no reason to
hold a release; an `error` that names packages not installed wants
`npm ci` first; see [[topics/dep-version-freshness]]),
lockfile-version sync, which test gates exist, what a push to this branch fires
and what CI says of the pushed commit (`ci`), what changed for users since the
last tag (`typeSurface`, `testAssertions`, `testSetup`), the paths a wiki
page's code names (`wikiPaths`), and the
`npm pack --dry-run` tarball diff (required contents present, authoring-side
files absent — see [[topics/tarball-ai-docs-convention]] and
[[topics/full-path-imports-for-runtime-portability]] for the rules the
`pkgFiles` / `pkgExports` checks encode).

What the repository is decides what applies. A `private` package skips
`pkgFiles`, `pkgMeta`, and `tarball`, since npm never publishes it; `AGENTS.md`
is the only AI doc it needs, and when it is also `UNLICENSED`, it needs no
`LICENSE` file. A
repository with a Claude Code marketplace (`.claude-plugin/marketplace.json`)
gets `pluginManifests`: `claude plugin validate` on the marketplace's manifest
and on each plugin kept in the repository. When its package has no version, a
lone plugin's is the release's.

The digest is itself read-only — it probes and reports, so running it costs
nothing but time.

**Read every check `summary.review` names**, since none of them stops a clean
digest and each is yours to judge:

- `typeSurface` diffs the package's `.d.ts` files since the last tag: `added`,
  `changed`, and `removed` names, and `unmentioned`, the names the new release's
  notes do not carry, every one of them until the notes are written. An addition
  is material for 0a and a minor for 0b, and a removal is breaking. A README may
  name a theme and not its items ([[topics/two-tier-release-notes]]), so judge
  whether a name is covered. `fixCommitsAddingSurface` names a commit whose
  subject says fix and whose diff adds public surface: say so in the verdict.
  `defaults` holds the changed lines that speak of a default, for Step 2's
  question on defaults.
- `testAssertions` lists existing assertions removed or rewritten since the last
  tag, apart from added ones and moved ones. Each is a candidate for a change
  that breaks our own tests, which is what calling it breaking means
  ([[topics/semver-and-release-cadence]]): name the behavior it pinned, or say
  why it pinned none.
- `testSetup` lists the changes since the last tag to what the tests share: a
  file in a test folder that a test of the last release, or `package.json`,
  loads, and that is no test by its name. A setup that now pins an option, a
  store, or a clock can hide a changed behavior from every assertion, so for each
  line that sets one, say which default it stands in for. Setup inside a test's
  own file is not listed.
- `wikiPaths` reads the code in `wiki/*.md`, old versions' pages and release
  notes aside. `unresolved` is a path under one of the repository's directories
  that resolves to nothing, and `partialListings` is a page naming three or more
  files of a directory and leaving others out. A page can show a path in the
  reader's own project, so judge each: a stale one is a docs-currency finding,
  and an example needs nothing.

**Report every `action` as a finding**, with four judgment notes:

- `sidecarExports` lists what a TypeScript user meets. An `undeclared` name is
  one they can't import, though JavaScript users can: declare it, or stop
  exporting a private one that no release has carried. An `unexported` name
  compiles and then fails when the module loads: export it, or take it out of the
  sidecar. A sidecar with no `export {}` exports each of its top-level
  declarations, so a private helper there is listed too, and adding `export {};`
  settles it. Each fix is a ride-along. An `error` with `unread` names an
  `export *` that does not resolve, which hides names from the comparison: run
  `npm ci`, or fix the import.
- `pkgExports.flagged` entries may be documented project deviations — check
  `decisions.md` before calling one a problem.
- `ci` reads the pushed commit: name every entry in `head.notGreen`, and say a
  run is pending while `head.pending` is true, never green. A commit pushed after
  this check changes the answer, and `head.unpushed` counts the commits with no
  result yet.
- `binModes` is tidy, not load-bearing — npm sets the executable bit on
  install; a `npx` "command not found" is almost never a mode-bit problem
  (usual real cause: running `npx <pkg>@<version>` from inside the package's
  own repo — see [[topics/npx-command-not-found-from-own-repo]]).

## Step 2 — Docs currency (judgment the digest can't do)

Read and report; do not edit. A stale doc found here is a line item in the
verdict, and `/release-prep` fixes it.

- `ARCHITECTURE.md` reflects structural changes; `AGENTS.md` reflects rule /
  workflow changes.
- `llms.txt` / `llms-full.txt` are current with the API (`/ai-docs-update`
  refreshes them). If the project has a wiki, `wiki/Home.md` links all relevant
  pages.
- `description` / `keywords` in `package.json` still describe the project (the
  digest only checks presence, not accuracy — that judgment is yours). A
  `pkgMeta` action naming `repository` / `homepage` / `bugs` is not cosmetic:
  `repository` is what npm renders as the source link and what provenance
  attests against, so without it the package page points nowhere.
- **Name every default that changed since the last tag.** A user who upgrades
  without editing a line meets a changed default, so it is a behavior change even
  when no test broke. Read `typeSurface.defaults` and `testSetup`, then the
  source diff for an initial value, a parameter's default, and a fallback, since
  a type file may not state them. For each one, say what a caller who sets nothing
  got before and gets in this release, weigh it in 0b, and check that the docs
  and the release notes say so.
- **Grep the docs for absolutes this release's features falsified.** Presence is
  not currency: adding a capability and documenting it *somewhere* leaves every
  sentence written when the old behaviour was the only behaviour, and those
  sentences are now wrong. For each feature in the change list, name the claim
  it contradicts and grep the whole doc set for it — leads, taglines, blockquote
  summaries, and the wiki Home paragraph, which are exactly the prose nobody
  re-reads because it was right for years. The tell is an absolute — *all*,
  *every*, *a single*, *always*, *never* — next to a behaviour that just became
  conditional.
- **The mirror case: enumerated lists under-report when a guarantee _widens_.**
  The rule above catches prose that over-claims after a behaviour narrowed; the
  same currency gap runs the other way, and it hides better, because nothing in
  the docs has become false. A doc that lists what degrades, what is retried,
  what is contained — "bundler trouble, missing parts, and absent features" —
  silently under-promises the moment a release adds a member, and the reader
  never learns about the guarantee they would most want to rely on. The tell is
  an *enumeration* standing next to a behaviour this release extended, so grep
  for the list rather than for an absolute, and ask of each: is this set still
  complete? Such a list may never name the feature. Write down what the extended
  behaviour now emits, counts, or stores, such as event names, counters, and
  cache entries, and grep for those beside the feature's name: a page that says
  which events a cache hit fires is incomplete once another path fires them.
  Run this again after the last commit: a clean first run proves nothing about
  the docs after it.
- **Read every runnable snippet as someone pasting it, not as someone
  proofreading it.** Ask what the reader gets if they copy it verbatim: does it
  mount where they expect, is every identifier either defined or obviously a
  placeholder, does the happy path actually work? Snippet review defaults to
  scanning for *staleness* against the current API, which a snippet that was
  never right passes forever. Cross-check snippets that appear in more than one
  file against each other; a divergence usually means one of them is the wrong
  one.
- **No pointers into private or unpublished projects.** A package about to go
  public must carry no `dependencies` / `devDependencies` entry on a package
  that is not on npm, and no README / docs / example naming a private repo or a
  local filesystem path (`~/Open/<proj>`). Each breaks a different consumer:
  `npm i` fails on the first, the reader hits a 404 on the second. Load the
  private one dynamically (guarded `await import()`) and refer to it by name
  only.

## Step 3 — Verdict, then stop

Report:

- **Ready or not**, in the first line. When 0c found ride-along candidates,
  the first line says so — "ready after you decide on N ride-alongs", never a
  bare "ready".
- **Recommended tier** and the one-line reason, which names the trigger from 0a.
  When 0a came up empty: "nothing waits for a release", the last release's date,
  and the gap.
- **Unchecked checks**, each by name with why ("dependencies: not checked,
  offline"); a verdict over an unchecked digest is not "ready".
- **Queue state**: what is Active, what in the Backlog is actionable, and for
  each item left behind, why it does not block — never a bare "queue is clean".
- **Ride-alongs and unqueued work**: what could land in this release instead of
  the next one, and anything known-but-unfiled, stated as a proposal to queue.
- **The ride-along decision, asked here.** When there is at least one candidate,
  end the report with an `AskUserQuestion`: one multi-select question listing
  each candidate, plus "none". Asking changes nothing on disk, so it belongs to
  this read-only skill; `/release-prep` then takes the answer as given and does
  not ask again. A candidate framed as "optional" in the prose and raised as a
  question only at prep time reads as a surprise after a "ready" verdict.
- **What `/release-prep` would do**: the version it would land on, the digest
  `action` items it would clear, the docs it would fix, the deps it would bump.
- **Blockers** that `/release-prep` cannot clear on its own (failing gates, a
  private-dependency pointer, an undecided design question, an unfinished phase).

Then **stop**. Do not bump the version, write release notes, touch
dependencies, regenerate the lockfile or the wiki index, or run the gates as a
side effect. If the report makes the release look obviously right, say so and
name `/release-prep` — the decision is still the user's to make out loud.
