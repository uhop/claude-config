# The `--apply` walk

What `/reflect` step 8 reads when the run has `--apply`. Step numbers are `SKILL.md`'s.

Walk the high-confidence proposals **one per turn, each with its context in front of it** — never a
run of bare "Apply P1?" questions, and any of them can be hung while the rest are answered. For each
proposal:

a. **Put the context in chat first**, in this order: the session named by its subject and day (from
`session_git[].first_turn`, never the id prefix), the exchange from
`~/.claude/skills/reflect/reflect-context.mjs --project=<dir> --session=<prefix> --at=<ts>` (his
words and the reply that followed, in human time), why it matters now, and one example of the rule
or change applied — a before/after, or the sentence the rule would have changed.

b. **A proposal that writes only to claude-config is applied and shown, with no question**, since he
reviews those files at commit. `Edit` the real file under `~/Open/claude-config/`, put
`git -C ~/Open/claude-config diff -- <file>` in chat under the context, and go on to the next
proposal without waiting. These files are live on this host through their symlinks, so the edit
takes effect before his review: when he objects, undo it, and when he wants to discuss it first,
undo it and park it as "Hang it" does. A proposal with a note write takes the question below, since
that part never reaches a diff he reads; a long form for a rules note goes through `propose_rule`
with no question, since he reads it on the proposals page. The question is also for a proposal that
widens what an agent may do (a host it may use, a permission, a gate loosened), even when it writes
only to claude-config: the edit is live before his review, as a handoff that loosens a gate waits
for his word.

c. **A rule for a rules note was filed with the report** (step 5): name it with its `url`, and go
on. **Every other proposal gets the question.** Put the proposed diff or body whole in chat,
directly above it. The dialog can cover the chat, so the question also stands alone: it names the
file and what changes in it, and the first option's description carries the proposed text itself
when it is a sentence or two, else what it says in one. An option takes a `label` and a
`description`, and the tool refuses a call with any other field:

```
AskUserQuestion({
  question: "P1: {one sentence — what changes, where}?",
  header: "Apply P{N}",
  options: [
    {label: "Apply as proposed", description: "{the proposed sentence, or what the text above says in one}"},
    {label: "Edit then apply", description: "Adjust the proposed text before writing."},
    {label: "Hang it", description: "Park it on the clarify queue with this context; pick it up with more discussion later."},
    {label: "Skip this one", description: "Move on without applying."},
  ],
  multiSelect: false,
})
```

d. **Route:** "Apply as proposed" → execute the write. For note paths prefer the narrow op: a queue
item through `queue-items.mjs file <project>`; a rule or lesson through `append` to its topic piece
when the note's folder is grouped (`list_pieces` lists them), else to the note's path; `replace` for
an edit; `write_file` only when authoring a whole new note (fallback: `pc-put --append/--replace`);
for claude-config paths use `Edit` against the real file under `~/Open/claude-config/`, never the
`~/.claude/` symlink. "Edit then apply" → present the proposed body, ask for tweaks, then write.
"Hang it" → `clarify-queue.mjs file` (step 7) with the rendered exchange as the `Context:`, the
proposal as candidate 1, and "no rule / one-off" as a candidate, so nothing is lost when he moves
on; `/clarify` picks it up as a conversation. "Skip" → no-op.

e. **Then offer the mediums.** After the last high-confidence proposal, ask once, multi-select,
which medium proposals to walk, each named with its one-line proposal and a medium carried from the
previous report listed first, plus your pick. Each chosen one is walked like a high one (a–d); an
unchosen one stays in the report as proposed.
