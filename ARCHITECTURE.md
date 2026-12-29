# Architecture

`claude-config` is the source of one person's Claude Code configuration. There is no build step:
`install.mjs` links the files into `~/.claude/`, and the harness reads them from there, so a change
here is live on the host at once and reaches the other fleet hosts through `git pull` and a rerun of
the installer.

## Project layout

```
CLAUDE.md             # Global rules, loaded by every session on every host
settings.json         # Harness settings: hooks, permissions, model, plugins
install.mjs           # Links the entries below into ~/.claude/; dry-run by default
checks.mjs            # Runs every check side by side: formatting, tests, and CI's copy of them
agents/               # Sub-agent types (design-reader.md)
commands/             # Slash commands kept as plain prompts
hooks/                # Scripts the harness runs on tool and session events
├── lib/              # What the hooks share: the shell command parser, the lease token
└── test/             # Plain Bash tests, one file per hook or hook family
skills/               # One folder per skill: SKILL.md and its helper scripts and tests
.github/              # CI, Dependabot, funding, the Copilot pointer
```

## What gets installed

`install.mjs` links `CLAUDE.md` and `settings.json` directly, and every file under `agents/`,
`commands/`, `hooks/`, and `skills/` one by one, so a new file needs a rerun, and a rerun also
removes a link into this checkout whose target is gone. The rest of `~/.claude/` stays as it is, and
the root documents (`AGENTS.md`, this file, `README.md`) stay out of it.

## Hooks

`settings.json` wires them to these events:

- **PreToolUse:** `destructive-op-gate.sh` and `git-commit-gate.sh` gate commands;
  `rm-guard-gate.sh` refuses an `rm` whose path starts with an unguarded variable;
  `pc-lease-gate.sh` blocks a Bash write into a repository another session holds, and a whole test
  suite or a build while another session holds the machine for a timed run.
- **SessionStart:** `fleet-brief.sh` prints the brief's fleet-only lines; `agent-aliases.sh` drops
  the aliases that ask first from the Bash tool's shell; `session-title.sh` titles a session after
  its folder, so other sessions can find it by project; the `herdr-*` hooks label the terminal
  multiplexer's pane.
- **Stop:** `bg-shells-open.sh` names a background shell still running.

The Program Clerk plugin (`apodictum/program-clerk`) runs the session's lease, brief, notices,
feedback rules, and session record, and the `/pickup` digest: its hooks collect GitHub at a fresh
session's start and show the digest on `/pickup`. A Program Clerk hook fails open: without settings
or a server it stays silent and allows the call. `lib/shell_segments.py` is the parser the gates
share.

## Skills

A skill's `SKILL.md` carries the judgment and its scripts carry the mechanical steps, each printing
a compact digest. The larger families:

- **Program Clerk:** the Program Clerk plugin's commands (`/pickup`, `/wrap`, `/sweep`, `/pc`)
  replaced the `vault-*` skills; `pc-notes` keeps the fleet's additions, and `pc-reorg` curates a
  note of lessons. Their scripts call the REST API. `skills/pc-notes/pc-connection.mjs` resolves the
  plugin's connection, every script calls the API through the plugin's `request`
  (`scripts/lib/http.mjs`), which holds the waits for a 429 and an outage and rejects with a
  suspended account's line, and `skills/pc-notes/queue-items.mjs` is a shim over the plugin's queue,
  which `skills/pc-notes/program-clerk-plugin.mjs` finds with `claude plugin list --json`. The hooks
  call `curl` through `hooks/lib/pc-retry.sh`, with their one- or two-second caps and two more tries
  after 1 and 2 s by the same rules, and fail open; the lease gate says a lookup the server refused.
  An agent reaches the same server through MCP tools; a script cannot call those. The `pc-notes`
  skill's `SKILL.md` holds the rules a session needs most and a table, and `references/` holds the
  rest, read on demand.
- **Fleet checks:** `fleet-fix`, `fleet-status`, `release-check`, `release-prep`, and
  `ai-docs-update` read and audit the other repositories. `rank-projects` reads every project's
  queue, dates, and last log in Program Clerk, for a ranking of what to work on next.
- **Retrospectives:** `reflect`, `clarify`, `process-review`, and `transcript-profile` read session
  transcripts and git history. `process-review` and `transcript-profile` are also installed one
  folder at a time (`README.md` § Two skills on their own), so each holds all it runs, and
  `self-contained-skills.test.mjs` keeps it so.
- **Prose:** `writing-style` holds the house style; `docs-review`, `document-wiki-page`,
  `wiki-conventions`, `wiki-index`, and `wiki-organize` apply it to documentation and wikis.

State lives outside the repository. Program Clerk holds the queue, decisions, learnings, and logs
for every project, including this one.
