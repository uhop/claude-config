---
name: fleet-status
description: "Collect the GitHub-side state of fleet repositories — security advisories (a CVE landing on a known GHSA), issues, PRs, discussions and the movement on them (comments, reactions), forks with the forker's login, star and watcher counts, releases, Dependabot and code-scanning alert counts, the last CI conclusion — plus npm numbers for every package the account publishes (weekly downloads, top versions, deps.dev dependents, an all-time total) and each package's place in the `fleet-deps` graph; diff it against the per-project baseline in Program Clerk, file review-the-change items on each project's queue, and advance the baseline. Use when the user invokes /fleet-status (the fleet sweep), /fleet-status OWNER/NAME (one repository), or /fleet-status show (the dashboard in chat: the stored state and movement of one repository or the fleet, no GitHub access). Backed by `fleet-status.mjs` (read-only `gh api`, github.com only) on the Program Clerk plugin's GitHub collector, which /pickup also runs."
user_invocable: true
---

# Fleet status — GitHub changes across the fleet

Answers one question for the fleet, or for the repository you are in: **what changed on
GitHub since the last look?** The script collects and diffs; you read the events, write the
pre-reviews, and decide what deserves attention. Analysis only: no replies, no repository
changes (`projects/agent-workflow/feedback` 2026-08-27). Eugene posts and decides.

Design record: the `/fleet-status` item in `projects/agent-workflow/queue.md` (filed and ruled
2026-08-28). Origin: stream-json 3.6.0, where issue #216 and two private advisories were only
found by opening the repository by hand.

## What it tracks

Per repository, all read-only through `gh api`:

- **Security advisories** — `state`, `cveId`, `severity`, `publishedAt`. GitHub exposes no
  "CVE requested" flag; the trackable event is `cveId` flipping from `null` on a known GHSA.
- **Issues, PRs, discussions, and movement on them** — new items, state changes (open, closed,
  merged), comments (with who commented last), reactions on the item and on its comments. Bot
  authors are flagged, not dropped: a GitHub App (`dependabot[bot]`, typed `Bot`) and, since
  2026-09-14, the legacy bot accounts that are plain users (`snyk-bot`, `gitter-badger`, and a few
  more in the script's `LEGACY_BOTS`); discussions carry the flag too. Since 2026-09-14 each item also stores
  its `assignees` and whether the collecting account (the snapshot's `ghUser`) answered it:
  `ownerCommented` (a comment anywhere in the thread) and `ownerReacted` (a reaction on the item
  itself), each `null` when the run could not tell — a comment scan past the cap, a failed read.
  For an issue or PR the reaction costs one extra read, made only for an open item with any
  reactions; for a discussion the GraphQL query answers both (`viewerDidAuthor`,
  `reactionGroups.viewerHasReacted`). `/ui/fleet` uses them to mark new items from people
  that are still unanswered.
- **Forks, with the forker's login** — one sorted call; removed forks show as removals.
- **Watchers, with the login** (2026-09-05) — one paged call per repository, made only when the
  count moved or no list is stored yet, so `watcher.new` names the account. A watcher
  subscribes to notifications, which is why the two spam accounts that subscribed to
  stream-chain on 2026-09-02 deserved names where a star would not.
- **Stars** — counts and deltas. `--star-logins` fetches the stargazer set (paged, 100 per page)
  for per-login events; count-only is the floor, ruled 2026-08-28.
- **Releases** — the GitHub release object (new, draft published), not tags: tags and npm
  publishes are the drift check's.
- **Alerts and checks** — open Dependabot and code-scanning alert counts by severity, and the
  conclusion of the default branch's newest commit with a workflow run that isn't Dependabot's
  updater (those run as `event: dynamic` and are often the newest run) or a fork's pull request
  from a branch of the same name. A pull request merged into the default branch after that run
  stands in with its runs on its final commit, and `ci.pullRequest` names it (`number`,
  `mergedAt`): a repository that tests pull requests alone (vault-storage since its D169) has no
  run of its own on the branch. A commit's runs read as one: each workflow's newest run counts,
  and one that did not succeed wins, so a passing style check never hides failing tests. With no
  run found, `ci` is null: a repository with no active `.github/workflows/` file has no CI, while
  one with such a file records a partial error (`where: ci`, naming the files), since the reader
  missed its runs. A repository with the feature turned off reports `unavailable`, not an error.

- **Packages** (approved 2026-09-14) — every package the npm account publishes, found with the
  registry's maintainer search and mapped to a project through its `repository` URL (the project
  whose `trackers:` names it, else `<owner>-<repo>` for a non-fleet owner; `--cwd` and `--repo`
  take the packages that map to their project, so a package still naming a repository the project
  left stays with it, as `@uhop/vault-storage-mcp` does after D139), plus every
  `package.json` in dotfiles' `fleet-deps --json` graph. Per published package: the latest
  version and its publish date; the last 7 days' downloads with their dates and 52 weekly
  totals, rebuilt from npm every run; the publishes inside that window; the top five versions
  by last week's downloads with the split by major, read only at 100 or more downloads a week,
  below which the split is mirror traffic; direct dependents from deps.dev, summed over every
  version, with the per-version counts and a history of one point per collection day that only
  the baseline keeps; and an all-time total since the first publish or 2015-01-10, whichever is
  later. Per package in the graph: its update level, what it uses, what uses it, and every
  transitive dependent in update order. The account comes from `--npm-user`, else from the
  publisher of a graph package whose manifest points back at its fleet repository.

Not tracked, by ruling: commits and pushes (`git` and `/pc check` cover them), GitHub's
"Used by" (no REST or GraphQL surface exists, and scraping the page was ruled out), and
dependents' names (deps.dev returns counts only, and npmjs.com's list needs a spoofed browser
user agent).

**Private repositories** are collected only when a project declares one in the `trackers:` list of
its `queue.md` (vault-storage D95), ruled 2026-10-06; the 2026-08-28 ruling had left every
private repository out. A declared private repository is collected like a public one, except that
its advisories are not read (GitHub answers 404 for a private repository's). An alert count reads
`unavailable` where GitHub answers 403, as it does when the repository has that feature off.

## Invocation

Three forms, all through the same script:

```bash
S=~/.claude/skills/fleet-status/fleet-status.mjs
WORK=$(mktemp -d)
"$S" collect --cwd --out "$WORK/github.json"                  # the repository you are in
"$S" collect --repo OWNER/NAME --out "$WORK/github.json"      # one repository by name
"$S" collect --fleet --out "$WORK/github.json"                # every public repository, plus the declared ones
```

- `--cwd` resolves the repository from `origin`, and the project from `--project`, else the
  plugin's answer for the repository's address (`projectAt`), never the folder's name. **Safety gate:** a remote that isn't github.com, no remote, or a private
  repository the project's `trackers:` does not name (read from the repository metadata; `--fleet`
  applies it at enumeration) writes `{skipped: true, reason}` and exits `0`. Say nothing about it
  in a resume.
- `--repo OWNER/NAME` without `--project` takes the project whose `trackers:` names the
  repository, else the repository name.
- `--fleet` enumerates `gh repo list` for the authenticated account (`--owner` to override):
  public, not archived, not a fork; 51 repositories on 2026-08-28. The project name is the
  repository name; 15 of the 51 had no `projects/<name>/` folder that day, and the first
  `commit` writes their baseline files. Then it adds every repository a project's `trackers:`
  names, under that project, whatever its owner or visibility (one Program Clerk read per project). A
  project holds one GitHub baseline, so a declaration whose project already collects another
  repository is left out with a line on stderr.
- A stored baseline of another repository (the project moved) counts as none: the run is a first
  run, and its entry carries `replacedBaseline` with the old repository.
- `--show` prints the full text view after collecting: one block per repository — stars, forks,
  watchers, open counts, CI; alert counts; every advisory with its CVE or `no CVE`; open issues,
  PRs, and discussions with author, comments, reactions, and the last commenter; the latest
  release; then `changes since <baseline time>` as event lines, or `none`. `--brief` prints the
  brief (§ The brief). Without `--out` either replaces the JSON on stdout, so
  `fleet-status.mjs collect --cwd --brief` is the one-command look at a repository.
  `fleet-status.mjs show FILE [--brief]` renders a collected file the same way, with no GitHub
  or Program Clerk access.
- **Stored views, no GitHub access.** `fleet-status.mjs show --cwd` (or `--repo OWNER/NAME`, or
  `--project NAME`) renders the stored baseline — the state as of the last commit, marked
  `stored baseline as collected <time>` — followed by that repository's movement from the stored
  runs (§ Baseline storage), and says so when a project has no baseline yet.
  `fleet-status.mjs show --fleet` renders the brief over every stored run in the window, and
  `show --fleet --table` a Markdown table of standing counts per repository from every baseline:
  open issues, PRs, and discussions, stars, forks, published advisories (and how many lack a
  CVE), open alert counts, the last CI conclusion, and when it was collected. `--since WHEN` (an
  ISO date or time, or days back such as `7d`; default `7d` for the fleet, `30d` for one
  repository) or `--runs N` picks the runs.
- The dotfiles shim `fleet-status` (`private_dot_local/bin/executable_fleet-status`) runs the
  same script from any shell on a host with claude-config installed.
- `--no-packages` skips the packages pass, and a commit then leaves `packages.json` as it is.
  The Program Clerk plugin's `/pickup` reads no packages, so only a run of this skill moves the
  package numbers (vault-storage D598). `--packages-only` skips the GitHub reads (the private
  gate still runs for `--cwd` and `--repo`) and its commit writes only `packages.json`, never
  `github.json`, so it refreshes the npm view without consuming GitHub events. `--npm-user LOGIN`
  names the npm account when the graph cannot. `show --fleet --table --packages` prints the
  standing npm numbers per published package, heaviest first, with the week's shares of the
  latest major and the latest version; the major's cell is empty when it holds every download.
- `--since-days N` (default 30) sets the window for closed items on a first run; afterwards the
  window is the baseline's `collectedAt`. Open items are read in full every run, because a
  reaction doesn't bump `updatedAt`.
- `--jobs N` (default 6, 1 to 16) sizes the pool that collects repositories concurrently
  (2026-09-05). Every `gh api` call is a process plus a TLS handshake, so the fleet of 51 took
  5m52s of wall clock for 1m23s of CPU when it ran sequentially; with the default pool the fleet
  of 49 took 42.6 s on 2026-09-05, with no errors and no secondary-rate-limit refusals. Progress
  lines print in completion order; the JSON keeps enumeration order, so a repository that never reports is a
  hole in the count, never silence. The REST limit is 5,000 calls an hour and a fleet run uses a
  few hundred.
- Exit `3` means `gh` has no valid login on this host: the JSON carries `error: "gh_auth"` and
  the message names the fix (`gh auth login`). **Tell the operator**; never treat it as "no
  changes". Exit `2` is a missing tool (`gh`, `git`).

Run `collect` as its own Bash call — it exits non-zero on the auth and usage paths, and a
non-zero sibling cancels a parallel batch.

## The brief

The executive view: what moved, at a glance. One line per repository with movement, the
action-worthy events only, ordered by weight — advisories; then new issues, PRs, and discussions
by a person; then comments by someone else, state changes, releases, CI regressions, and alert
counts that rose — and one `counters` line for the rest: stars, forks and watchers with their
logins, dependents by package, reactions, bot items, and alert counts that fell. Then `first run`, `errors`, and
`quiet: N repositories`. Your own single comment on a thread and plain edits stay in the JSON.
Titles are quoted; a new item and a comment carry an excerpt — the first meaningful line of the
body, at most 120 characters (80 in the brief) — so a line reads as a summary without a click.
The output is similar to the following:

```
Fleet movement since 2026-08-28 20:42 — 51 repositories, 3 with movement
- node-re2: advisory GHSA-aaaa-bbbb-cccc got CVE-2026-1234; new issue #1346 by alice "Add a prebuilt for musl arm64" — Alpine containers on Graviton fall back to a source build, which takes 11…; issue #1345 "Segfault on Node 26 with unicode classes when…" +1 comment by bob: "Confirmed on arm64 too, trace attached. It goes away with…"
- stream-chain: new PR #88 by carol "Add AbortSignal support"; release 3.2.0 published
- deep6: CI Node.js CI: success → failure
- counters: stars +3 (node-re2 +3); forks +1 (stream-chain +1: dave); reactions +2 (stream-chain#88 +2); bots: PR deep6#41 by dependabot[bot]
- quiet: 47 repositories
```

The brief is the sweep's last word: `/fleet-status` ends the reply with it verbatim, after the
events and the review items. It is also what `commit` writes into the fleet digest, and what the
stored views render.

## Procedure

1. Collect, as shown in the preceding section. Progress goes to stderr (one line per repository,
   then a total), the digest to `--out`.
2. Read the digest **without the snapshots** — they are the baseline material, not something you
   need to know:

   ```bash
   jq 'if .skipped then {skipped, reason, repo} else {totals, repos: [.repos[] | {repo, project, firstRun, summary, errors, events}]} end' "$WORK/github.json"
   ```

   `--cwd` and `--repo` write a skipped repository (not github.com, no remote, private and not
   declared) as a
   top-level `{skipped, reason, …}` with no `repos` key, which the guard covers; `--fleet` always
   writes `repos`.

   A repository with `error` set could not be read at all (renamed, deleted, or unreachable);
   `errors` lists partial failures inside an otherwise good read (one endpoint, one item's
   comments). Report both.
3. For a `firstRun: true` repository, report the snapshot summary in one line — open items,
   stars, forks, published advisories without a CVE — and file nothing. The baseline is the
   deliverable of a first run.
4. For every other repository, surface **every** event with full detail (for a pickup, the Program Clerk plugin does this mechanically: it lists what moved under `Outside`
   and files a one-line item for each new thread by a person and each CVE, § Review items), write the review items per § Review items, and end
   the reply with the brief, verbatim: `"$S" show "$WORK/github.json" --brief`.
5. Commit, after the items exist, so the baseline advances only for changes that have been
   filed:

   ```bash
   "$S" commit "$WORK/github.json"
   ```

   `commit` also appends the run, whenever it carried events and always for a fleet run, as one
   JSON line of its events for each project, beside the project's baseline in
   `projects/<name>/data/github-runs/<YYYY-MM>.jsonl` (vault-storage D763). Those lines are what
   the stored views read back, joined by the server, so the events a `/pickup` consumed are still
   there for the next fleet look. Add `--dry-run` to see the writes without making them.

## The dashboard in chat

`/fleet-status show …` is a read, never a sweep: it advances no baseline and files nothing. Run
the form and put its output in the reply verbatim — the terminal shows the user only a few lines
of a tool's output, so the paste is the deliverable.

| Ask | Command |
| --- | --- |
| `/fleet-status show` | `"$S" show --cwd` — the repository you are in: stored baseline, then its stored movement |
| `/fleet-status show OWNER/NAME` | `"$S" show --repo OWNER/NAME` — the same for one repository |
| `/fleet-status show --fleet` | `"$S" show --fleet` — the brief over the stored runs of the last 7 days; `--since WHEN` or `--runs N` widens or narrows it |
| `/fleet-status show --fleet --table` | `"$S" show --fleet --table` — standing counts per repository |
| `/fleet-status show --live` | `"$S" collect --cwd --brief` (`--show` for the full view) — a fresh read of GitHub that is not committed, so the next sweep still sees the events |

A `/pickup` collects through the Program Clerk plugin, which lists each open thread's title
and meta whether or not anything moved, files new threads and CVEs, and commits; the one-line summary is
`show --cwd`'s job.

## Review items

A review item is a queue item meant to review one change; it goes in the Active section of the
project's own queue, which `file` starts when the project has none. The script writes the item note;
you write the body:

```bash
"$S" file --project NAME --title 'GitHub: OWNER/NAME#123 — Title of the issue' \
  --source 'github OWNER/NAME#123' --body-file "$WORK/item.md"
```

- **The section follows the project's declaration** (vault-storage D109, 2026-09-30). Read
  `queue-items.mjs trackers <project>` once per project before filing: with no GitHub entry, or
  one whose `intake` is `reflect`, file under Active as above, except what a stranger titled (the
  next rule); `intake: triage` files under the
  Inbox (`--section Inbox`; the server creates the section first in the file), where the user triages
  it; `intake: none` files nothing, and the events go to the digest and the
  resume output only. A GitHub entry that is `primary` takes no items either: Program Clerk records
  the item in flight, not a mirror.

- **A stranger's title waits in the Inbox** (`--section Inbox`), since every session's start prints
  the Active titles. File a thread under Active only when its `author` is the collecting account
  (`ghUser`), or its event's `association` is `OWNER`, `MEMBER`, or `COLLABORATOR`. Only a `.new`
  event carries an `association`, so a comment on anyone else's thread files under the Inbox, and so
  does every advisory.
- **Same thread, updated in place.** An item that is still open when the next sweep or
  resume finds more movement is replaced, never duplicated (ruled 2026-08-28). `file` also moves it
  to the section you give, so pass `--section Inbox` for an item still waiting there, and leave the
  flag out for one Eugene moved to Active. `--source` is
  the key (since 2026-09-30; vault-storage D107): it writes `  - source: github <repo>#<number>`
  under the item, and the server replaces the open item that carries the same source, so a
  thread whose title changed still updates its item. Pass it for every numbered thread:
  `github <repo>#<number>` for an issue or PR, `github <repo> discussion#<number>` for a
  discussion, `github <repo> <GHSA-id>` for an advisory. The title stays the fallback key,
  for items filed before the marker existed: `GitHub: <repo>#<number> — <title>` for an issue
  or PR, `GitHub: <repo> discussion #<number> — <title>` for a discussion,
  `GitHub: <repo> <GHSA-id> — <summary>` for an advisory. Events with no numbered thread key
  on the counter instead, by title alone: `GitHub: <repo> — Dependabot alerts open (<manifest
  dir>)`, `GitHub: <repo> — code scanning alerts open`, and `GitHub: <repo> — CI <workflow>
  failing`; the collected snapshot carries counts only, so the manifest directory comes from
  the alert list you read for the pre-review (first used 2026-09-06 on vault-storage). Keep
  every title stable across runs.
- **Which events earn an item:** a new issue, PR, or discussion by a person; a comment by
  someone other than Eugene; reactions on an open item; any advisory event; a CI run that
  stopped succeeding; an alert count that rose. Counters (stars, forks, watchers, dependents)
  and bot traffic go to the digest and the resume output only — that boundary is a proposal, trim it
  with Eugene.
- **A resume files one line, never a pre-review** (ruled 2026-10-26): the event line, its URL,
  and `Last seen:`, for a thread no open item mirrors; a thread an item already mirrors is
  listed and the item left alone, since `file` replaces the item's prose. Reading the thread
  and writing the pre-review belong to the session that takes the item up.
- **A resume files less than a sweep, on purpose** (Eugene, 2026-11-03): a new issue, PR, discussion,
  or advisory by a person, and a CVE landing on an advisory. Everything else a resume sees, a comment
  included, stays one digest line, since the digest is on his screen. A sweep still files what the
  list above names.
- **Body = the pre-review**, in this order: what changed (the event lines, with URLs); how
  meaningful it is; your opinion; proposed actions; and, when a reply is warranted, a paste-ready
  draft response in its own fenced block per `topics/paste-ready-markdown-for-markdown-systems`.
  End with `Last seen: <collectedAt>`. Preserve the prose on an update — the item accrues.
- **Write the body at column 0; the script indents it.** Every line after the first is indented
  by two spaces (blank lines stay blank), so bullets, a numbered list, and a fenced draft stay
  inside the one item: the queue convention counts every column-0 bullet as an item, and a body
  pasted verbatim was served as several (2026-09-06). Nested bullets keep their relative depth.
- An item closes when Eugene archives it (`queue-items.mjs archive`) or the thread closes upstream; a
  closed thread's item is not refiled. The project page (`/ui/fleet-project`) does not read a
  queue kept as item notes, so tracking a thread goes through an agent (vault-storage D585).
  A later `file` for a thread replaces the item's body, by the same source.

## Baseline storage

The baselines are two data files per project (vault-storage 10g-2, question 228):
`projects/<name>/data/github.json`, the collected snapshot (metadata counts, advisories, open and
recently updated items, discussions, fork logins, releases, alert counts, the last CI run, and
`collectedAt`), and `projects/<name>/data/packages.json`, the packages snapshot
(`{collectedAt, graph, packages: [{name, repo, published, npm, fleet}]}`, arrays of scalars on
one line). `commit` replaces each whole with `PUT /data/{path}`, and leaves one whose text would
not change. Before that server they were the `## GitHub` and `## Packages` sections of
`projects/<name>/state.md`; the server takes a section into its file at a start, when the file is
missing or older by `collectedAt`, and cuts both from the note. A copy of this script that still
reads `state.md` finds no baseline there and reads every repository as a first run, so update
claude-config on a host before collecting from it.

Fleet-shared by construction: Eugene works from seven hosts, and a resume on one host makes
what it saw not-new to the next sweep anywhere. That is the intended meaning of a shared
baseline.

The stored runs are the second store, written by `commit` for every run that carried events
(and every fleet run): one JSON line per run and project in the project's data file of the month
it was collected in, `projects/<name>/data/github-runs/<YYYY-MM>.jsonl`, each
`{collectedAt, mode, ghUser, totals, repos: [{repo, project, firstRun, since, events, summary, errors}]}`
with that project's entries, events only, no snapshots, and every run kept (vault-storage D763;
before it, whole runs in `projects/agent-workflow/data/fleet-runs/`, which the server still
reads). `show --fleet` and `show --repo` read the runs the server joins back
(`GET /fleet/status`) and merge the ones in the window into one brief. A baseline answers
"what is the state", the digest answers "what moved since when" — which is what lets collection
run as a section of the manual daily playbook without consuming what a later look needs. That
section lives in one host's `~/.config/playbash/local/daily.sh`, which `playbash-daily` sources
through `playbash_local` (since 2026-10-10; a hostname test in the template before that, from
2026-09-05), so no public file names the host; Eugene runs the daily by hand, and collections are never scheduled, by ruling ([[projects/agent-workflow/feedback]]
§ Collections run by hand or on an event).

## Output shape

The digest is `{collectedAt, mode, ghUser, repos, totals}`; each entry in `repos` is
`{repo, project, firstRun, collectedAt, events, summary, errors, snapshot}` or, when the
repository could not be read, `{repo, project, error, events: [], summary}`. The packages pass
adds `packages` (the `## Packages` snapshot) and `packagesFirstRun` to the entry of the
project the packages belong to; a fleet run adds an entry marked `github: false` for a project
with published packages and no public fleet repository (the heya packages, `koa-compress`),
which the brief counts for its counters but never as a repository. `totals.packages` counts the
published packages, and failures of the pass as a whole (`fleet-deps`, the npm search) arrive in
`packageErrors`. A `--packages-only` digest carries `packagesOnly: true`, and so does its run
record, which the stored views leave out of the fleet size. Event kinds:

| Kind | Meaning |
| --- | --- |
| `advisory.new`, `advisory.cveAssigned`, `advisory.state`, `advisory.updated` | An advisory appeared, got its CVE, changed state, or changed otherwise |
| `issue.*`, `pr.*`, `discussion.*` with `.new`, `.state`, `.comments`, `.reactions`, `.updated` | An item appeared, changed state, gained comments (`delta`, `lastComment`), gained or lost reactions, or changed in another way (labels, edits) |
| `fork.new`, `fork.removed`, `forks.count` | A fork by `login`; the count alone when the list could not be read |
| `watcher.new`, `watcher.removed`, `watchers.count` | A watcher by `login` (2026-09-05); the count alone when the list could not be read or the baseline predates the list |
| `stars.count`, `star.new`, `star.removed` | Count deltas; per-login events only with `--star-logins` |
| `release.new`, `release.published` | A release object appeared or left draft |
| `alerts.dependabot`, `alerts.codeScanning` | The open alert count moved |
| `ci.conclusion` | The default branch's last run conclusion changed, a merged pull request's run counting as the branch's |
| `package.dependents` | A package's deps.dev direct dependents count moved (`package`, `from`, `to`, `delta`); downloads raise no event, since small counts are mirror traffic and large ones move with the registry |

Every event carries `kind` and `repo`; item events carry `number`, `title`, `author`, `bot`, and
`url`. An item that is not in the baseline but predates it comes as `.updated` with
`note: "not in baseline"`, not as `.new`. `.new` and those `.updated` events carry `excerpt` — the
first meaningful line of the body, Markdown links reduced to their text, HTML comments dropped,
at most 120 characters — and `.comments` events carry `lastComment: {author, at, excerpt}`;
snapshot items and discussions store the same two fields.

## Limits worth knowing

- Comments are scanned per item for the 60 items with the most comments per run
  (`summary.commentScan` is `capped` past that); reactions on comments of the rest are not
  compared that run.
- A reaction on a closed item older than the window is invisible until something else bumps the
  item.
- Discussions are read 100 per page, five pages at most, newest-updated first.
- Alert lists page by cursor, following the `Link` header's `rel="next"` (the Dependabot endpoint
  rejects page numbers): 100 alerts per read, at most 20 reads (since 2026-09-14; before that one
  read, so a full page printed as `≥100`). Past 2,000 open alerts the count carries
  `truncated: true` and is a floor, printed as `≥2000`.
- Reading 51 repositories costs a few hundred REST calls plus one GraphQL call per repository
  with discussions (nine on 2026-08-28) — well inside the 5,000-per-hour limit, and `--star-logins`
  adds one call per 100 stars.
- Every `state.md` carries `type: state`, so the enrichment and review sweeps leave it alone; the
  baselines and runs are data files, which no sweep reads.
- The packages pass reads with plain GETs, at most two requests at a time to `api.npmjs.org`,
  their starts 250 ms apart: that host limits bursts and sends no rate-limit headers (two
  back-to-back streams drew 429s after about 19 calls, 2026-09-14). Downloads go in bulk — up
  to 128 unscoped names and 365 days per call, scoped names alone — so a run makes one window
  read, one per-version read per package at 100 or more weekly downloads, and about 900
  deps.dev dependents reads (eight at a time). The first run backfills all-time totals in
  365-day chunks; afterwards the total settles the days older than three and re-reads the
  rest. The fleet's 62 packages took 10 s on 2026-09-14. A package whose npm read fails keeps
  its stored numbers, and a partial dependents read keeps the stored count, so a failure never
  records a drop. Endpoint facts: `topics/npm-download-counts-are-not-users` § How to check
  any package.

## Dependencies

- `gh` — authenticated as the fleet's account on the host (`gh auth status`); `repo` scope
  covers advisories and both alert endpoints (verified 2026-08-28).
- `git` — remote resolution for `--cwd`.
- The Program Clerk plugin, installed (`claude plugin list` shows `program-clerk@program-clerk`):
  the script imports one repository's collection, its diff into events, the brief, and the
  baseline's and run's writes from the plugin's `scripts/lib/github.mjs`, and keeps the fleet's
  enumeration, the packages, and the stored views (vault-storage D763). A missing or older
  plugin stops the script with exit 2 and `claude plugin update program-clerk@program-clerk`.
- `fleet-deps` (dotfiles, `~/.local/bin`) — the fleet dependency graph; missing or failing, the
  packages keep their npm numbers and lose only their relations for that run.
- Network access to `api.npmjs.org`, `registry.npmjs.org`, and `api.deps.dev` — no keys.
- A key, from the Program Clerk plugin's key file, else `PROGRAM_CLERK_KEY` (the plugin's
  `connectionOf`), with `PROGRAM_CLERK_URL` or the plugin's default address — the baseline, the
  queue items, and the digest (server ≥ 2026-07-24 for `POST /notes/edit`).
- `jq` — reading the digest in the procedure; the script itself doesn't need it.
