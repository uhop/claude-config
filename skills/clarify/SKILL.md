---
name: clarify
description: Drain the agent-workflow clarify-queue interactively — walk pending ambiguous findings from past `/reflect` runs and resolve each via Q&A. Use when the user invokes /clarify, asks to clean up pending agent-workflow clarifications, or wants to convert ambiguous signals into concrete rules. Backed by `projects/agent-workflow/clarify-queue.md` in Program Clerk + `AskUserQuestion`. Companion to `/reflect`.
user_invocable: true
---

# /clarify — drain the agent-workflow clarification queue

Walks pending items in `projects/agent-workflow/clarify-queue.md` interactively, **one item per turn, as a conversation**. Each item carries a question, a source moment, and candidate interpretations filed by `/reflect` or hung from its `--apply` walk. The context comes first, the user can go deeper, ask for an example, or have it researched, and only then picks (or supplies an alternative); the chosen interpretation gets promoted to the right destination — or the item gets rejected as a false positive, or hung again. (Eugene, 2026-09-15: *"sometimes I don't recognize the context and need it and more discussions/examples on it"* — [[projects/agent-workflow/feedback]] § A question carries its context and can be hung.)

Resolved items move to `projects/agent-workflow/clarify-queue-archive.md` so the live queue stays focused on outstanding work.

## Invocation

```
/clarify                # walk up to 5 pending items
/clarify --limit=N      # walk up to N items
/clarify --id=Q-XXX     # walk one specific item
/clarify --all          # walk every pending item of yours (no cap)
/clarify --from=PERSON  # read a teammate's items; only they can say what they meant
```

Manual cadence — no scheduling. One item per turn, so there is no minimum sitting; stop whenever.

The helper also files: `clarify-queue.mjs file --question="…?" --context=@ctx.md --candidates=@cands.md --source="…"` allocates the id and appends the block in the shape the parser reads (`--dry-run` to preview). `/reflect` step 7 and its "Hang it" option use it.

## Procedure

1. **List pending items** via the bundled helper:

   ```bash
   ~/.claude/skills/clarify/clarify-queue.mjs list   # {pending, items: [{id, body}], others: {person: count}}
   ```

   Each item's body carries Created / Person / Source / Question / Candidates lines.
   `list` shows the items of the person whose key this is, and the ones that name
   nobody. Say the `others` counts in one line. `--from=PERSON` lists a teammate's:
   show them, and settle one only on that person's word.
   A GET 404 on the queue → the agent-workflow scaffolding is missing:
   stop and tell the user, don't auto-create. Iterate top-to-bottom
   (oldest first); `--id=Q-XXX` jumps to one; stop after `--limit=N`
   (default 5) unless `--all`.

2. **Walk each item as a conversation, one per turn.** For each item:

   a. **Context first, in chat.** The item's Question and Context lines, then the source moment rendered in human time: `~/.claude/skills/reflect/reflect-context.mjs --project=<dir> --session=<id prefix> --at=<ts>` from the Source line (his words and the reply that followed). For a note-path source, `mcp__plugin_program-clerk_program-clerk__read_file` (fall back to `pc-curl /notes/<path> -s`). Name the session by its subject and day, never by its id.

   b. **Offer the moves in prose, and take them before any options form:** *go deeper* (widen `--before`/`--after`, re-explain in plain words what the agent did and what he said), *show an example* (a concrete before/after under each candidate), *research it* (a lookup, or a sub-agent for anything longer), or *hang it again* (leave it pending). Ask the form only when he asks for it or picks a candidate outright.

   c. **The form**, which stands alone, since the dialog can cover the chat: the question names the moment it is about in a clause, and each candidate's description ends with its example in one line. A longer example goes in chat, directly above. An option takes a `label` and a `description`, and the tool refuses a call with any other field:

      ```
      AskUserQuestion({
        question: "{the session's subject and day}: {the question from the Q entry}",
        header: "Clarify",
        options: [
          {label: "{candidate a}", description: "{what this means / where it routes}. Example: {one line}"},
          {label: "{candidate b}", description: "{...}. Example: {...}"},
          {label: "Reject as false positive", description: "Not a real pattern — discard."},
          {label: "Hang it", description: "Leave it pending; pick it up with more discussion later."},
        ],
        multiSelect: false,
      })
      ```

   d. **Route based on the answer:**

      | Answer | Action |
      | --- | --- |
      | A specific interpretation | Promote per the routing table below; write the artifact; archive the Q-item. |
      | Reject as false positive | Archive the Q-item with a `Rejected:` annotation. |
      | Hang it (Defer) | Skip — leave in `## Pending`; add a `- **Note:**` line to the block if the discussion produced one. |
      | Other (free-form) | Treat the user's text as the authoritative interpretation; ask a follow-up if needed for routing; then promote + archive. |

3. **Routing table** (same as `/reflect`):

   | Promoted as | Destination |
   | --- | --- |
   | Single-project feedback rule | a proposal for Program Clerk's `projects/<name>/feedback.md` (`propose_rule`), which Eugene accepts on `/ui/proposals` |
   | Cross-project rule | claude-config `~/Open/claude-config/CLAUDE.md` (append section) |
   | Workflow improvement (skill / hook / queue item) | Program Clerk's `projects/agent-workflow/queue.md` Backlog |
   | Topic note | Program Clerk's `topics/<slug>.md` (new note, born-enriched, as `/ingest` step 6 writes one) |
   | Code fix in a real project | that project's `queue.md` Backlog |

4. **Archive resolved items** — one helper call per settled item:

   ```bash
   ~/.claude/skills/clarify/clarify-queue.mjs archive Q-YYYY-MM-DD-NNN \
     --resolution="Promoted to <path> — <one line>"        # add --rejected for false positives
   ```

   The helper moves the block from `## Pending` to the archive's
   `## Resolved` with a dated annotation, initializes
   `clarify-queue-archive.md` on first use, writes archive-first (a
   mid-move failure duplicates, never loses), rides `If-Match` on both
   files (412 → re-run), and leaves `(empty)` when the last item goes.

5. **Summarize at the end.** Single block:

   ```
   Clarify session — YYYY-MM-DD
   Walked: N items
   Promoted: P (→ destinations)
   Rejected: R
   Deferred: D
   Pending after: P_remaining
   ```

## When NOT to use

- Queue is empty (`## Pending` has `(empty)` or no `### Q-` blocks). Just say so and stop.
- Mid-flight on another task — clarify deserves focus. Hand it off as "let's clarify-queue once we're done with X." One item per turn means there is no minimum sitting; stopping after one is fine.

## Limitations

- **Free-form "Other" answers require follow-up.** The user might supply a phrase the skill can't auto-route. In that case, ask one follow-up: "should this become a global rule, a project rule, or a queue item?"
- **No batch-route — each item is one decision.** This is intentional; the point of clarify is that the rules can't be auto-applied. Volume should stay low if `/reflect` is conservative about what it files here.
