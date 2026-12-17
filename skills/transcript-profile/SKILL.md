---
name: transcript-profile
description: Profile agent tool-call patterns by parsing Claude Code session transcripts under `~/.claude/projects/`. Reports per-tool call counts, total wall-time, p50/p95/avg latencies from issue, each call's own cost (the gap from the previous result in its message), and result bytes (what each tool puts into context). Also splits each session into the agent working and the session waiting on the user, with each wait labeled by the kind of stop, with `--sequences` finds repeated tool-call sequences and the values one call passes to the next, and with `--errors` gives each tool's error rate, the errors that recur, and whether the next try worked. Use when the user asks "what are we doing most often", "what's the slowest tool", "which tool fails most", "which tool fills the context", "where should we optimize", or invokes /transcript-profile. Source data is the JSONL session logs Claude Code writes locally; no external service.
license: BSD-3-Clause
compatibility: Node.js 22 or later, and Claude Code's transcripts under ~/.claude/projects.
user_invocable: true
---

# Transcript profile — what the agent spends time on

Walks every `~/.claude/projects/*/*.jsonl` session transcript, pairs each `tool_use` with its `tool_result` by id, and reports aggregate counts, latencies, and result bytes per tool. Answers the user's "where should we optimize?" question with measured data instead of guessing.

## Invocation

```
/transcript-profile                   # all projects, all time, top 20
/transcript-profile --days N          # only sessions modified in last N days
/transcript-profile --project NAME    # filter to a project dir whose name contains NAME
/transcript-profile --top N           # cap report rows (default 20)
/transcript-profile --include-sidechain  # include sub-agent (Task) transcripts
/transcript-profile --json            # JSON output instead of markdown
/transcript-profile --sequences       # repeated call sequences, and values passed between calls
/transcript-profile --sequences --tools mcp__github__   # one tool family, by name prefix
/transcript-profile --errors          # each tool's error rate, the errors that recur, and the next try
/transcript-profile --errors --days 7 --tools mcp__github__   # one server, after a change to its tools
/transcript-profile --root DIR        # transcripts root (default ~/.claude/projects)
```

Combinable. `--days 7 --project my-app --top 10` answers "what did work on my-app look like this week."

## Procedure

1. **Run the script** verbatim with the user's args:

   ```bash
   node "${CLAUDE_SKILL_DIR}/profile.mjs" $ARGUMENTS
   ```

   Where `${CLAUDE_SKILL_DIR}` or `$ARGUMENTS` still shows as written, put the folder that holds this file and the user's arguments in its place. Output is markdown by default, and the script parses the arguments itself.

2. **Highlight what stands out** in 2–4 bullets after the table:

   - Which tool dominates total time? (Usually Bash, by a wide margin — long-running tests/builds/installs.)
   - Which tool has the worst p95 vs p50 ratio? (Outliers — often web fetches or long Bash commands.)
   - Are MCP tools (`mcp__*`) showing high per-call latency? Network/round-trip overhead is worth flagging.
   - Are there tools the user might not realize are being called heavily?
   - Is the tool slow, or the batch? p50/p95/Avg run from the call's issue, so a call issued with siblings in one message carries the batch's wait and the siblings' execution; since Claude Code 2.1.275 a batch's mutating calls start only after the message finishes streaming. Own p50/p95 is the gap from the previous result in the same message and answers "is this tool slow"; the Batched column says how much of the tool's traffic that distinction applies to.
   - Which tool puts the most bytes into context? The bytes table is the ceiling on any saving from a read gate or a cheaper-model delegation: a class of reads that is 9% of result bytes saves at most 9%, whatever a per-read benchmark claims.

3. **Don't read into the "pending" count** unless it's a large fraction. A small pending tail is normal — the most recent in-flight session shows up as unmatched, and very long-context sessions can lose tool_use/result pairs across a compaction boundary. The counts stay correct; the latency stats are computed from matched pairs only, so they're not skewed by pending.

4. **Read the bytes as a lower bound.** They are result bytes as stored in the transcript, not tokens (divide by about four for a token estimate). A result the harness spilled to disk shows up as its short path, so a very large result is under-counted, never over.

## Data shape (for reference)

Each transcript line is one of: a session-meta record (permission mode, snapshot), a user message (with `tool_result` blocks in `message.content`), or an assistant message (with `tool_use` blocks). Top-level `timestamp` is when the line was written; pairing `assistant.tool_use.id` with `user.message.content[].tool_use_id` recovers latency.

`tool_result.content` is a string or an array of blocks; the byte count sums the text blocks.

The block rows of one assistant message share `message.id`; the own cost and the batched count group tool calls by it. A row without one counts as its own message, which never over-attributes batching.

Sub-agent transcripts live beside the session file as `<session>/subagents/agent-*.jsonl`; older sessions marked such rows `isSidechain: true` inside the session file instead, and both forms are honoured. Excluded by default — they double-count work that the parent's `Agent` call already includes in its own latency. Add `--include-sidechain` to drill into sub-agent breakdowns; the header then reports the sub-agent transcript count beside the session count.

## Working and waiting

`waits.mjs` divides each main session. A wait runs from the last agent row, a tool result included, to the prompt that answers it; the rest of the span is working, so a message queued during a run counts as working. A slash command ends a wait; `[Request interrupted` and `Stop hook feedback:` do not, since the harness writes those. A wait of 30 minutes or more is often work in another session, so the report gives both sides. Each wait is labeled by the message before it, and a stop can carry more than one:

- `command`: a fenced block starting with `!`.
- `question`: the closing paragraph holds a `?`. A stop states its question and then its pick, so it rarely ends on one.
- `commit`: the message ends on a fenced one-line subject.
- `report`: none of these.

The labels read the wording, so a question asked earlier in a stop reads as `report`, and `question` undercounts.

## Repeated sequences

`--sequences` answers whether a repeated sequence should be an operation of its own. It prints two things, each ranked by how many transcripts show it, in place of the tool tables.

- **Sequences:** runs of 2, 3, and 4 consecutive calls in the family, a repeat of one call collapsed.
- **Values:** a string of 8 or more characters in a call's input, found in one of the previous 12 results and absent from that call's own input. A step outside the family gets `Through`, the family's call before it, so a `sed` over a downloaded note is credited to the read. A string match bounds causation from above, so read the calls before believing a row.

`--tools` matches a name prefix, so a call that reaches the family through `Bash` counts only as `Bash` and appears only under `From`.

## Tool errors

`--errors` audits how well agents use a tool, such as an MCP server's after a change to its descriptions. It prints two tables in place of the tool tables, and `--tools` narrows both. Add `--include-sidechain` to count the sub-agents' calls too.

- **Tools,** by errors: the rate, how the next try went, the answers too large for the context (`Too large`, saved to a file), and the calls whose input an earlier call in the transcript already had (`Repeats`, deliberate polling included).
- **Errors that recur:** an error's text without its paths, ids, and numbers, with the fields the latest case sent. Errors seen once are only counted.

Read them so:

- **A refused argument that recurs** names what agents expect. Compare `Fields sent` with the tool's schema, and propose to accept that name or to say the right one in the description.
- **A low "Next worked"** can mean that the error's text doesn't say what to do. Read a few cases before proposing a new text.
- **A refusal by a hook or a permission check** counts as an error of the tool it stopped, and may be the check at work.
- **`Last`** tells an error that a change already fixed from one that still happens.

The next try is the next message that calls the same tool, whatever its input, so for `Bash` it is often another command. A call counts once, though a second transcript can hold a copy of it, such as a sub-agent's. A server added both by hand and by a plugin is one server, under the name `mcp__<server>__`. A command that fails without the harness marking its result as an error isn't counted.

## When the report is useful

- After a long stretch of work, asking "what should we optimize?" — the dominant total-time tool is the answer 90% of the time.
- Comparing pre/post a change to see if it actually saved wall time.
- Spotting drift in tool latency — if a previously-fast tool starts averaging 5× higher, something regressed.
- Validating that a new tool (e.g., a fresh MCP integration) has acceptable per-call overhead, and with `--errors`, that agents call it correctly.
- Before building a read gate or delegating reads to a cheaper model: the byte share of the reads in question bounds the saving.

## Tests

`node --test *.test.mjs` in this folder builds a transcript tree in a temp dir and drives the script through `--root`, pinning the byte and latency arithmetic, the own cost and batched count on a three-call message, the sub-agent walk, the `--days` / `--project` filters, the markdown table, and the errors' names, next tries, and single count.

## When it's NOT the right tool

- Per-call args / specific commands run — the script aggregates by tool name only, not args. (Future: add `--by-args` for Bash subcommand bucketing.)
- Server-side latency in tools that hit external services. The "tool wall time" includes network + remote work; you can't separate them from this data alone.
