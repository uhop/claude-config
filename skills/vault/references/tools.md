# Choosing a vault tool

Part of the vault skill: the table in its `SKILL.md` says which file holds a section named here.

## Connection

### Surface split — MCP first, `vault-curl` for what MCP still lacks

**Adapter ≥ 0.1.0 reached parity with the REST API** (`@uhop/vault-storage-mcp`,
2026-08-03). Before that it was reads-only-plus-one-dangerous-write, and the
table below read very differently. The gate is self-resolving: your registered
tool list is in context, so *if the tool named below is present, use it*; if it
is not, this adapter predates parity — fall back to the `vault-curl` form given
in the same row.

| Operation | Use | Fallback on a pre-0.1.0 adapter |
| --- | --- | --- |
| Reads — document, folder, search, lint, status, suggestions, queue slices, graph | **MCP tools** | (always existed) |
| Body edits — append, replace-a-string | **`append` / `replace`** | `vault-put --append/--replace` |
| One `## Heading` section — read it, or replace its content leaving every other byte alone | **`read_section` / `replace_section`** (adapter ≥ 0.7.0; server ≥ 2026-09-06) | `vault-curl '/notes/<path>?section=<heading line>'` + `POST /notes/edit` with `{path, op: "replace-section", heading, body}` |
| One span — a section by its heading's leading text (a heading cited without its date) or under a parent, one queue item by its bold title, or one table row by its first cell — read whole or cut to its tail or head, or a `replace` whose `from` need be unique only inside it | **`read_span`**, and **`replace`** with `within` (and `count`, the number it asserts), `prefix` on `replace_section` and the item tools (adapter ≥ 0.18.0; server ≥ 2026-10-26, vault-storage 4h) | `vault-curl '/notes/<path>?item=<title>&section=<heading>&tail=<bytes>'` (or `section` with `prefix=true`, or `row`) + `POST /notes/edit` with `{path, op: "replace", from, to, within: {item: "<title>"}}` |
| A note's tail or head with no span — the newest entries of a rolling note, the last decision's number in a decisions note still whole (§ A split note for one split) | **`read_span`** with only `tail` or `maxBytes` (adapter ≥ 0.19.0; server ≥ 2026-10-28, vault-storage D514): the body, frontmatter left out, no `hash`; a composed folder note is a 409 `composedView` naming its pieces, since their order is not its newest (D515). Any cut keeps whole lines while they fill half of it and otherwise fills the rest from the line past them | `vault-curl '/notes/<path>?tail=<bytes>'` |
| An item in a note that is no queue (§ A queue is the plugin's `queue` skill) — remove it, insert it, or move it between documents with a trail after its title | **`remove_item` / `insert_item` / `move_item`** (adapter ≥ 0.7.0; server ≥ 2026-09-06, D35) | `POST /notes/edit` with `{op: "remove-item" \| "insert-item", …}` + `POST /notes/move-item` |
| One frontmatter array member (`related:`, `agent.tags_suggested`) | **`patch_fm`** | `PATCH /sections/{recordId}/fm` via `vault-curl` |
| One `tags:` member — the server refuses `/tags` in an FM patch (400 `protectedField`, since tags are taxonomy-validated) | **`tag_add` / `tag_remove`** (adapter ≥ 0.9.0) | `vault-curl /sections/{recordId}/tags -X POST` with `{"tag": "<tag>"}`, and `vault-curl /sections/{recordId}/tags/<tag> -X DELETE` |
| The nearest existing tags for proposed names or a draft's text, before minting (§ Note format) | **`tag_nearest`** (adapter ≥ 0.12.0; server ≥ 2026-09-28, vault-storage D82) | `vault-curl /tags/nearest -X POST -H 'Content-Type: application/json' --data-binary '{"tags": ["<name>", …]}'` |
| Whole-document create or rewrite | **`write_file`** (`expectedEtag` when the read might be stale; `strictTags: true` when the note carries `tags:`, `strictEdges: true` when it carries `edges:`, both adapter ≥ 0.12.0, § Note format) | `vault-put --fm/--body` |
| Replace a note, archiving the old one | **`supersede`** | `POST /notes/supersede` via `vault-curl` |
| Split a note past its size bound into a folder of pieces, one per `##` section, the note archived with its `recordId`, or regroup a split note's pieces by topic (§ A split note, § Split by topic below) | **`split`** (adapter after 0.19.0; server ≥ 2026-11-01, vault-storage D573) | `vault-curl /notes/split -X POST -H 'Content-Type: application/json' --data-binary '{"path": "<path>"}'` |
| Join a split note back into one note, the archived note restored with the folder's text (§ A split note below) | **`join`** (adapter after 0.19.0; server ≥ 2026-11-01, vault-storage D574) | `vault-curl /notes/join -X POST -H 'Content-Type: application/json' --data-binary '{"path": "<path>"}'` |
| The notes directly in a folder whose frontmatter contains given fields, sorted by a field and paged, no bodies: the read under a folder of item notes (a skill's queue, decisions, a board) | **`query`** (adapter after 0.19.0; server ≥ 2026-11-01, vault-storage D578; Postgres alone, a SQLite server answers 501) | `vault-curl /notes/query -X POST -H 'Content-Type: application/json' --data-binary '{"folder": "<folder>", "match": {"status": "active"}, "sort": "<field>"}'` |
| Restore a note to one of its versions; content not yet committed is committed first, so it stays a version | **`restore`** (adapter ≥ 0.13.0; server ≥ 2026-09-30, vault-storage D115) | `vault-curl /notes/restore -X POST -H 'Content-Type: application/json' --data-binary '{"path": "<path>", "sha": "<sha>"}'`, with `fromPath` when a rename came between |
| Rename preserving `recordId` | **`move`** | `POST /notes/move` |
| Search-before-write | **`propose`** | `POST /notes/propose` |
| Raw inbox, cleanup-lint, embed-pending, incremental-reindex, run-all | **`raw_inbox` / `cleanup_lint` / `embed_pending` / `incremental_reindex` / `run_scans`** | `vault-curl /maintenance/…` |
| Repo leases — list/events, claim/renew/release/transfer | **`vault_lease_*`** (adapter ≥ 0.4.0; § Agent coordination in `coordination.md`). A server from D67 (2026-09-27) on wants the claim's `claimToken` on renew/release/transfer; an adapter without that parameter cannot send it, so use the fallback with `claimToken` in the JSON body | `vault-curl /leases[/events]` + `POST /leases/claim\|renew\|release\|transfer` |
| Note leases — reserve the notes a maintenance pass processes, renew, release, list (§ Note leases in `coordination.md`) | None until the adapter release after vault-storage 11e-5: `lease_claim` takes one `resource`, and the `vault_work_*` tools reach the work claims the leases replace. Adapter ≥ 0.15.0 takes `claimToken` on `move`, `supersede`, and `delete_file`; an older one refuses it as an undeclared argument, so use the fallback for a move that carries a token | `vault-curl /leases/claim -X POST -H 'Content-Type: application/json' --data-binary '{"holder": "…", "resources": ["note:<path>", "note:<folder>/"], "ttlSeconds": 1800}'`, `POST /leases/renew\|release` with `{holder, claimToken}`, `GET /leases?prefix=note:`; `POST /notes/move` and `/notes/supersede` with `claimToken` in the body, `DELETE /notes/<path>?claimToken=…` |
| Handoffs — create/list/get/events, claim/resolve/resubmit/note/verify | **`vault_handoff_*`** (adapter ≥ 0.5.0; `handoff_verify` and `touches` ≥ 0.7.0; § Agent coordination in `coordination.md`). From D67, resolve wants the claim's `claimToken`; on an adapter without it, use the fallback | `vault-curl /handoffs[/{id}\|/events]` + `POST /handoffs[/claim\|resolve\|resubmit\|note\|verify]` |
| Handoff artifact — the git patch being handed over | **`handoff_put_artifact`** (adapter ≥ 0.6.0); **read it to a file**, not into context: `vault-curl /handoffs/{id}/artifact -s > work.patch` | `vault-curl /handoffs/{id}/artifact -X PUT --data-binary @work.patch` |
| A data file — opaque text under `projects/<project>/data/` (never `.md`), kept apart from the notes and never parsed, indexed, or searched: logs, dated runs, tables | **`data_read`** (one file, `includeEtag` for its etag, or the files under `prefix`; on Postgres `versions` lists the texts a replace or a delete overwrote, kept 18 days, and `version` reads one, which a replace writes back to undo the overwrite) / **`data_write`** (`op` `replace`, `append`, or `delete`, `expectedEtag` sent as `If-Match`) (the adapter release after 0.19.0; server ≥ 2026-10-30, vault-storage D547, 10c; the versions from 2026-10-31, 10k) | `vault-curl '/data?prefix=<p>'`, `vault-curl /data/<path>` (the text, its `ETag`), `'/data/<path>?versions=1'` and `'?version=<id>'`, and `-X PUT` / `-X POST` (append) / `-X DELETE` on `/data/<path>` with the text as the body and `-H 'If-Match: <etag>'` to fence |
| `/commit`, snapshots, `cleanup-tag-aliases`, `release-embedder`, `folder-listing`, individual `find-*` scans, `summary-checked` (the enrich pass's confirmation, D289) | **`vault-curl`** | — deliberately not exposed on MCP |

**A split note** (vault-storage D573): `split` cuts a note at its
`##` headings into the folder its stem names, a piece per section with
the text before the first heading in `_lead.md`, and archives the note
with its `recordId`. The path still reads whole, a wikilink to it
resolves to the folder's `_about.md`, and `append` to the path
files each `## ` section of its text as a new piece after the last, so a
lesson appended as a section lands as before. A project's rules note,
`projects/<name>/feedback.md` whole or split, is a person's to write: an
agent proposes a rule with `propose_rule`, and its writes there are
refused 403 `personOnly`; `split` and its regroup stay open to any key.
`replace` and `replace_section` on the path reach the piece
holding their text or section, and `read_span` reads a section,
item, or row from the composed view (server from 2026-11-01,
vault-storage D577). Text appended before a first heading and the item
tools on the path are a 409 `composedView` naming the folder: find the
piece with `list_pieces({filePrefix: "<folder>/"})` and edit it.
The server refuses a record other than decisions (a queue archive,
`sessions.md`) and `state.md`, which tools read by their path. `join` undoes a
split (D574): the archived note returns to the path with its
`recordId` and the folder's current text, sections appended since
included, and the folder's notes are deleted; a subfolder, such as a
compaction's `archive/`, stays where it is (D577).

**A decisions note splits into one note per decision** (vault-storage 11c-1,
server from 2026-11-01), `projects/<name>/decisions/<heading's slug>.md`,
with no topics and without the note's tags. Nothing a session does at the
path changes: `append` of one `## D<n>. Title (date)` section with
`agent: {}` files the next item, `replace` and `replace_section`
reach the item holding their text, and a span read of `## D45` with `prefix`
reads it. Two things do change. A tail read of the path is a 409
`composedView`, so the next number comes from the newest item:
`query({folder: "projects/<name>/decisions", sort: "sequence_key",
order: "desc", limit: 1})`, or its `vault-curl /notes/query` form, and its
title. An append with no `##` heading is a 409 too, so a one-line record goes
in as a section of its own. `list_pieces({filePrefix:
"projects/<name>/decisions/d45-"})` finds an item's path.

**Split by topic** (vault-storage D576): pass `topics` to `split`,
each `{name, title?, sections}` with `sections` the headings of whole
`##` sections, so a folder holds a few topic pieces in place of one per
section. Read the note's headings first (a `read_file`, or the
pieces of a split folder), group sections a session would read together,
and keep each topic under about 20 KB; every section must be claimed
exactly once, a repeated heading taking the next occurrence, or the
server answers 400 `invalidTopics` naming the headings left over; name
a section by its number from 0 in place of its heading where like
headings repeat ("What shipped"), so each lands in the topic meant
(D577). With
`topics` on a note already split, `split` regroups its pieces in one
transaction and archives nothing (server from 2026-11-06, vault-storage
D622): every section goes to a topic piece unchanged, a topic keeps the
existing piece holding most of its text, a topic piece ahead of an appended
one, with its path, `recordId`, history, and summary, so a renamed topic
only retitles it; any other topic is a new piece, and a piece no topic keeps
is deleted and named in `removed`. Send `expectedEtag` from the composed
view as read. `pieces`, the names of some of the folder's pieces, scopes the
regroup to them (D624): the topics cover their sections alone and the rest of
the folder stays as it is. Name a piece past its bound alone to cut it into
two topics, or an appended piece and the topic piece it joins to gather it;
never re-list the whole folder. A topic piece is marked `grouped: true`
and carries its sections under their own headings. **In a grouped
folder, append a new section to the topic piece it belongs to**
(`append` to that piece's path; `list_pieces` lists the
topics), so the folder stays a few topics; an append to the note's path
still lands, as a piece of its own, which lint lists under
`ungroupedPieces` and `/sweep` regroups into its topics (vault-storage
D622).

**Scripts cannot call MCP tools.** MCP is an agent-level surface, so
`vault-put.mjs`, `reorg-batch.mjs`, and the plugin's scripts call the REST
API. Parity changes what *you* call directly; it changes
nothing inside the batch harnesses.

The three data-loss guards that used to justify routing every write through
`vault-put` are **server-side as of 2026-08-03** (`46f6bf7`): an empty body
(400 `emptyBody`), a literal-`"null"`/`"undefined"` body (400 `nullBody`),
and a null top-level FM value (400 `nullFrontmatterValue`) are refused on
`PUT /notes/{path}` and `PUT /sections/{id}` no matter which client sends
them. `vault-put`'s own checks are now a fast-fail convenience, not the only
line of defence — which is what makes an MCP write safe at all. (The
`emptyBody` rule exempts a document whose *stored* body is already empty, so
an FM-only op that round-trips the body is never bricked.) Removal is
`delete_file`; replacement-in-favour-of-other-content is
`supersede`, never a delete.

### Reads: the MCP tools

Registered as `mcp__plugin_program-clerk_program-clerk__<name>`; fetch schemas with
`ToolSearch("select:mcp__plugin_program-clerk_program-clerk__read_file,…")` before the first call
(deferred tools are name-only until then).

| Need | Tool |
| --- | --- |
| Session-start bundle (reindex + lint + suggestions + workflow + logs + project) | `resume_bundle` |
| Read a document (composes atomized folders from `<stem>.md`) | `read_file` |
| One section of a document, with the document's etag | `read_section` (adapter ≥ 0.7.0) |
| Frontmatter only, no body | `read_meta` |
| A note's committed versions, and the note as it was at one | `history`, then `read_file` with `at` and the version's own `path` (adapter ≥ 0.13.0; server ≥ 2026-09-30, vault-storage D115); before that adapter, `vault-curl /history -G --data-urlencode 'path=<path>'` and `vault-curl '/notes/<path>?at=<sha>'` |
| Where a project's work is tracked and which tracker is primary | `queue-items.mjs trackers <project>` (`--json` for the whole view; § Note format on declaring it) |
| What changed in a project's notes and queue since a time or a commit | `project_changes` (adapter ≥ 0.13.0; server ≥ 2026-09-30, vault-storage D117); before that adapter, `vault-curl '/projects/<name>/changes?since=<ISO\|Nd\|sha>'` |
| List a folder | `list_folder` |
| Search | `search` (`mode=lexical` default, `semantic` opt-in); each match carries `at`, its headings and its queue item, which `read_span` and `replace`'s `within` take as they stand, so an edit follows a search with no read (adapter ≥ 0.18.0) |
| Integrity lint | `lint` |
| Indexer/DB state | `status` |
| Pending suggestions by kind | `suggestions_summary` |
| Record listing with filters | `list_pieces` |
| Graph | `backlinks`, `neighborhood`, `similar` |
| Queue slices | `queue-items.mjs` (§ A queue is the plugin's `queue` skill), or `query` on `projects/<name>/queue` |
| Tags | `list_tags`, `tag_info`, `records_by_tag` |
| Repo leases (who holds a repo; event transcript) | `lease_list`, `lease_events` (§ Agent coordination) |
| Handoffs (inbox for a role; one item; transcript) | `handoff_list`, `handoff_get`, `handoff_events` (§ Agent coordination) |

Every tool description names the response shape it returns, including which of
the **three list shapes** it uses — audited against live responses 2026-08-03
(`b1882f7`), so trust the description rather than probing:

- the paginated envelope `{items, offset, limit, total}` (`list_pieces`,
  `backlinks`, `list_tags`, `records_by_tag`,
  `list_suggestions`) — **page by `items.length`, never by the `limit`
  you asked for**; the server caps `limit` at 100 and echoes what it used;
- flat `{count, items}` for the queue slices — unpaginated, so a short result
  means raise the limit, not fetch a second page;
- genuinely unpaginated reads (`list_folder`, `neighborhood`,
  `similar`) — everything comes back at once.

Conditional keys exist and are documented per tool: `requested` on a
`tag_info` alias lookup, `aliasFor` + `requested` on
`records_by_tag`, the `project` echo and per-ref `target`/`matches` on
the queue dependency views. They are absent unless you hit that case, so their
absence is not evidence of anything.

`resume_bundle` takes `{project, logs, projectBodies}` as of adapter
0.1.0 — `projectBodies: ["feedback", "learnings", "decisions"]` delivers
those files with full bodies for `/wrap`'s dedup read. Files named
there bypass the bundle's size budget; the `feedback` body is otherwise
included by default **only while the whole bundle fits 32 KiB** (server ≥
2026-08-04) — above it feedback arrives as `summary` + `bodyBytes` +
`headings` with `bodyOmitted: {reason: "bundleBudget", budgetBytes}`; on
an older server it always ships. On a pre-0.1.0 adapter the parameter is
missing; fall back to
`vault-curl "/system/resume-bundle?project=<name>&logs=0&projectBodies=feedback,learnings,decisions" -X POST -s`.

Requires a key and the server's address:

- The key: the file the Program Clerk plugin renews weekly,
  `${XDG_STATE_HOME:-~/.local/state}/program-clerk/key` (`/pc pair` makes it). `vault-curl`, the
  skill scripts (through the plugin's `connectionOf`, in `vault-settings.mjs`), the session hooks,
  and the MCP server read it first, and `PROGRAM_CLERK_KEY` only on a machine with no file.
- `PROGRAM_CLERK_URL`, set in `~/.env`, which `.bashrc` sources: `vault-curl` and the session
  hooks need it, and the skill scripts take the plugin's default address without it.

`vault-curl` also reads the old names, `VAULT_API_URL` and `VAULT_API_TOKEN` (vault-storage D141,
D206), when the new ones are unset. On the pool, a request past the account's rate is
refused with a 429 that names its `Retry-After`, before it applied: the skill
scripts (through the plugin's `request`) and `vault-curl` send it again after that,
for five minutes at most (vault-storage 7z-2). Both also wait out an outage
(vault-storage 7as-2, D751): a connection never made, or a 503 that applied
nothing, goes again whatever the method, and a read also after a 502, a 503, or
a 504, for 90 s, under an agent's 120 s command limit (question 430); the first
failure writes its time to a file, and every call that meets the outage, in any
process, waits until 90 s past it, then tries once until one gets an answer
(question 431, D755); the hooks wait a few seconds the same way (`hooks/lib/vault-retry.sh`), and
the Program Clerk plugin's `/pickup` hook waits 3 s for the same reason.
An agent's own MCP calls do not wait: after a 503 or a refused connection, wait
and repeat a read, and check whether a write landed before repeating it. `vault-curl`'s only
home is the dotfiles, where chezmoi installs it as `~/.local/bin/vault-curl`; it
reads the new names from 2026-10-14 on.
Never copy another version over it, since chezmoi then refuses to overwrite the
changed file and the daily update fails (2026-10-14).
