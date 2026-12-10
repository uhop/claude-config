---
name: pc-notes
description: "The fleet's additions to the Program Clerk plugin's notes skill: the MCP tools or pc-curl, the queue shim claude-config's scripts call, three note conventions, the retired commands, and the references on the tools, the shell, and coordination. Use before writing or editing a note by hand, when the user asks to remember or save something, or when the user types a retired /vault or /vault-* command, to name the plugin command that replaced it."
user_invocable: true
---

# Program Clerk notes: the fleet's additions

Persistent knowledge base (vault-storage), reachable two ways: **MCP tools**
(`mcp__plugin_program-clerk_program-clerk__*`) and the **REST API** via the `pc-curl` wrapper. The LLM
writes and maintains all content.

The MCP server is the Program Clerk plugin's own, which reads the key file the
plugin renews weekly, `${XDG_STATE_HOME:-~/.local/state}/program-clerk/key`, at
each connection. Register no server of your own: a user-scope `program-clerk` at
the same address hides the plugin's and sends `PROGRAM_CLERK_KEY`, a copy the
first renewal leaves refused; `claude mcp remove program-clerk -s user` drops it.
When no `mcp__plugin_program-clerk_program-clerk__*` tool is in the session, the
machine has no key: use `pc-curl` for the session, and tell the user to pair
the machine with `/pc pair`; the next session has the tools.

## Where the rest is

This file holds the rules for the writes a session makes most, whose mistakes land with no
error. The rest is in files under `references/` in this skill's base directory. Before you do what
a row names, read its file; on a digest, read none of them. A section another note cites as "the
pc-notes skill § X" is here or in the file its row lists; a section of the retired commands is the
plugin command's that replaced it.

| Before you | Read | Its sections |
| --- | --- | --- |
| Pick a Program Clerk tool the next section does not name, or split or join a note | `references/tools.md` | Surface split (with A split note, A decisions note), Reads: the MCP tools |
| Give a note frontmatter, tags, or edges, or declare trackers (a topic note's `type` is `permanent`: there is no `topic` type) | the plugin's `notes` skill, its `format.md` | Frontmatter, Links, Tags, Relations, Trackers |
| Call `pc-curl` or `pc-put`, or page through a list | `references/shell.md` | `pc-put`, Use `pc-curl`, Pagination, Guard `jq` pipes, Fallback: raw `curl` |
| Edit another repository, or touch a lease, a handoff, or a pass's note leases | `references/coordination.md` | Note leases, Agent coordination |
| Take up a line of the digest | the plugin's `pickup` skill, its `lines.md`; for a session that ended with no log, `references/resume-lines.md` | A session with no log |

## Writing to Program Clerk

The plugin's `notes` skill holds the rules for a write by hand: where each kind of note goes,
which tool makes which write, a note's format (its `format.md`), and the `agent` patch
that keeps a note's summary true in the same write (its `summaries.md`). Read them before
the first write of a session. The fleet adds three conventions:

- One concept to a topic note.
- At least two wikilinks in a note.
- A note opens with a one- or two-sentence summary paragraph.

**A queue is the plugin's `queue` skill**: one note an item under `projects/<name>/queue/`, filed,
moved, and archived with its script. claude-config's scripts call
`~/.claude/skills/pc-notes/queue-items.mjs`, a shim over the plugin's queue module and script with the
same commands, where `fleet` is the plugin's `all` (vault-storage D765).

## Retired commands

The Program Clerk plugin's commands replaced this skill's and the `vault-*` skills' (vault-storage
D763 to D768). When the user types a retired one, say in one line which command it is now, and stop:

| Typed | Now |
| --- | --- |
| `/vault resume` | `/pickup` |
| `/vault wrap`, `/vault log`, `/vault learn` | `/wrap` |
| `/vault check`, `/vault-check-drift` | `/pc check` |
| `/vault sweep`, `/vault-enrich-all`, `/vault-compact`, `/vault-review-*` | `/sweep`, or `/sweep <pass>` |
| `/vault ingest` | `/ingest` |
| `/vault query`, `/vault lint`, `/vault-lint`, `/vault trackers`, `/vault` | `/pc query`, `/pc lint`, `/pc trackers`, `/pc` |
| `/vault-search`, `/vault-similar`, `/vault-graph` | the `search`, `similar`, and `neighborhood` tools |
| `/vault verify`, `/vault-propose-related` | none: retired with no replacement |

Each plugin command also answers as `/program-clerk:<name>`, which works even when Claude Code adds a
command of the same name. A `/pickup` digest past a hook's 10,000 characters arrives as a file path
and a preview: read the file before replying.

## Saving between wraps

When the user says "remember this", or the session finds a lesson worth keeping, put it where
`/wrap`'s step 1 puts one, with a narrow write. When in doubt, ask: "Want me to save this to
Program Clerk?"

A learnings note kept as a folder (`projects/<name>/learnings/`, its `_about.md` opening "Atomized
from") follows its `_about.md`, so read it first. A folder `/pc-reorg` made takes a new lesson as
one bullet in its subject's piece; a folder `split` made takes one appended to `learnings.md` as a
`## ` section, which becomes a piece of its own.

When a session runs both, `/wrap` comes before `/sweep`: the wrap's writes are the sweep's intake.
