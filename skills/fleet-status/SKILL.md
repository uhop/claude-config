---
name: fleet-status
description: "Collect the GitHub-side state of fleet repositories — security advisories (a CVE landing on a known GHSA), issues, PRs, discussions and the movement on them (comments, reactions), forks with the forker's login, star and watcher counts, releases, Dependabot and code-scanning alert counts, the last CI conclusion — plus npm numbers for every package the account publishes (weekly downloads, top versions, deps.dev dependents, an all-time total) and each package's place in the `fleet-deps` graph; diff it against the per-project baseline in Program Clerk, file review-the-change items on each project's queue, and advance the baseline. Use when the user invokes /fleet-status (the fleet sweep), /fleet-status OWNER/NAME (one repository), or /fleet-status show (the dashboard in chat: the stored state and movement of one repository or the fleet, no GitHub access). Backed by `fleet-status.mjs` (read-only `gh api`, github.com only) on the Program Clerk plugin's GitHub collector, which /pickup also runs."
user_invocable: true
---

# Fleet status — GitHub changes across the fleet

Answers one question for the fleet, or for the repository you are in: **what changed on GitHub since
the last look?** The script collects and diffs; you read the events, write the pre-reviews, and
decide what deserves attention. Analysis only: post no reply and change no repository. Eugene posts
and decides.

## What it tracks

Per repository, all read-only through `gh api`:

- **Security advisories:** state, CVE, severity, and the comment count. GitHub exposes no "CVE
  requested" flag; the event to look for is `cveId` filled in on a known GHSA.
- **Issues, PRs, and discussions:** new items, state changes, comments with who commented last, and
  reactions on the item and on its comments. A bot's item carries `bot: true` and is kept.
- **Forks and watchers, with the login.** A watcher subscribes to notifications, so a spam account
  watching is worth a name.
- **Stars:** counts alone, unless `--star-logins` is given.
- **Releases:** the GitHub release object, not tags. Tags and npm publishes are `/pc check`'s.
- **Alerts and checks:** open Dependabot and code-scanning alerts by severity, and the CI conclusion
  of the default branch. A commit's workflows read as one, and one that failed wins.
  `ci.pullRequest` names the merged pull request whose runs stand in for the branch's. `ci: null`
  means the repository has no CI; one that has workflow files and no run to read records a partial
  error. `unavailable` holds GitHub's message in place of an alert count, as when the feature is off.
- **Packages:** every package the npm account publishes, and every one in dotfiles' `fleet-deps`
  graph: the latest version, downloads, top versions, direct dependents, and what uses it in the
  fleet. The split by version is read only at 100 or more downloads a week, below which it is mirror
  traffic.

Not tracked: commits and pushes (`git` and `/pc check` cover them), GitHub's "Used by" list, and the
names of dependents. No API serves the last two; don't scrape the pages.

**Private repositories** are collected only when an admin of the account opted one in, by its address
under `private_repositories` in `projects/<project>/_admin/settings.md`, since every member reads
what a collection stores. Its advisories are not read. The same list opens what a public repository
shows to its own people alone, such as an advisory not yet published. A project's `trackers:` says
what to collect, and opens nothing.

## Invocation

Three forms, all through the same script:

```bash
S=~/.claude/skills/fleet-status/fleet-status.mjs
WORK=$(mktemp -d)
"$S" collect --cwd --out "$WORK/github.json"                  # the repository you are in
"$S" collect --repo OWNER/NAME --out "$WORK/github.json"      # one repository by name
"$S" collect --fleet --out "$WORK/github.json"                # every public repository, plus the declared ones
```

- `--cwd` and `--repo` write `{skipped: true, reason}` and exit `0` for a private repository no
  admin opted in, and `--cwd` also for a folder with no github.com remote.
- `--cwd` takes the project the plugin finds by the repository's address, never the folder's name,
  and `--repo` the one whose `trackers:` names the repository, else the repository's name.
  `--project NAME` overrides either.
- `--fleet` takes the account's public repositories that are neither archived nor forks (`--owner`
  names another account), then every repository a project's `trackers:` names. A project holds one
  GitHub baseline, so a second repository it declares is left out with a line on stderr: report it.
- `--show` prints the full text view after collecting, and `--brief` prints the brief (§ The brief).
  Without `--out`, either replaces the JSON on stdout. `show FILE [--brief]` renders a collected
  file the same way.
- `--no-packages` skips the packages pass, and a commit then leaves the stored package numbers as
  they are. `--packages-only` refreshes them without consuming GitHub events. `--npm-user LOGIN`
  names the npm account when the graph cannot.
- `--since-days N` (default 30) is how far back a first run reads closed items. `--jobs N` (1 to 16,
  default 6) is how many repositories are read at once.
- Exit `3` means `gh` has no valid login on this host: the JSON carries `error: "ghAuth"`, and the
  message names the fix (`gh auth login`). **Tell the user**; never treat it as "no changes". Exit
  `2` is a missing tool or plugin, which the message names.

In a command you hand to Eugene, write `fleet-status` for `"$S"`: the dotfiles put the same script on
`PATH`.

Run `collect` as its own Bash call: it exits non-zero on the auth and usage paths, and a non-zero
sibling cancels a parallel batch.

## The brief

What moved, at a glance: one line per repository with movement, the weightiest first, then one
`counters` line for what needs no action, then `first run`, `errors`, and `quiet`. The collecting
account's own single comment on a thread and plain edits stay in the JSON. The output is similar to
the following:

```
Fleet movement since 2026-08-28 20:42 — 51 repositories, 3 with movement
- node-re2: advisory GHSA-aaaa-bbbb-cccc got CVE-2026-1234; new issue #1346 by alice "Add a prebuilt for musl arm64" — Alpine containers on Graviton fall back to a source build, which takes 11…; issue #1345 "Segfault on Node 26 with unicode classes when…" +1 comment by bob: "Confirmed on arm64 too, trace attached. It goes away with…"
- stream-chain: new PR #88 by carol "Add AbortSignal support"; release 3.2.0 published
- deep6: CI Node.js CI: success → failure
- counters: stars +3 (node-re2 +3); forks +1 (stream-chain +1: dave); reactions +2 (stream-chain#88 +2); bots: PR deep6#41 by dependabot[bot]
- quiet: 47 repositories
```

`/fleet-status` ends the reply with the brief, verbatim, after the events and the review items.

## Procedure

1. Collect, as shown in the preceding section. Progress goes to stderr, one line per repository and
   then a total, and the digest to `--out`.
2. Read the digest **without the snapshots**, which are the baseline material:

   ```bash
   jq 'if .skipped then {skipped, reason, repo} else {totals, packageErrors, repos: [.repos[] | {repo, project, firstRun, replacedBaseline, withheld, summary, errors, events}]} end' "$WORK/github.json"
   ```

   A repository with `error` set could not be read at all (renamed, deleted, or unreachable);
   `errors` lists partial failures inside an otherwise good read, and `packageErrors` those of the
   packages pass. Report all three. `withheld` names what a public repository shows to its own people
   alone and no admin opted in: report its `what` and its `url`, and file nothing of it.
3. For a `firstRun: true` repository, report the snapshot summary in one line (open items, stars,
   forks, published advisories without a CVE) and file nothing. With `replacedBaseline` set, say
   which repository the project moved from.
4. For every other repository, surface **every** event with full detail, write the review items per
   § Review items, and end the reply with the brief, verbatim:
   `"$S" show "$WORK/github.json" --brief`.
5. Commit, after the items exist, so the baseline advances only for changes that have been filed:

   ```bash
   "$S" commit "$WORK/github.json"
   ```

   Add `--dry-run` to see the writes without making them.

## The dashboard in chat

`/fleet-status show …` is a read, never a sweep: it advances no baseline and files nothing. Run the
form and put its output in the reply verbatim, since the terminal shows the user only a few lines of
a tool's output.

| Ask | Command |
| --- | --- |
| `/fleet-status show` | `"$S" show --cwd`: the repository you are in, its stored baseline and then its stored movement |
| `/fleet-status show OWNER/NAME` | `"$S" show --repo OWNER/NAME`: the same for one repository |
| `/fleet-status show --fleet` | `"$S" show --fleet`: the brief over the stored runs |
| `/fleet-status show --fleet --table` | `"$S" show --fleet --table`: standing counts per repository; with `--packages`, npm numbers per published package |
| `/fleet-status show --live` | `"$S" collect --cwd --brief` (`--show` for the full view): a fresh read of GitHub that is not committed, so the next sweep still sees the events |

`--since WHEN` (an ISO date or time, or days back such as `7d`) or `--runs N` picks the stored runs.
The default is `7d` for the fleet and `30d` for one repository. `show --repo` reads the project named
like the repository; for one with another name, use `show --project NAME`.

## Review items

A review item is a queue item meant to review one change, on the project's own queue. The script
writes the item note, and starts the queue when the project has none; you write the body:

```bash
"$S" file --project NAME --title 'GitHub: OWNER/NAME#123 — Title of the issue' \
  --source 'github OWNER/NAME#123' --body-file "$WORK/item.md"
```

- **Which events earn an item:** the ones that may need an action: a new issue, PR, or discussion by
  a person; a comment by someone other than Eugene; reactions on an open item; any advisory event; a
  CI run that stopped succeeding; an alert count that rose. Counters (stars, forks, watchers,
  dependents) and bot traffic are informational, and stay in the reply.
- **The section follows the project's declaration.** Once per project before filing, read
  `~/.claude/skills/pc-notes/queue-items.mjs trackers <project> --json`. With no GitHub entry, or one
  whose `intake` is `reflect`, file under Active, the default, except for a stranger's title (the
  next rule). `intake: triage` files under the Inbox (`--section Inbox`). `intake: none`, or a
  GitHub entry that is `primary`, files nothing, and the events stay in the reply.
- **A stranger's title waits in the Inbox** (`--section Inbox`), since every session's start prints
  the Active titles. File a thread under Active only when its `author` is the collecting account
  (`ghUser`), or its event's `association` is `OWNER`, `MEMBER`, or `COLLABORATOR`. Only a `.new`
  event carries an `association`, so a comment on anyone else's thread files under the Inbox, and so
  does every advisory.
- **Same thread, updated in place.** `file` replaces the open item that has the same `--source` or
  the same title, its body and its section included. Read that item first and carry its prose into
  the new body. Pass `--section Inbox` for an item still waiting there, and leave the flag out for
  one Eugene moved to Active. Keep every title stable across runs:

  | Event on | `--source` | `--title` |
  | --- | --- | --- |
  | An issue or PR | `github <repo>#<number>` | `GitHub: <repo>#<number> — <title>` |
  | A discussion | `github <repo> discussion#<number>` | `GitHub: <repo> discussion #<number> — <title>` |
  | An advisory | `github <repo> <GHSA-id>` | `GitHub: <repo> <GHSA-id> — <summary>` |
  | Dependabot alerts | none | `GitHub: <repo> — Dependabot alerts open (<manifest dir>)` |
  | Code-scanning alerts | none | `GitHub: <repo> — code scanning alerts open` |
  | CI | none | `GitHub: <repo> — CI <workflow> failing` |

  The digest carries alert counts only, so read the alert list itself for the manifest directory and
  the pre-review.
- **Body = the pre-review**, in this order: what changed (the event lines, with URLs); how
  meaningful it is; your opinion; proposed actions; and, when a reply is warranted, a paste-ready
  draft response in its own fenced block per `topics/paste-ready-markdown-for-markdown-systems`.
  End with `Last seen: <collectedAt>`.
- An item closes when Eugene archives it (`queue-items.mjs archive`) or when its thread closes
  upstream. Don't file a closed thread again.

## Baseline storage

`commit` writes a project's files under `projects/<name>/data/`: `github.json`, the GitHub snapshot;
`packages.json`, the npm one; and, for a run that carried events and for every fleet run, a line of
its events in `github-runs/<YYYY-MM>.jsonl`, which the stored views read.

Every host, the daily playbook (a section of one host's `~/.config/playbash/local/daily.sh`), and
`/pickup` share the GitHub baseline, so what one of them committed is not new to the next sweep.
`show --fleet` still has it. Eugene runs collections by hand; never schedule one.

## Output shape

The digest is `{collectedAt, mode, ghUser, repos, totals}`, with `packageErrors` when the packages
pass failed in part. Each entry in `repos` is
`{repo, project, firstRun, collectedAt, events, summary, errors, snapshot}` or, when the repository
could not be read, `{repo, project, error, events: [], summary}`. An entry marked `github: false` is
a project with published packages and no collected repository. Event kinds:

| Kind | Meaning |
| --- | --- |
| `advisory.new`, `advisory.cveAssigned`, `advisory.state`, `advisory.updated` | An advisory appeared, got its CVE, changed state, or changed otherwise |
| `advisory.comments` | An advisory's comment count grew (`delta`, `total`). The event names no author and has no text, and the comment can be Eugene's own: link the advisory's page, where it can be read |
| `issue.*`, `pr.*`, `discussion.*` with `.new`, `.state`, `.comments`, `.reactions`, `.updated` | An item appeared, changed state, gained comments (`delta`, `lastComment`; a PR's review comments and a discussion's replies count), gained or lost reactions, or changed in another way (labels, edits) |
| `fork.new`, `fork.removed`, `forks.count` | A fork by `login`; the count alone when the list could not be read |
| `watcher.new`, `watcher.removed`, `watchers.count` | A watcher by `login`; the count alone when the list could not be read |
| `stars.count`, `star.new`, `star.removed` | Count deltas; per-login events only with `--star-logins` |
| `release.new`, `release.published` | A release object appeared or left draft |
| `alerts.dependabot`, `alerts.codeScanning` | The open alert count moved |
| `ci.conclusion` | The default branch's CI conclusion changed |
| `package.dependents` | A package's direct dependents count moved (`package`, `from`, `to`, `delta`). Downloads raise no event |

Every event carries `kind` and `repo`; item events carry `number`, `title`, `author`, `bot`, and
`url`, and advisory events `id`, `summary`, `severity`, and `htmlUrl`. An item that is not in the
baseline but predates it comes as `.updated` with `note: "not in baseline"`, not as `.new`. Both
carry `excerpt`, the first meaningful line of the body, and `.comments` events carry
`lastComment: {author, at, excerpt}`.

## Limits worth knowing

- Comments are read for the 60 items a run that have the most. Past that, `summary.commentScan` is
  `capped`, and reactions on the other items' comments are not compared that run.
- A reaction on a closed item older than the window is invisible until something else bumps the
  item.
- Of a repository's discussions, the 500 updated last are read.
- Past 2,000 open alerts the count carries `truncated: true` and is a floor, printed with `≥`.
- A package whose npm read fails keeps its stored numbers, so a failure never shows as a drop.
  Endpoint facts: `topics/npm-download-counts-are-not-users` § How to check any package.

## Dependencies

- `gh`, signed in as the fleet's account with the `repo` scope; `git`; and `jq`.
- The Program Clerk plugin, which collects and diffs one repository. When it is missing or too old,
  the script stops with exit 2 and `claude plugin update program-clerk@program-clerk`.
- A Program Clerk key: the plugin's key file, else `PROGRAM_CLERK_KEY`.
- `fleet-deps` (dotfiles, `~/.local/bin`). Without it, the packages keep their npm numbers and lose
  their fleet relations for that run.
