# Claims, leases, and handoffs

Part of the vault skill: the table in its `SKILL.md` says which file holds a section named here.

### Note leases — a maintenance pass reserves its notes

A pass that processes notes (an ingest, an enrichment, a duplicate merge, a
compaction) leases them first, as one batch of `note:<path>` resources, a
folder's `note:<prefix>/` covering every note under it (vault-storage D609,
D610; work claims until 11e-5), so a pass running beside it leaves them
alone:

```bash
vault-curl /leases/claim -X POST -H 'Content-Type: application/json' \
  --data-binary '{"holder": "<host>/<session>", "resources": ["note:<path>", "note:<folder>/"], "ttl_seconds": 1800}'
```

**Always send `ttl_seconds`,** sized to the run: a batch with none holds for
the lease's four hours, so a crashed pass would keep its notes that long. The
batch is partial: `claimed` is what you got, `held` lists each resource
another lease holds, with its holder and expiry; work on what you got and
skip the rest. Keep the `claim_token`, pass it to your own moves, supersedes,
and deletes of those notes, renew with `POST /leases/renew` and `{holder,
claim_token, ttl_seconds}` when a run outlasts its TTL, and release with
`POST /leases/release` and `{holder, claim_token}` when the pass ends. The
raw inbox's `ready` list and lint's `unenriched_records` already leave
leased notes out, so read a worklist before you lease, never after.
The plugin's `/sweep` scripts and `reorg-batch.mjs` lease for you; `/ingest`
and the duplicate merge lease by hand (their procedures say where). Until the adapter's release after 11e-5, the batch form is REST
only: `lease_claim` takes one `resource`.

**A 409 `claimed_by_other` on a move, supersede, or delete** means another
pass holds that note, or, on a move or a supersede's archive slot, the path
the note would arrive at (server from 2026-10-21, vault-storage D396;
`details.item` names the lease's resource, or a work claim's item). Leave
the note, move it elsewhere, or come back after the pass; edits and appends
are never blocked, so ordinary writes need no lease. **Never force a
release**, even when a lease looks stuck: one another holder left behind is
the operator's to end on the agents page (`/ui/agents.html`). From adapter
0.15.0 neither `vault_work_release` nor `lease_release` offers
`force`; the REST route's `force` is a signed-in person's act, refused to
an agent's key.

**A call that fails with `code: "network"` says what happened** (adapter ≥
0.12.0; server from 2026-09-29, vault-storage D99). The usual cause is a
deploy: the server restarts briefly. From adapter 0.18.0 (vault-storage D457,
D459) a connection never made (refused, timed out, no route or name server)
is repeated whatever the method, the waits doubling from a quarter second to
16 s, for two minutes, and the hosted front's 503 `tenant_unavailable` and
`verification_unavailable`, which applied nothing, are waited out the same
way, so a restart, or a reboot of about a minute, passes unseen. From adapter
0.19.0 a `tenant_unavailable` whose `details.reason` is `database`, a request
that reached no database, is waited out for ten minutes, the time a resize of
the database takes (vault-storage D491). Once one
call has waited the two minutes out, later calls try once until the vault
answers again, their error naming since when in `details.unreachableSince`:
the vault is down, so do not repeat such a call at once. When the error still
arrives, read `details.cause`: a connection never made sent nothing, so
repeat the call once `health` answers; a message that says the write
may have applied went out before the connection dropped, as did a 502
`tenant_dropped`, so read the document before sending it again, since an
`append`, or a `replace` whose `to` contains its `from`, applies twice. An
adapter before 0.18.0 repeats only a refused connection, every half second
for eight seconds, and one before 0.12.0 reports every case as `network
error: fetch failed`: treat a failed write there as possibly applied.

**A 400 `secret_detected` means the write carried something key-shaped**
(server from 2026-10-08, vault-storage D171): `details.found` names each find
as `{field, line, kind}`, never the value. `field` is a JSON pointer into the
body, `body` for a raw one, `path` for the note path or other path the request
names, or `?<name>` for a query value (server from 2026-10-09, vault-storage
D178), since a path becomes a file name and a query value can be stored. Take a real secret out of the text
and write again; it never belongs in the vault. **The override is
Eugene's call, never yours**, as `git commit --no-verify` is for the dotfiles
hook: an override you send on your own judgment stores a value you may have
misread as a fake. So stop, tell him which field, line, and kind were refused and
why you believe it is a fake, and send the override only on his word for
that write. On his word, pass `allow_secret: true` to that one call (adapter ≥
0.16.0, on every tool that sends a body). An older adapter refuses the argument
as undeclared, so there use the `POST /vault/edit` or `PUT /vault/{path}`
fallback through `vault-curl` with `-H 'X-Program-Clerk-Allow-Secret: 1'`.
**A 400 `unscannable_content`** (server from 2026-10-09, vault-storage D179)
is the same refusal for a handoff artifact the server cannot read, a bundle
or a patch's binary hunk (kinds `bundle`, `binary-hunk`), and the same rule
holds: send a text patch, or ask Eugene before `allow_secret`.

**Never rewrite a whole document to change one frontmatter key.** That is the
single most common reason an agent reaches for a full-document write, and it is
the highest-risk way to do the lowest-risk edit. Use the atomic FM patch —
`patch_fm({record_id, ops: [{op: "add", path: "/related", value:
"[[projects/x/queue-archive]]"}]})`, or on a pre-0.1.0 adapter:

```bash
vault-curl /sections/<record_id>/fm -X PATCH -H 'Content-Type: application/json' \
  --data-binary '{"ops": [{"op": "add", "path": "/related", "value": "[[projects/x/queue-archive]]"}]}'
```

One op per array member; `add` is idempotent on an existing member. The response
echoes the resulting array, so the effect is visible without a re-read. Get the
`record_id` from `list_pieces({file_prefix: "<path>"})`. Note the id is a *record* id, not a path.

**Conditional writes from an MCP read** work as of adapter 0.1.0:
`read_file({path, include_etag: true})` returns `{path, etag, composed,
content}`, and that `etag` goes straight back as `expected_etag` on
`write_file` / `update_piece` — the write lands only if nobody
else wrote in between, otherwise 412 `precondition_failed` with
`details.current_etag` to re-read and retry against. `composed: true` marks an
atomized-folder view with no single file behind it; edit its pieces instead.
On a pre-0.1.0 adapter the read carries no tag at all, so there is nothing to
seed a conditional write with — use `vault-put --replace`/`--append` there,
which performs its own atomic server-side op and never trusts your earlier
read. Either way, prefer `append`/`replace` over a
read-then-rewrite: they need no ETag because the server holds the document.

### Agent coordination — repo leases and handoffs

The protocol is the Program Clerk plugin's handoff skill (`/program-clerk:handoff`, with its
`references/send.md` and `references/receive.md`): who a session is to a checkout
(`handoff.mjs who`), the path before editing another repository (a side claim on a clean tree, a
worktree and a handoff otherwise), the session-start claim and the subordinate line, sending (a
worktree, `handoff_create` with `touches`, the patch through `handoff.mjs attach`,
`handoff_verify`), receiving (`handoff_claim`, `handoff.mjs fetch`, `git apply --check`, one
resolution, the submitter's worktree removed), rework, and discussion. Follow it there; this section
holds only what this fleet adds.

- **Bash writes are gated too.** claude-config's `hooks/vault-lease-gate.sh` (D759) adds one check
  to the plugin's: a write-shaped Bash command into a checkout another holder leases is blocked. It
  parses redirections, `sed -i`, `tee`, `cp`/`mv`/`rsync` destinations, `rm`, `mkdir`, `touch`,
  `prettier --write`, `npm install`, the working-tree-mutating `git` verbs (never `worktree`, never
  `apply --check`), and a path-like value of `--store`, `--out`, `--output`, or `-o` after any
  command, with `cd` tracked, heredoc bodies ignored, and a variable the command assigns followed.
  What it cannot parse it allows: a write inside `python - <<EOF`, a path in a variable the command
  does not assign, a relative path after a `cd` it cannot read. Linked worktrees are never blocked.
  It fails open on every unknown; a lookup refused with a 429 lets the write through and says so
  after that tool call, once per 15 minutes a repository. It only reads the lease, and it
  reconstructs your holder id as `<hostname>/<session-prefix>`, so claiming under another string
  blocks your own edits.
- **This account keys leases by repository** (`program-clerk/settings.md`, vault-storage D760): a
  checkout's key is `repo:<normalized remote>`, and the session-start line names the mode.
- **Taking a lease is Eugene's act, in the UI** (2026-09-19): he transfers it or force-releases it
  on the account's Agents page. When he says _"take the lease"_, point him there; never force a
  release, through a tool or through `vault-curl`.
- **An applied handoff stays unstaged for his commit** (D73; the global `CLAUDE.md` § Git / npm
  gates): apply it without staging, keep the patch file until the commit is in `git log`, and leave
  a handoff that loosens a gate or a permission (a `settings.json` `permissions` change, a gate made
  to allow what it refused) for his word.
- **Check your lease after a gap.** After a long gap or any Program Clerk error, read that the lease
  still names you before the next mutating burst. Losing it is demotion, not damage (vault-storage
  D23): send the work as a handoff, and re-claim a side lease yourself if you still need it.
- **Ring the bell, and ring back.** Every handoff rings, a `run-check` and a question included; the
  steps are the plugin's (`send.md` § 4, `receive.md` § 5). In this fleet `ListAgents` names a
  peer `<cwd-basename>-<xx> [<ref>]`, never by its holder id, so send to every peer named after the
  target's checkout folder, which is the handoff's `project`, never after the remote's basename:
  vault-storage's remote is `github.com/apodictum/pc`, and its sessions are `vault-storage-<xx>`.
  With no such peer, say in the stop report that the handoff waits for a session there.
