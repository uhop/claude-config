# Claims, leases, and handoffs

Part of the pc-notes skill: the table in its `SKILL.md` says which file holds a section named here.

### Note leases — a maintenance pass reserves its notes

A pass that processes notes (an ingest, an enrichment, a duplicate merge, a compaction) leases them
first, so a pass running beside it leaves them alone: `lease_claim` with `resources`, a
`note:<path>` for each note and a `note:<folder>/` for every note under a folder. The plugin's
`/sweep` scripts and `reorg-batch.mjs` lease for you; `/ingest` and the duplicate merge lease by
hand (their procedures say where).

- **Always send `ttlSeconds`,** sized to the run: a batch with none holds for four hours, so a
  crashed pass would keep its notes that long.
- **Read the worklist before you lease, never after:** the raw inbox's `ready` list and lint's
  `unenrichedRecords` leave leased notes out.
- The batch is partial: work on what `claimed` names, and skip what `held` names.
- Keep the `claimToken`: pass it to your own moves, supersedes, and deletes of those notes, to
  `lease_renew` when a run outlasts its time, and to `lease_release` when the pass ends.

**A 409 `claimedByOther` on a move, supersede, or delete** means another pass holds that note, or the
path it would arrive at; `details.item` names the lease's resource. Leave the note, move it
elsewhere, or come back after the pass. Edits and appends are never blocked, so an ordinary write
needs no lease. **Never force a release**, even when a lease looks stuck: one another holder left
behind is the operator's to end on the agents page (`/ui/agents`).

### A write that fails or is refused

**No MCP call is sent again for you.** After a 503 or a refused connection, wait and repeat a read.
Before you repeat a write, read the error's `applied`, or the note itself when the answer has none:
an `append`, or a `replace` whose `to` contains its `from`, applies twice.

**A 400 `secretDetected` means the write carried something key-shaped.** `details.found` names each
find as `{field, line, kind}`, never the value: `field` is a JSON pointer into the body, `body` for a
raw one, `path` for a path the request names, or `?<name>` for a query value. Take a real secret out
of the text and write again. **The override is Eugene's call, never yours:** stop, tell him which
field, line, and kind were refused and why you believe it is a fake, and only on his word for that
write pass `allowSecret: true` to that one call (`-H 'X-Program-Clerk-Allow-Secret: 1'` through
`pc-curl`). A 400 `unscannableContent` is the same refusal for a handoff artifact the server cannot
read, a bundle or a patch's binary hunk: send a text patch, or ask him first.

**Never rewrite a whole document to change one frontmatter key.** Use `patch_fm({recordId, ops: [{op:
"add", path: "/related", value: "[[projects/x/queue-archive]]"}]})`, one op for each array member.
The `recordId` comes from `list_pieces({filePrefix: "<path>"})`; it is not a path.

**A read you will write back carries its etag:** `read_file({path, includeEtag: true})`, then that
`etag` as `expectedEtag` on `write_file` or `update_piece`, so a write in between is a 412 to re-read
and retry. `composed: true` marks a folder's view with no file behind it: edit its pieces. Prefer
`append` and `replace`, which need no etag.

### Agent coordination — repo leases and handoffs

The protocol is the Program Clerk plugin's handoff skill (`/program-clerk:handoff`, with its
`references/send.md` and `references/receive.md`): who a session is to a checkout
(`handoff.mjs who`), the path before editing another repository (a side claim on a clean tree, a
worktree and a handoff otherwise), the session-start claim and the subordinate line, sending (a
worktree, `handoff_create` with `touches`, the patch through `handoff.mjs attach`,
`handoff_verify`), receiving (`handoff_claim`, `handoff.mjs fetch`, `git apply --check`, one
resolution, the submitter's worktree removed), rework, and discussion. Follow it there; this section
holds only what this fleet adds.

- **Bash writes are gated too.** claude-config's `hooks/pc-lease-gate.sh` adds one check to the
  plugin's: a write-shaped Bash command into a checkout another holder leases is blocked. It parses
  redirections, `sed -i`, `tee`, `cp`/`mv`/`rsync` destinations, `rm`, `mkdir`, `touch`,
  `prettier --write`, `npm install`, the working-tree-mutating `git` verbs (never `worktree`, never
  `apply --check`), and a path-like value of `--store`, `--out`, `--output`, or `-o` after any
  command, with `cd` tracked, heredoc bodies ignored, and a variable the command assigns followed.
  What it cannot parse it allows: a write inside `python - <<EOF`, a path in a variable the command
  does not assign, a relative path after a `cd` it cannot read. Linked worktrees are never blocked.
  It fails open on every unknown; a lookup refused with a 429 lets the write through and says so
  after that tool call, once per 15 minutes a repository. It only reads the lease, and it
  reconstructs your holder id as `<hostname>/<session-prefix>`, so claiming under another string
  blocks your own edits.
- **This account keys leases by repository** (`_admin/settings.md`): a checkout's key is
  `repo:<normalized remote>`, and the session-start line names the mode.
- **Taking a lease is Eugene's act, in the UI**: he transfers it or force-releases it on the
  account's Agents page. When he says "take the lease", point him there; never force a release,
  through a tool or through `pc-curl`.
- **An applied handoff stays unstaged for his commit** (the global `CLAUDE.md` § Git / npm gates):
  apply it without staging, keep the patch file until the commit is in `git log`, and leave a
  handoff that loosens a gate or a permission (a `settings.json` `permissions` change, a gate made
  to allow what it refused) for his word.
- **Ring the bell, and ring back.** Every handoff rings, a question included, except a clean
  `run-check`, which apodict's session takes at its next stop; the
  steps are the plugin's (`send.md` § 4, `receive.md` § 5). In this fleet `ListAgents` names a
  peer `<cwd-basename>-<xx> [<ref>]`, never by its holder id, so send to every peer named after the
  target's checkout folder, which is the handoff's `project`, never after the remote's basename:
  vault-storage's remote is `github.com/apodictum/pc`, and its sessions are `vault-storage-<xx>`.
  With no such peer, say in the stop report that the handoff waits for a session there.
