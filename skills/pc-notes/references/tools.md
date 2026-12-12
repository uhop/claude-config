# Choosing a Program Clerk tool

Part of the pc-notes skill: the table in its `SKILL.md` says which file holds a section named here.

## Which tool

The plugin's MCP tools are `mcp__plugin_program-clerk_program-clerk__<name>`. They are deferred, so
load the ones you need before the first call:
`ToolSearch("select:mcp__plugin_program-clerk_program-clerk__read_file,…")`. Each description gives
the tool's rules and the shape of its answer, so follow it and don't probe.

| To | Load |
| --- | --- |
| Read a note, its frontmatter alone, one section, or one item, table row, or tail | `read_file`, `read_meta`, `read_section`, `read_span` |
| Find notes by words or meaning, by frontmatter fields, by folder, or by links | `search`; `query`, `list_pieces`; `list_folder`; `backlinks`, `neighborhood`, `similar` |
| Check a draft or a tag against what exists | `propose`, `tag_nearest` |
| Change part of a note, or one of its tags | the tools the plugin's `notes` skill names; `tag_add`, `tag_remove` |
| Write, replace, rename, or remove a whole note | `write_file`, `supersede`, `move`, `delete_file` |
| Split a note past its size bound, regroup its pieces by topic, or undo a split | `split`, `join` |
| See or restore an earlier version | `history`, `read_file` with `at`, `restore` |
| Learn what a project holds, or what changed in it | `resume_bundle`, `project_changes` |
| Read or write a log, a run, or a table under `projects/<project>/data/` | `data_read`, `data_write` |
| Check the account, or feed its maintenance | `status`, `lint`, `suggestions_summary`, `raw_inbox`, `cleanup_lint`, `embed_pending`, `run_scans` |
| Reserve a repository or notes, or hand work over | the `lease_*` and `handoff_*` tools (`coordination.md`) |
| Read or change a queue, or see where a project's work is tracked | the plugin's `queue` skill; `queue-items.mjs trackers <project>` |

`check_edges` and `incremental_reindex` answer 404 here: this account's server is on Postgres, which
has neither.

## What the descriptions leave out

- **The next decision's number**, once `decisions.md` is a folder: `query({folder:
  "projects/<project>/decisions", sort: "sequence_key", order: "desc", limit: 1})`, and read the
  number in the title.
- **A new section goes to its topic's piece** in a folder grouped by topic (`list_pieces` with the
  folder as `filePrefix` lists the pieces; a topic piece has `grouped: true`): `append` to that
  piece's path. An append to the note's own path lands as a piece of its own, which `/sweep` has to
  regroup.
- **A file's bytes stay out of your context.** A handoff's patch goes through the plugin's
  `handoff.mjs attach` and `fetch`; another artifact, such as a JSON batch, through
  `pc-curl /handoffs/{id}/artifact -X PUT --data-binary @FILE`, and back with `-s > FILE`. For a
  large note, see `shell.md` § `pc-put`.

## Operations with no tool

Call these through `pc-curl`:

- `/resolve?wikilink=<target>`, the note a wikilink leads to; `/system/notices`.
- `/maintenance/folder-listing?path=<folder>/`.
- `/maintenance/find-duplicates`, `find-compaction-candidates`, `find-retention-candidates`, and
  `find-upgrade-signals`, each one of the scans `run_scans` runs together.
- `/maintenance/cleanup-tag-aliases`, and `/sections/{recordId}/summary-checked`, which the sweep's
  scripts call.
