---
name: apodictum
description: >-
  Drive the apodictum deterministic reasoning oracle from any project on the
  fleet: abstract boolean-context code and statement structure into oracle
  queries (MCP tools where registered, the JSON CLI otherwise), interpret
  verdicts into advisory proposals, failing tests, or targeted questions.
  Use when checking a refactor of
  conditions or control flow, simplifying a gnarly condition, auditing guards
  and exits, proposing a loop invariant, or analyzing a codebase's conditions
  — and to file the corpus note every real-code run owes back to Program Clerk.
---

# apodictum — fleet front end

The oracle lives in the private checkout `~/Open/apodict` (repo
`apodictum/ctf`, `uhop/apodict` until 2026-11-24). If the checkout is missing
on this machine, report it and stop — Eugene distributes clones;
`gh repo clone apodictum/ctf ~/Open/apodict` is the fix he can run or approve.

Everything the oracle answers is advisory: the final gate for effectful code
is the target project's test suite plus human review. Never auto-apply a
proposal; never present an unchecked claim as checked.

## 1. Load the judgment layer first

Read `~/Open/apodict/skills/front-end/SKILL.md` **before the first query of a
session** — it is the normative discipline: establishing boolean context (the
§2 discriminator), carving atoms, occurrence-consistency, `depends`/`assume`/
`declare`, the query cookbook, the verdict-interpretation decision table,
witness re-concretization, presentation rules, and when to decline. This
skill adds only the fleet mechanics: how to reach the oracle on this machine,
and the corpus protocol. A wrong abstraction invalidates the conclusion, not
the oracle — the discipline is not optional, and no transport changes that.

For anything wider than a single fragment — a file cleanup, an audit of
someone else's code, a scheduled sweep — also read
`~/Open/apodict/skills/analysis/SKILL.md`: density triage, batched queries,
the five-kind output taxonomy (proposal / finding / question / certification
/ decline), the noise discipline, and the report format.

## 2. Query — MCP tools if present, the CLI otherwise

**Check your own tool list first.** If `apodictum_query` and `apodictum_ops` are
there, the MCP server is registered on this machine — prefer them: no shell,
no temp files, no permission prompt per call. If they are absent, shell out to
`bin/query.js`. Both are the same dispatcher over the same ops, so the request
shape below is identical either way; only the envelope around it differs.

**One exception, and it lands on exactly this project's normal workflow.** The
client launches `bin/mcp.js` at session start, so the process pins whatever
`~/Open/apodict/src/` looked like *then*: a session that edits the oracle keeps
querying the old engine — no error, no warning, a plausible answer of the right
shape. Measured 2026-08-04, minutes after a lower-bound fix landed, the same
`simplify` returned `bound: 6, stopped: 'budget'` over MCP and `bound: 7,
optimal: 'bound'` over the CLI. `/mcp` reconnect restarts a stdio server
(verified the same day), so the remedy is one slash command — but nothing
prompts you to reach for it. Treat MCP as stale after any `src/` change, and
re-probe a query whose answer you already know before trusting the next
verdict. Fixing the oracle and then analysing code with it is the ordinary
shape of an apodictum session, not an edge case. **Since 2026-09-16 the MCP
server may be answering through the apodictum service instead** (`APODICTUM_URL`
and `APODICTUM_API_KEY` in its registration): then the process pins nothing,
and what can be behind is the container. `apodictum_ops` says which mode is on
(`engine.mode`), and in service mode compares `engine.served` with
`engine.checkout`; a `SERVICE MISMATCH` block ahead of an answer means the
image serves another engine than the checkout. **The service is a snapshot of
apodict's last push** (apodict feedback, 2026-10-08), so outside apodict its
answer is the one to use, and inside it a checkout with work in progress
differs by design. Never rebuild it from a working tree: apodict's lease holder
runs `node ~/Open/apodict/service/snapshot.js` after a push, before the next
arc's first edit. To ask the checkout's own engine, use the CLI, which answers
in-process unless the same variables are set in your shell.

**An MCP server death is never cross-session interference.** `bin/mcp.js` is
a stdio server holding no port, no socket, no lockfile, and no filesystem
write — concurrent sessions each launch their own process and share nothing,
so "another session's apodictum killed mine" is structurally impossible. When
the server dies mid-call, check the query first — size (an over-bound
enumeration), a runaway `simplify` budget — not the neighbours. The
2026-08-08 run lost a round-trip to exactly that wrong hypothesis.

```bash
# MCP absent — the CLI path, from the pinned copy of the last push
node ~/.cache/apodict/pinned/current/bin/query.js --help          # ops + request shape
echo '{"op": "equivalent", "a": ["and", "p", "q"], "b": ["and", "q", "p"]}' |
  node ~/.cache/apodict/pinned/current/bin/query.js
```

Via MCP the same query is `apodictum_query` with
`{"request": {"op": "equivalent", "a": …, "b": …}}`, and `apodictum_ops` lists
every op with its parameters. Registering the server (once per machine, if it
is missing) is Eugene's call:
`claude mcp add --scope user apodictum -- node ~/Open/apodict/bin/mcp.js`.

- A request is `{"op": "<name>", ...parameters}`; op names mirror the library
  exports (`equivalent`, `implies`, `tautology`, `counterexample`,
  `obligations`, `guardStatus`, `exhaustive`, `simplify`, `simplifySkeleton`,
  `licenseDelta`, `skeletonEquivalent`, `suggestAliases`, `inductive`, …).
  Formulas are contract §3 trees; `parseFormula` / `parseStatements` convert
  the infix and statement notations.
- An **array** of requests returns an array of `{ok, result}` /
  `{ok, error}` envelopes — batch a whole analysis into one call. Over MCP
  pass the array as `request`; over the CLI it is one process, many queries
  (exit codes: 0 all answered, 1 some request errored, 2 input unreadable;
  with `--summary`, 3 a question left undecided or declined),
  and request files go under a `mktemp -d` dir, not a bare `/tmp` name.
- `simplify` resolves the `house-tactics` bank and `simplifySkeleton`
  `base-statements` by default; `"bank"` overrides, `null` runs bank-free.
  Per-query `options.fitness` (e.g. per-symbol `atoms` weights) merges over
  the bank's.
- Unknown ops and unknown/missing parameters are rejected with the accepted
  list — a well-formed empty-looking answer never masks a typo'd query.

## 3. File the corpus note — every real-code run

Runs on real code are the measurement apodictum cannot get any other way; the
observations feed the improvement queue. **File one note per analyzed
unit** (a file, or one coherent multi-file run) at
`projects/apodict/corpus/YYYY-MM-DD-<project>-<slug>.md` — internal use, no
privacy filter: include real code fragments verbatim. File on *every*
outcome: a shipped proposal, an already-minimal certification, a decline, a
wrong-feeling recommendation — negative and neutral results are corpus data
too.

Write via Program Clerk JSON path (`~/.claude/skills/pc-notes/pc-put.mjs`, see
the pc-notes skill), enriched at capture (`agent:` block,
`derived_from_hash: "auto"`). Frontmatter: `type: research`,
`tags: [apodict, corpus]`, `status: active`,
`related: ["[[projects/apodict/queue]]"]`. Body sections:

1. **Summary** — 1–2 sentences: what was analyzed, what came of it.
2. **Source** — repo, `file:line`, commit, language; the fragment(s)
   verbatim.
3. **Provenance** — `node ~/.cache/apodict/pinned/current/bin/query.js --version`
   plus `cat ~/.cache/apodict/pinned/current/.complete` (the pinned commit), and
   the bank(s) used;
   verdicts change only with code or oracle/bank versions, so this makes the
   note replayable.
4. **Queries** — the request JSON verbatim (it *is* the abstraction:
   formulas, atom table, `assume`/`depends`/`declare` in one artifact) and
   the verdict essentials per query (verdict, witness, `optimal`,
   `conditional_on`, `demands`, trail when the trail is the point).
5. **Outcome** — proposal / certification / finding / question / decline;
   whether it was applied; the user's reaction if any.
6. **Improvement signal** — the payload; be specific and blame the right
   layer: abstraction-vocabulary gaps (fragments the discipline can't map),
   front-end-skill gaps (rules that misled), bank gaps (missing or misfiring
   rules), engine gaps (unreachable forms, budget/valley stalls), fitness
   misranks (recommendations a human would reject), obligations noise or
   catches, CLI/MCP ergonomics friction. "Everything worked, nothing missing"
   is itself a signal — say it.
7. **Fixture candidates** — conditions worth harvesting into
   `tests/fixtures/real-conditions.json` (the conformance-suite seed), if
   any.

Cheap runs deserve short notes — three sections filled honestly beat seven
padded ones; only Source, Queries, Outcome, and Improvement signal are
mandatory.

For a gate run, draft the note and the run-check handoff's body with the
script, after recording the batch (apodict D602):
`node ~/.cache/apodict/pinned/current/bin/corpus-note.js "$WORK/batch.json" --store <the store you recorded into> --note "$WORK/corpus.md" --handoff "$WORK/handoff.md" --ring <your ListAgents name>`.
It writes the summary block, Summary, Source with the files the gate did not
read, Provenance, Queries as a row per question with its record's hash (the
record holds the request JSON verbatim), and Outcome. It reads the gate's
sites from `batch.sites.json`, which the gate writes beside its `--out`: keep
the two together, and never add a request to `batch.json`, since a batch
whose sites file is missing or labels another batch is refused (exit 2).
Requests you asked by hand go in a file of their own, recorded into the same
store, and in with `--hand "$WORK/hand.json"` (repeatable; apodict D761):
each gets a row marked "by hand" with its answer and record, and with
`--handoff` the script also writes `$WORK/handoff.batch.json`, the gate's
requests then the hand ones. A run that asked only by hand leaves out the
batch and passes `--repo <the checkout's folder>`. Write the Improvement
signal from what the findings and your own reading past the gate show: an
all-fine draft states only what the run saw ("None from the run: …"), so add
what your reading found, or that it found nothing, and file the note.

## Consumption modes

- **Constructive** — gate your own edit. **Run the gate from the pinned copy,
  never from `~/Open/apodict`** (2026-10-08): `~/.cache/apodict/pinned/current`
  is apodict's last push, the commit the service serves, while the checkout may
  carry an arc in progress. A host without it publishes it with
  `node ~/Open/apodict/service/snapshot.js --harvester` (after `git -C
  ~/Open/apodict pull --ff-only` if the clone has no `service/snapshot.js` yet).
  For a diff, start mechanically: from
  the repository root, `node ~/.cache/apodict/pinned/current/bin/gate.js --out "$WORK/batch.json"`
  writes every request the change owes — each condition of two or more atoms
  as `simplify` with `certify`, each guard of a ladder and branch of an
  if-chain as `guardStatus`, named files added and asked whole — and asks each value-position
  composite the §15 check its consumer owes, as `valueEquivalent` (a member
  read: can it be nullish?; `?.` or a JSX child: can it be falsy but not
  nullish?; a call, an iteration, a template hole: can it be falsy?). A
  refutation's witness and `results` name the world and the operand that
  reach the state; read it against what the operands can hold, since a
  producer the syntax cannot see (a `find`, a `split`) is your fact to pin. A
  value only handed on is counted in one line, not listed. A C repository
  passes `bin/harvest.js`'s declaring flags (`--headers c`, the
  assertion-macro flags), or keeps them in `apodictum.json` at its root
  (`{"headers": "c"}`). The gate reads that file as the base commits it, so an
  edit to it applies from the next change, and a flag on the command line wins.
  The listing's first line names the settings a run took, and from where.
  Answer through the service, with the host's
  `APODICTUM_API_URL` and `APODICTUM_API_TOKEN` from `~/.env`:
  `APODICTUM_API_KEY="$APODICTUM_API_TOKEN" node ~/.cache/apodict/pinned/current/bin/query.js
  --summary --url "$APODICTUM_API_URL" "$WORK/batch.json"`, and keep the records
  with `APODICTUM_API_KEY="$APODICTUM_API_TOKEN" node
  ~/.cache/apodict/pinned/current/bin/ledger.js record --url "$APODICTUM_API_URL" --store
  ~/Open/apodict/dev-docs/campaign/records/<repo>.json "$WORK/batch.json"`. The key
  rides in the environment, never on the command line; with no `APODICTUM_API_URL`
  the pinned copy answers in-process, the same commit.
  A finding of kind `if`, in JavaScript, TypeScript, Python, C, and C++, prints as code
  a simpler form of the `if`s the change touched, in Eugene's style, with its tactics
  and the post that teaches them. It is a `clarify (mechanical)`, never a bug: take
  it unless the code is clearer as it stands, then run the tests. `[assumed]` marks
  a premise the summary states once; for a reversed `>` written `<=` it is that
  neither side is `NaN`, missing (JavaScript), a set (Python), or of a class whose
  comparisons are no opposites (C++, `!=` for an `==` too), and where one can be, write
  `!(a > b)` or `not a > b`. Every `if` of a file named on the command line is asked,
  so name the files before an edit to see their simpler forms first (global § Code,
  refactor first).
  In JavaScript, TypeScript, Python, C, and C++ a form may be one `return` or one
  assignment of two values, `return c ? a : b;` or `return a if c else b`, and two
  `return`s of `true` and `false` become their test, with `!!` or `bool(…)` where the
  gate cannot show the test is a boolean: drop the coercion where its type says it is
  one. In C and C++ the two values are of one type, since `?:` converts them first.
  The gate's last line says how many of the files given it read, and each file
  it did not read is listed with why. Exit 3 from the gate (code went unread:
  a shell or other script it has no reader for, a file opening with `#!`, a
  parse failure, a named file not there) or from `--summary` (a question left
  undecided or declined) means the run is no pass: report what it left
  unchecked, never that the change is clean (apodict D598, D600). A hook edit
  in shell is such a run until the gate reads shell.
  **That store is inside apodict's working tree**, so the global
  § Cross-repo work rules apply to it. From a session that doesn't hold the
  apodict lease, record into a scratch store (`--store "$WORK/<repo>.json"`)
  so the corpus note can cite the hashes, then file a `run-check` handoff to
  `repo:github.com/apodictum/ctf` (project `apodict`) with `batch.json`
  attached, or `handoff.batch.json` when you passed `--hand` (the body's
  sha256 is that file's): the owner runs
  the same `ledger.js record` into the real store, and the records come out
  with the same hashes. The artifact route takes only `ext: patch` or
  `bundle`, so attach the batch as `handoff_put_artifact`'s default
  `patch` (a JSON batch goes through with its sha256 intact, 2026-11-05) and
  put its sha256 in the body. Never write into the checkout from outside.
  (2026-09-24: a nano-bench session wrote 29 records straight into apodict's
  tree while another session held it, and they were swept into an
  unrelated apodict commit.)
  For one restructuring, verify the hand pair (`equivalent` + `licenseDelta`
  — verdict first, then license) or let `simplify` propose with a trail.
- **Forensic** — invoked cleanup/audit of a gnarly file: conditions,
  guard liveness (`guardStatus`), cover exhaustiveness, exit
  distinguishability, loop invariants.
- **Analysis** — sweep another project's conditions for findings and
  certifications; this mode exists to grow the corpus as much as to serve
  the target repo. Procedure and report format:
  `~/Open/apodict/skills/analysis/SKILL.md`.
