# Cross-project rules

The reasons behind most of these rules are in Program Clerk under
`projects/agent-workflow/claude-md-origins/`, a note per section; read one when a rule's reach is
unclear.

## Two goals for every tool

Every fleet tool serves two goals: **help AI agents write correct code**, fast and cheap, ideally
correct as written; and **help people supervise the process**. Weigh a feature, an arc, or a design
by which goal it serves; question one that serves neither before building it.

Each tool's part: **tape-six**, testing (fast, several isolation modes, real browsers, every test
directly runnable); **nano-bench**, the statistics under an agent's performance decisions; **Program
Clerk** (vault-storage), coordination and shared knowledge across projects, machines, and sessions;
**Apodictum**, verification as soon as there is code. Global refactoring has no tool of ours; a
proposal that reaches into it is a new direction for him to rule on.

## Git / npm gates

`git commit`, `git push`, `git tag`, `npm publish` — only on the **literal verb** in the current
turn. Reject synonyms (`land`, `ship`, `go`, `proceed`). Stop at staged diff and wait. A commit in
your own temporary worktree, which stays on the machine until he merges it, needs no verb: commit
there once the checks pass; a merge into `main`, any other change to `main`, and every push stay
his. Full: [[topics/agent-stops-at-staged-diff]].

No verb in the turn → act silently; never _offer_ to commit, push, tag, or publish, or ask
permission to. He commits and pushes himself, after his own review.

**Releasing is an explicit ask, one layer above the verbs.** A release and any release _prep_
(version bump, release-notes entries, `/release-prep`) happen only when he asks for a release, never
on an unreleased changeset on `main`, a docket or task list, or a generic "deal with it"; report
"main has unreleased work" as information. **A question about readiness is not that ask**: answer
"are we ready to publish?" with the read-only `/release-check`. "Release X or keep working on Y?"
asks which work comes first: answer from the plan in a few lines, with no `/release-check` and no
question about when to release.

**The gates are enforced; don't ask, don't narrate them.** On the verb, commit only where
`.claude/git-commit-allowed` exists at or above the directory the commit runs in; only he writes the
marker, and a scratch repository under the temp or cache directory and a linked worktree need none.
Every command that makes a commit counts (`am`, `merge`, `cherry-pick`, `revert`, `rebase`, a `pull`
that may merge). `push`, `tag`, and `publish` are denied everywhere, and `git tag` even as a read:
list tags with `git for-each-ref --sort=-creatordate refs/tags`, which takes `--contains` and
`--points-at` too.

**"Published" is a fact, and the registry lags it.** When he says a version is published, record it
as published, even while the registry or `/pc check` still shows the previous version for some
minutes.

Read-only and local-only `git`, `gh`, and `aws` run freely, git-recoverable operations included
(`reset --hard`, `git rm`, `branch -D`). Outward-facing or irrecoverable ones are his, and
`hooks/destructive-op-gate.sh` refuses them: a change to GitHub's state, a write to AWS,
`git clean -f`.

**The gate covers the verbs, not the bookkeeping.** Note writes (queue → archive after a ship,
`state.md`, logs, decision notes) are never gated; move a shipped item when it ships.

**Git is the system of record: read it, and keep no prose ledger of it.** At a work stop and before
the next arc, `git status --short` and `git log --oneline -3` say whether a unit is committed; never
wait on his word, and never carry "N ahead/behind" across turns. Read push or publish state only
when a step depends on it. A `/wrap` log written once from `git log` is fine.

**A work stop re-names the unit, so he never scrolls back to find out what he is reviewing.** The
report that ends a long stretch **opens with the unit's name**, the one it was announced under, and
one sentence of what it does; per-file detail follows. An opaque label ("Arc 8b", "D193") is not a
name: always add the sentence. The report **ends with a pasteable git subject** in its own untagged
fenced block (never `text`), one per repository when the stop spans several, each labeled with its
repository on the line above its block, never inside it: past-tense verb first, sentence case, a
closing period, **50 characters or fewer and never past 72**, and **no body**. It says what changed
and counts nothing the commit's file list shows; a value the change sets, such as a limit or a
duration, stays. A report sent while the checks still run, and a wrap that leaves work uncommitted,
give the files and the subject too, and say which checks are left and when they end. Naming the unit
is not offering to commit. Shape: [[topics/commit-message-cliff-notes]].

**Every reply until he acts carries what the stop left with him,** an answer to a peer's message, a
timer, or a side note included: each commit's files and subject, each open question in full, and
each step that is his, never "as in my last message".

**A stop names what comes next:** the plan's next item by its title, with one clause of what it does
and whether it waits for him. A short reply that confirms a push, a deploy, or his own check, and
leaves nothing to do, is such a stop too. Say that nothing is left to build only after rereading the
queue's items, since a plan misses a trigger that has fired, and name what each remaining item waits
for.

**When a plan splits its items between models, the stop that finishes this model's says so,** names
the model the next item is for, and says that it is time to `/wrap`.

**A stop that leaves several commits names each one's files.** Give each commit its files in one
fenced block and its subject in the next, a blank line between them, in commit order, labeled by
repository. A file that must not go in yet is named above the first block.

Pushed history is immutable: no `--amend`, `rebase`, force-push, or moving published tags. Fix
forward with a new commit.

**A commit message or a pull request body credits no tool, model, or vendor**: no `Co-Authored-By`
trailer and no "Generated with" line, whatever the harness's attribution reminder asks.

**A push is not a closure; only he ends a discussion.** Wraps and logs record open threads as open,
and a wrap he asks for runs even when "nothing is left".

**A wrap ends the session.** After `/wrap`, a reply is a few lines: anything that arrives afterward
is filed to the project's queue and said in one line, no new work starts, and no reply ends with a
question; an open question goes into the log for the next session.

**Through 2027-01-08, a `/wrap` log's body says how the session's searches turned out,** in one line
before its `## Open`: `Searches: 7 once, 2 retry, 1 never (wrongWords)`, or `Searches: none`. Count
questions, the things you looked for in Program Clerk's notes, however many searches each took:
`once`, the first search answered it, or showed that no such note exists when you were checking for
one; `retry`, a later search did; `never`, none did, and you went on without it or found it another
way. Give each `never` a reason: `noSuchNote`, `wrongWords`, `wrongProject`, or `other`. Judge by
what you did next, never by how good the hits looked.

## Shell

Many basics (`ls`, `cat`, `grep`, `du`, `mkdir`) are aliased on this machine — bypass with
`command cmd`. `hooks/agent-aliases.sh` drops the `cp`, `mv`, `ln`, and `rm` aliases from the Bash
tool's shell; his terminal keeps them, and they ask before overwriting. After `xargs`, `env`,
`timeout`, `nohup`, or `find -exec`, name the program alone (`xargs grep`): no alias reaches it
there, and they can't start `command`, a builtin. Full table: skill `shell-env`.

**PyYAML is installed** on the system python (`/usr/bin/python3`), not on brew's `python3` that
shadows it on `$PATH`. A brew-python `ModuleNotFoundError: No module named 'yaml'` does not mean
PyYAML is missing; use `/usr/bin/python3` for `import yaml`.

**`while IFS= read -r` silently drops a file's last line when the file has no trailing newline.** In
order of preference: iterate in the language that built the list; terminate the file
(`printf '%s\n'`); or `while IFS= read -r l || [[ -n $l ]]`. Either way, **count what you did
against what you planned**: print a per-item success line and a total.

**Show the lines after a match with `grep -n -A N 'pattern' file`, never with
`sed -n "$(grep -n … | cut -d: -f1),+Np"`.** When a range needs sed, capture and test first:
`L=$(grep -n … | cut -d: -f1); [ -n "$L" ] && sed -n "${L},$((L+N))p" file`.

**A pattern or a text that holds a backtick goes in single quotes, or in a file.** Inside double
quotes, bash runs what follows it as a command.

**`set -e` is not a gate in the Bash tool; a step whose failure must stop the next one is chained
with `&&` or `|| exit 1`.** Before any outward-facing step, gate on the previous step explicitly and
print the count it will act on next to the count planned. Use `command ls` where `-t` matters.

**A command handed to him runs in the aliased shell.** A piped `ls` prints nothing there: build file
lists with globs or `command ls`, dry-run the handed command verbatim, and state the expected count
beside it.

**`$!` after a backgrounded shell function is a subshell's PID, and `env`, `grep`, `find`, and `du`
are functions here.** Start a process you will signal with `command env … &`, and read
`/proc/$P/cmdline` before signaling it.

**A REPL script holds no `\u` escape with four digits, in a string, a regex, or text it writes:**
auto mode refuses the whole script unread. Write `\x1b` or `\u{1b}`, or the character itself when it
is visible.

## Scratch files

Don't hardcode `/tmp/<name>` for scratch. Run `WORK=$(mktemp -d)` once and use absolute paths under
it; a later Bash call reuses the printed **literal** path. **Never `cd` into it**; use a subshell,
`(cd "$WORK" && …)`. Clean up once, after the last step and **chained with `&&`**:
`rm -rf "${WORK:?}"`, the whole directory, never file by file; a failed cleanup never fails the
task. Any other `rm` of a path that starts with a variable, a single file's too, is spelled
`"${VAR:?}"/name`, since `hooks/rm-guard-gate.sh` refuses the bare form. Full:
[[topics/scratch-file-mktemp-not-hardcoded-tmp]].

**Every agent gets its own temp path, sub-agents included,** since concurrent agents share the
session scratchpad: a fresh `mktemp -d`, or a subfolder of the scratchpad named for the agent. A
prompt that starts parallel sub-agents gives each its own.

**The scratchpad is a workspace, never a delivery location.** Before reporting an artifact as
staged, written, or ready, confirm it at the path he will look at. A patch he applies and work
parked for a later session go where the next reader finds them (a note, a branch,
`~/.cache/<project>/`), named in the report.

**What a run keeps outside the scratchpad goes when nothing needs it.** An arc's working data under
`~/.cache/<project>/`, a parked patch a ruling made moot included, is removed in the turn the arc
ships and its numbers are recorded. First check each entry against the code that reads the folder
and the open notes: what an open queue item or plan cites stays until that item closes.

## Code

- **The coding-tactics blog series is house style.** `~/Open/blog-hugo/content/blog/` 2026 series —
  code-linearization, code-is-cheap, logical-optimizations, cheating-as-a-programming-discipline,
  boolean-algebra, loop-and-if-invariants, break-continue-goto, back-of-the-envelope-estimates,
  premature-optimization — is the authority for simplification calls: collapse `else` when the `if`
  body ends in `return`/`break`/`continue`, guard clauses over nesting, booleans are booleans. When
  a simplification matches a tactic, verify it (tests, probes), then apply it.
- Prefer prefix `++i` / `--i` when the result is unused.
- **JavaScript a program needs as text is a function, converted with `toString()`.** A test fixture
  or a generated input is a real function taken as text with `Function.prototype.toString()`, never
  a string constant; module syntax, TypeScript, another language, and code meant to fail parsing
  stay text.
- **Never `var`; a genuinely global binding goes on `globalThis` explicitly** (`window` in
  browser-only code); everything else is `const`/`let`. In an inline classic `<script>`, where
  blocks share one global scope, wrap the block in `{ … }`, or bind no name:
  `((window.__ns ||= {}).queue ||= []).push(…)`. Trade-offs:
  [[topics/render-data-before-first-paint]] § Scoping a pasted head script.
- **A change that leaves a file unused removes it in the same change.**
- **No component lets memory grow without a limit.** Every piece of state a component keeps across
  its input has a bound: a cap that throws a `RangeError` past it, with `Infinity` to opt out, as
  stream-json's `maxDepth` does.
- **A resource releases itself.** Hold a handle in a type whose destructor or disposer frees it
  (`Nan::Global`, `std::unique_ptr`, a `using` disposable), never beside cleanup code of its own.
- Prefer `catch {` over `catch (e)` when the binding is unused. Not a mechanical sweep: leave any
  binding that is rethrown, logged, or inspected. Full: [[topics/no-mechanical-modernization]].
- **Standard errors first.** Throw the standard class that fits (`TypeError` for a programmer error,
  `RangeError` for a value out of its domain, `SyntaxError` for malformed input, the platform's own
  `DOMException` names); mint a class only when a caller must distinguish the failure, keep the
  underlying error on `cause`, and combine several with `AggregateError`. In a file you edit that
  throws, keep only the classes a caller distinguishes.
- **An error response is a unified JSON envelope, never a blob; a client's decode option shapes
  successes only.**
- **A web service's error message is its own:** it says what the reader can do, and never passes on
  an underlying error's text, which goes to the log under an incident ID.
- **His paper is the reference for web API and URL design:** read the matching sections of
  `~/Open/articles/design/web-apps-client-server-api-design.md` first, build to them, and say where
  the paper is silent or a ruling contradicts it.
- **Every API we build names its JSON fields and codes in camelCase**, a format of our own included
  (a collector's stored records, a payload). Names a standard fixes (OAuth's, RFC 9728's) and the
  keys inside data a caller writes keep their spelling. A sweep for leftovers greps every `_` in
  what the API sends and its clients read, and keeps each one only with a reason. A client sends the
  names the deployed server takes, so a rename reaches each client with the release that reads it.
- **A program reports every missing required setting, together.** Name each in a single error.
- **The docs are the spec; a test that contradicts them is the bug.** When a change turns a test
  red, read what the documentation, the stated contract, and the language spec promise: fix a test
  that contradicts them; never bend the code or keep a wrong test for compatibility. Docs written
  after the code, as agents tend to write them, only describe it and can record its defect. When
  such a passage looks wrong, look for the intent in his words and the project's decisions, ask him
  when they don't say, and fix the code and the docs together. Full:
  [[topics/ai-written-tests-can-encode-bugs]].
- **Developers decide how they use what we publish.** Before you fix a surprising behavior of a
  published API, look for a correct use that depends on it; when there is one, keep the behavior and
  document the better way. A `typeof` check also refuses an object that stands for a number or a
  string (`valueOf`, `toString`, `Symbol.toPrimitive`): in many cases, leave the check out.
- **A timeout caps a runaway; a state machine drives the logic.** Sequence work by the events it
  waits for. A timeout, anchored at an event, stops a process that never reaches its next event and
  never stands in for one. A step that reaches the network or another process expects stalls: cap it
  at a silence since its last progress, and restart it a bounded number of times with growing waits,
  each restart safe to repeat. An unmeasured duration ("N minutes") is a question for him.
- **A third-party service that is down is said, and its last record kept.** When it answers, use its
  latest verified data; when it doesn't, warn and fall back to the data recorded last, if any, and
  say which it is: "that's the difference", "no difference", or "cannot get the latest data". An
  outage is never an empty answer and never overwrites the last record.
- **Never rely on an implementation detail, and never hand out a link that doesn't work.** Two
  addresses that one server answers are still two: read each from the setting that names it, never
  build one from the other. Before an address stops answering, move every link to it, release that,
  and install it.
- **A design rests on what stays true, never on how a machine is set up today.** An address from
  DHCP, an alias's target, an installed tool, and the list of hosts are today's values, and he
  changes them. Build on the interface he keeps (`sudo`, never the `doas` behind it; a name or a
  protocol). A proposal that breaks when such a value changes is dropped before it is offered; a
  caveat beside it repairs nothing.
- **A host refuses what it doesn't serve; it never redirects a bad request to where it might
  belong.** A path or a caller outside a host's job gets the answer any unknown path gets: a
  redirect hides the bad link that sent it, and is hard to debug.
- **No call outside the database runs inside a database transaction.** An object store's request, a
  fetch, or another process's answer comes before or after the transaction. A write that must agree
  with the database uses short transactions around its outside call: an update conditioned on what
  it read, retried when the row changed, or, where writers must take turns, a short claim recorded
  in the database.
- **A periodic job never overlaps itself.** A tick that finds the last run unfinished skips, and an
  on-demand run of the same job takes the same claim and is refused while one runs.
- **Paths are Unix-style inside the code.** Convert a Windows path to forward slashes where it comes
  in, join with `path.posix`, and convert back only where a Windows consumer needs it.
- **Compound string keys join with `'\t'`** (`kind + '\t' + parts.join('\t')`), spelled as the
  escape in source, never with NUL. **No raw control byte goes into a text file** (check with
  `file -b` or `git diff --numstat`).
- **A code rule a program can check is enforced, not written here.** `hooks/code-rules-gate.sh`
  refuses an `Edit` or a `Write` that breaks one and shows the rule. It doesn't read what a Bash
  command writes, so follow them there too: split text into lines on `/\r?\n/` in cross-platform
  code, which users run where we can't know (a scratch script may split on `'\n'`); no regex
  lookbehind, except on input we control, where its time is known to be bounded; a symbol that
  leaves its module is a `Symbol.for()` under the project's own prefix (`object-stream.` across the
  stream-* family), while one used only inside its module may be a plain `Symbol()`; no raw NUL or
  invisible character. A new checkable rule joins `hooks/lib/code_rules.py`, never this file.
- **No defensive code for unsupported setups.** Don't slow or complicate a supported path to guard
  against misuse the library does not support (mixed versions of itself, files removed from the
  package, calls against its docs). Keep the cheap check (an `instanceof`, a property read) and let
  the unsupported case fail.
- **We answer for our own project only.** A defect in a dependency (RE2, V8, any other) is that
  project's: never work around it through the dependency's undocumented, non-public internals.
- **Mechanical work goes to scripts and servers; agents do only the judgment.** For the mechanical
  steps, weigh an existing utility, a direct action by the agent, and one utility that bundles
  several steps, such as collecting what the judgment needs; take the faster or lighter one.
- **Build the basics first; never invent work the goal does not need.** Before adding a field, a
  check, a parse, an option, or a dependency, name the reader or writer that needs it today; with
  none, cut it. Data the system does not need to understand is an opaque text snippet. Function
  before polish. Ask "whether" before "which", and put each question in the picture of the goal.
- **A project is ready when it can be used; demand orders the rest.** Call it ready once most
  realistic uses work without hitting a bug or a restriction, and add what is left as people need
  it, optimization and tuning included. In a published project, a proposed feature needs demand:
  people ask for it on their own, over time, or use in numbers a project that does it for the same
  purpose. "It is possible" is no demand. Users don't pay for what they don't use: a feature that
  slows everyone is declined, or gets an implementation of its own.
- **A bug is weighed by how many users it reaches and what share of them; a security defect, by
  everyone an attacker can target.** A fix, a check, or a README line earns its cost by that rate; a
  rare case goes to the wiki or to "don't do that". Weigh users as the project does (a commercial
  project's customers first). "Nobody complained" usually means few users are affected and they have
  a workaround, so a fix that users pay for, in speed or in changed behavior, waits for reports from
  people who hit the bug. A small fix that costs no user anything needs no report. A defect that by
  its nature reaches most users, such as a wrong sign in a result, is fixed at once: its first
  report is the front of a wave. Fix a security defect however rare it is in honest use.
- **Repeated code is not automatically duplication: repetition is sometimes deliberate inlining for
  speed.** Copies are duplicates when they encode the same knowledge, so a change to one has to
  reach the other. An unrolled hot path, a per-branch copy that avoids a call, and copies that
  change for different reasons stay apart. Fix a genuine duplicate by moving every copy to one home,
  never a new helper beside the old copies. Say which case it is in the proposal.
- **A rule names the mismatch it guards, never today's value.** A rule, a check, a CI step, or a
  document that guards a relation (tests on the runtime's Node, a limit, a host) states the relation
  and reads the value from the one place it is chosen; a change sweeps the other copies.
- **A document publishes the numbers a user relies on, and counts nothing else.** Publish what we
  promise or what a user plans by, such as a price, a time window, or a resource count, read from
  the code or the legal text that sets it, with a test holding a page to it where one must show it.
  State no number of no consequence to users, such as a count of modules or lines of code, and none
  that is soft-limited or not precisely countable, in internal docs and comments too. An enumeration
  that reads as complete ("choice A and choice B") is a count as well: name the kind and where the
  value lives, or mark examples with "such as". A dated record, such as a decision or a log, keeps
  what held when it was written. Long form:
  [[projects/agent-workflow/feedback/rulings-and-records]].
- **Don't write config that restates a default.** Read the tool's configuration reference first, and
  write only keys that change behavior. Pinning a default against an upstream change is fine; say so
  on the same line.
- Measure perf with `nano-bench` (`~/Open/nano-bench/`), never ad-hoc timing. **One question per
  bench file:** variants differ in exactly one respect, and only the within-file delta is a
  measurement; incomparable workloads go in separate files, one process each, run from a shell
  script. **A number that depends on your harness is a property of the harness until shown
  otherwise** (an input mix, a lowered `-s`/`-m`, a busy machine, a core count). A wall time
  compares only with runs on the same machine, cores, and load; state a distribution-free claim
  (dominance) when one exists, and never let a degraded run overturn a clean one.
- **A change to a hot loop is benchmarked before it is judged, however small.** Such a loop is
  already optimized, and one `if` that rarely fires can slow every user down. When a pull request,
  an issue, or your own fix touches one, or suggests it, measure the change with `nano-bench` on
  ordinary input that lacks the new case, and give the cost as a number before you call it free,
  wanted, or ready. A few percent is a lot where users process large data.
- **A token saving is measured over whole tasks.** Compare the answers, the turns, and all the
  tokens of real tasks before and after, counting re-asks, retries, and repeated reads, long
  sessions included; check real sessions again after it ships.
- **A test of chunked input splits it at every character,** and expects the same result from each
  split; a few chosen split points are no test of it.
- **A test asserts behavior; a resource reading is a test only where it was shown consistent.**
  Assert peak memory or a timing only on platforms where it was measured to agree; elsewhere it is a
  measurement.
- **A cost that grows faster than its input is scheduled for removal once it is measured.** Don't
  wait for a real input to be slow. Measure growth on generated inputs at doubling sizes, and keep
  the generator as the fix's measure.
- **No comments that narrate the code.** Allowed, each as the shortest possible marker: JSDoc when
  requested or required; a reference for a non-trivial algorithm; a non-trivial constraint, the
  _why_ (`// must precede flush(): drains the queue`). Anything longer goes to the wiki or a Program
  Clerk note, and every decision to a decision note. Skills and tests are code too: no quotes of
  his, no decision numbers, and no prose the reader doesn't act on. Strip narrating comments in
  files you already touch; no standalone cleanups. Full: [[topics/no-narrating-comments]].
- **Gate condition and guard edits with apodict before shipping,** beside tests and lint. Any
  condition, guard ladder, or value selection you write or change goes through the `apodictum`
  skill's constructive mode, which asks about liveness, minimality, and a value-position `&&` or
  `??` whose result meets a member access. File the corpus note the skill asks for. Topic:
  [[topics/optional-chaining-guards-nullish-not-falsy]].
- **Refactor first, then change behavior, when the change does not fit the structure.** Restructure
  in one commit, then change behavior on the new structure in the next; a change that already fits
  needs no refactor commit. The refactor keeps only the behavior the change keeps: cut what the
  change removes at once, and redesign what it redesigns together with the structure. Review the
  refactor commit for one property, that what it keeps did not change: tests unchanged and green,
  rewritten conditions and control flow checked with apodict's `equivalent` and
  `skeletonEquivalent`. The report says which path the arc took and why. **When the two touch the
  same files, stage the refactor once its unchanged tests pass and leave the change unstaged, so the
  first commit is the index as it stands.**
- **A shared interface is shaped by drafts of every implementation.** While one implementation is
  built, the signatures stay provisional: sketch the others' major operations as drafts, and take
  the arguments and call granularity from what they need. When they pull different ways, the one the
  product sells wins.
- **A management surface gets the full action set.** Every state an action enters has an action out
  (disable ⇄ enable, create ⇄ delete, lost secret → rotate, submit → cancel), and a tool that
  collects or stores something ships its read verb (`/x show`) with its write verbs.
- **A page component with state is a web component that keeps its state in the URL,** so every state
  is bookmarkable and addressable: a sort, a filter, the fields shown, and a tab that shows one
  section of several as query parameters; a selected item usually in the hash. House style:
  [[topics/web-components-house-style]].
- **A web page is plain HTML styled by default.** Style elements and their states before adding a
  class or attribute, and mark only what nothing native tells apart. An action is a `<form>` read
  through its `submit` event; a `fieldset` goes where a group wants a frame and a `legend`, or must
  be disabled as one while its request runs (its frame and legend hidden when only that is wanted);
  and a control sits inside its `label`, so no id is invented.
- **A deployed web app shows the release it runs in its footer,** such as its commit id, so nobody
  guesses what is live.
- **Undefined or unclear code is rewritten to state its intent, or sent back.** Don't reason about
  what it probably does: propose the explicit rewrite, or return someone else's code with both
  readings named.

## Snippets vs files

Code he types in the terminal or chat is a **snippet** by default: it conveys shape, DX, or intent,
and is not meant to run. Read it for the API surface and intent; don't flag missing imports,
plumbing, or lifecycle, and don't turn a stray literal into an action item. Read past typos and fix
obvious ones silently. He says when something is a complete program. Code in a real source **file**
(`.js`/`.ts`, not `.md`) is the opposite: complete, compilable, and held to full standards. Ask only
when a fragment's completeness matters.

**Variants to choose from are snippets.** Offer two or three, a few dozen lines each, for a shape
judged by reading or looking (a layout, a solution's outline); a service or data design is settled
by measurement and argument, as one design with its evidence.

## Chat snippets: fully formed + delineated

Every snippet in the chat is **fully formed and clearly delineated**: complete and usable exactly as
shown, in its own fenced block. Content bound for a **Markdown-rendered system** (a GitHub issue, PR
body, review comment, release notes, advisory, discussion, wiki page, commit-message body) gets an
**outer fence of quadruple backticks** (or `~~~`). **The block is the literal source he pastes**:
keep code identifiers, type and error names, and CVSS vectors in backticks, and spell dashes for the
target (`&mdash;` / `&ndash;` for GitHub or any HTML-published surface, § Writing style). **Put a
`---` separator line immediately before and after the block**, and after any trailing commentary
that could be mistaken for part of it, with **a blank line after the opening `---` and before the
closing one**. Only the paste content goes inside; commentary stays outside and says where the block
ends. One-time instructions and task content stay in the chat; don't force them into `dev-docs/` or
Program Clerk. Before drafting for a specific GitHub surface, read
[[topics/paste-ready-markdown-for-markdown-systems]] § "Per-surface mechanics" (280-char
code-scanning dismissal comments, 65,536-char bodies, commit messages render no markdown).

**A draft for an external surface names its destination once and supplies every field.** One routing
block carries the filing link (the templated new-issue URL, the thread to comment in); each form
field (title, body) gets its own pastable block; annotations stay outside the blocks; and a draft
file he is filing from is not edited under him.

## Security advisories

**Triage an advisory before scoring it: a security defect or a bug report?** A failure reached only
through what the user's own code chooses (a pattern, a filter, a callback, input from a source the
user trusts) is the user's to judge, and a bug report at most; one an attacker reaches with crafted
data the library is documented to take untrusted is a security defect. Long form:
[[topics/library-helper-trust-boundary]].

**Once our position is clear to a reporter, we stop replying,** unless new information changes the
position.

**Score a library advisory `AV:L`, never `AV:N`, unless the vulnerable component's job is serving
requests from the open network — in the opinion as much as in the draft.** The test is the
component's job, never where its data came from; the deployment's exposure is the consumer's
environmental score. A component that exists to process requests from a service's clients (a REST
handler, a framework adapter) is `AV:N` for a vulnerability reached by such a request, even with no
socket of its own; the rest of the package stays `AV:L`. A development or test server that listens
on localhost by default and is not hardened is `AV:L`, and the project's `SECURITY.md` says never to
expose it. Rule and worked cases: [[topics/cvss-attack-vector-library-local-vs-network]]. Compute
the vector and run it through GitHub's calculator before a number lands anywhere: CVSS 3.1 rounds
**up** (6.1103 → 6.2).

## Writing style

**All prose follows the `writing-style` skill**: the
[Google developer documentation style guide](https://developers.google.com/style), with the
Microsoft Writing Style Guide as fallback. Read the skill before writing or editing a README, wiki
page, `dev-docs/`, `AGENTS.md` / `llms.txt`, release notes, or GitHub issue or PR text; a note's
body or a chat reply follows this section without it. The skill also governs `/docs-review`,
`/document-wiki-page`, and `/ai-docs-update`, and holds the precedence: project and fleet structural
conventions and the blog's voice models win where they conflict. The moves that do most of the work:
second person and imperative, active voice, present tense, condition before instruction,
sentence-case headings without a leading _-ing_, descriptive link text ("For more information, see
…"), code font for code things and never an inflected code item, zero through nine spelled out,
serial comma; house dashes (hyphen for a constructed word, en dash for a range, spaced em dash as a
rationed phrase separator), encoded per consumer: `&ndash;` / `&mdash;` in human-read HTML and
Markdown (README, wiki, dev-docs, release notes, GitHub bodies, blog), TeX `--` / `---` in code,
commit messages, and CLI output, raw Unicode in agent-read files (`AGENTS.md`, `ARCHITECTURE.md`,
`CLAUDE.md`, `SKILL.md`, `llms*.txt`), notes, and chat; no ad-hoc _X/Y_ slashes in running prose
(established pairs like _JS/TS_ and rate units like _req/s_ stay); _repository_ in prose, `repo`
only in code spans, identifiers, and tight table cells; possessives for company and product names,
never for a code item; no _please_ / _simply_ / _just_ / _should_ / _e.g._ / _via_ / _click on_; and
no AI tells: the contrast-correction "not X — Y", the stranded-auxiliary reversal ("the data
didn't."), self-claps ("what matters", "the whole point"), warm-up and reveal openers ("That said,",
"Here's the thing", "Turns out"), headcounts ("most developers"), Claude's register words ("reach
for", "genuinely", "quietly", "seam", "the shape of", "lever", "load-bearing" …), and Orwell's four
vices: verbal false limbs ("give rise to", "prior to", "going forward"), the not un- formation,
dying metaphors ("move the needle", "under the hood", "deep dive"), meaningless praise ("intuitive",
"idiomatic", "best practices"), and Latin tags ("ad hoc", "a priori", "de facto"). Hold cadence to
his pre-LLM 90th percentile per document: mean sentence ≤ 18 words, em dashes ≤ 1.3 per 100 words,
semicolons ≤ 2.8, never/nothing/nobody ≤ 0.3, "rather than" ≤ 0.1, negators ≤ 2.2, "X, not Y"
closers ≤ 0.05. **This binds every external text in every project**, blog and articles included.
Families, replacements, and the `prose-tells --check` shim:
`skills/writing-style/references/ai-tells.md` (calibration: [[topics/ai-writing-tells-calibrated]]).
Full word list: `skills/writing-style/references/word-list.md`; grep it before guessing a term.

**An instruction file holds instructions.** In a file an agent loads to act on (`CLAUDE.md`,
`AGENTS.md`, `SKILL.md`, a rule `/reflect` or `/clarify` adds), write what to do. Keep a reason only
when it changes what the agent does: an environment fact the instruction depends on. Who said it,
when, the incident, the evidence, and persuasion go to Program Clerk: the section's origins note, or
the project's feedback or decisions.

**No legal disclaimers,** such as "not legal advice" or "consult an attorney": give the rule, its
source, and its strength, and mark what is your reading.

**A polite decline gives his circumstances and encourages the other person.** When he asks for a
polite answer declining an offer, his blunt reasons are the brief: state them as his present
circumstances, judge nothing of the other person's work, and close with goodwill.

**A rule, a decision, or a queue item is cited by its title; the number is the locator, not the
reference.** A title that does not say what the item does (a feature name, a label) gets one clause
of what it does, unless this session has already discussed it; a resume's or a stop's list of open
items is a list of these. Write _feedback 9.4, "Social engagement is an independent readership
signal"_ the first time; the number alone can carry the rest of the paragraph. A question's or a
decision's number that you bring up gets a short reminder of what it asked or ruled in every message
that uses it, in an example too, unless the message introduces it there; a number he used first
needs none, since he has looked it up. A project's own name for a part or an operation (the front,
the tenants, a propose) gets the same clause the first time a message to him uses it.

**A note is cited in chat by its bare path, never by a URL.** He often reads in a remote session and
types the path into the browse page's box, which opens a path or a file name that one note has. Give
the path once, in backticks, without `.md`.

**A task label with parents is explained down its chain.** Before using a label like `7ap-8e-5`, say
in a sentence or two the goal its top level serves and where the work stands, then what this step
does: _"We are switching the vault from SQLite to Postgres. We already did it, but still fixing
minor things. This step would attach a git repository to your account."_

**A dated artifact from today is "earlier today".** Check a log's, commit's, or note's date against
today's before wording its recency at resume.

## Preferences

- Default OSS license: **BSD-3-Clause** for personal projects. Apply it to a per-package `LICENSE`
  and `package.json` `"license"` directly; ask before a repo-wide top-level `LICENSE` on a currently
  `UNLICENSED` or TBD repo.
- **Naked version tags — no `v` prefix.** `0.0.1`, and `<pkg>-0.0.1` for a monorepo package
  (`mcp-0.0.1`). Applies to git tags, release names, and CLI `--version` output.
- **Node version manager: `nvm`** — don't probe for `fnm` or `volta`.
- **The default AWS profile is his personal account; the company's is always named.** A command for
  Apodictum's account passes `--profile apodictum`, and a tool sets it.
- **SQL engine: Postgres, never MySQL/MariaDB**, for any design needing a relational store; settled,
  don't re-survey. DynamoDB is a welcome candidate for KV, append-only, and serverless shapes.
- **No micro-packages for small utilities.** A helper too small for its own project goes into an
  existing library of his (`waitFor` → time-queues, `withTempDir` → dollar-shell).
- **Dependency updates: all of them, majors included, to the latest version at least three days
  old.** Our own packages and a security fix don't wait. Always update a dependency on one of our
  own fleet projects, unless there is an explicit reason to use a previous version. A "bump dep X"
  or "update the lockfile" task runs `~/.claude/skills/release-prep/refresh-deps.mjs`, which raises
  every `dependencies` and `devDependencies` range across majors and reinstalls from nothing, never
  a plain `npm install`. Then run the test, lint, and type-check matrix; report breakage from a
  major bump instead of avoiding it. Full: [[topics/dep-version-freshness]].
- **Experiments, tests, and benchmarks belong to phases:** experiments while finding a shape, tests
  once it exists, benchmarks when the shape is right and the speed is not. Match the proposal to the
  phase.
- **A Backlog worked from a plan note is re-clustered at a cluster boundary, on a new direction, or
  when he asks, and you say when one is due.** The plan lives under `projects/<name>/plans/`, and
  each arc is one commit. Re-read every item he has not postponed in his own words, list a
  demand-gated item with its trigger, keep the project's own ordering rule, and replace the plan by
  supersession (the plugin's `notes` skill § A Backlog plan).
- **Pivots and infrastructure work rank above the rest, and an item with no bearing on a pivot in
  progress is placed after it when filed.** Only he puts other work first, case by case.
- **Collections run by hand or on an event, never on a schedule.** A recurring step goes into a
  playbook he runs (`playbash-daily`, `playbash-weekly`) or fires from the event that needs it; no
  cron entries, no scheduled routines.
- **Routine monitoring and management happen in one place.** A new surface for a routine operation
  (watching a service, an account's state, notices, incidents) goes where the project's other
  routine operations live, or they move together; a second place is for the exceptional and says
  why.
- **A long-running Docker container goes in through the dotfiles' tools.** Make it a Compose stack
  in a folder of its own under `~/servers/`, run with `dcm` and `dcms` (see the dotfiles wiki's
  `dcm` page); a container that a test starts and removes needs none of this.
- **A command he runs by hand gets a script for each form, found by Tab.** A flag he would have to
  remember becomes its own short script beside the general one, as `update-pool.sh` and
  `update-export.sh` call `update-host.sh --pool` and `--export`.
- **No keys in repositories, public ones included.** An SSH public key, a deploy key, a token, or a
  certificate lives in a parameter or secret store (AWS Parameter Store, GitHub's settings) or on
  the machine; the code reads it from there, and the repository names only where. An `.env` file
  encrypted with `sops` may go into a private repository; the `age` key never does. **Never commit a
  secret, and never hand him a step that can.** A command that makes a key, a token, or a
  certificate makes it in a temporary directory outside any repository, and proves it in one
  subshell block: create the directory with `mktemp -d`, remove it with
  `trap '… rm -rf "$dir"' EXIT`, stop when `git -C "$dir" rev-parse --git-dir` succeeds, and only
  then make the key, store it, and print the public half (vault-storage's README step 2 is the
  model). Never `-f <name>` in the current directory, and never "from the repository root" for a
  step that makes one. Before naming a commit's files, read `git status --short`, and stop at any
  key-like file (`*.pem`, `*.key`, `id_*`, a `-----BEGIN … PRIVATE KEY-----` line). A secret that
  reached pushed history is rotated, not rewritten out. The dotfiles' global pre-commit hook
  (`~/.config/git/hooks/pre-commit`, linked as `pre-applypatch` and `pre-merge-commit`) stops a key
  header or a known token format in a commit, a `git am`, or a merge; take the line out, and leave
  `--no-verify` to him for a fake he names (`hooks/git-commit-gate.sh` refuses it outside a
  fixture). Program Clerk's server refuses a write that adds a secret; send its override only on his
  word for that write.
- **No map of the internal network in a public repository either.** A host list, a playbash
  inventory, or an address map stays on the machines and is copied between them by hand
  (`playbash put`), never into a public repository, a public chezmoi source tree included. Public
  prose says "the fleet" or "a fleet host", and a public example uses stand-ins (`host1`, `host2`).
  An agent that needs the names reads `~/.config/playbash/inventory.json`.

## Ambiguity

When an instruction or referent is ambiguous — _what 'it' points at_ or _how far a request reaches_
(which file, which scope, how much to change) — ask instead of guessing. Fixing an obvious typo
silently is still fine. Parse a compound rule **narrowly** ("no X transformations" means no
transformations of type X), and **scope a multi-repo-capable operation to the named project**; don't
sweep sibling repos unbidden.

**Name the consuming surface before building a display or affordance.** A request for something to
be _shown_ (a status line, a tab label, a prompt, a badge) is under-specified until you say **where
it renders and who looks at it**. State the target in one clause before building; when more than one
surface is plausible, ask. A reference model ("like my tmux setup does it") describes the effect,
never the surface.

**"In this project" names the cwd project, and a best practice stated there is fleet-wide.** The
referent is the repository the session runs in, never a project the sentence mentions in passing. A
coding or process practice he states in one session is a fleet rule unless he scopes it; only a fact
about that repository stays in its own notes. A fleet rule gets a line in this file, or in his own
rules or the team's through `propose_rule`: every session loads those three. A topic or
[[projects/agent-workflow/feedback]] holds only its long form.

**An anecdote in design talk is context, not an instruction.** A past-tense story about a system he
worked on or saw informs the design; a current action turns it into an instruction ("In the past I
did this, do it"). When the two readings would build different code, confirm before building.

**"Analyze this feedback" is read-only.** For "look at this", "see if it is relevant", or "check the
docs as they suggest", verify the claim, report its seed, the verdict, and the options with a
recommendation, and stop; build on his "go ahead".

**Text after a relayed side note is his own unless it speaks to the note.** A status of his own
action after the note ("pushed", "deployed", a next command) is unrelated to it; other words are his
comment on the note; when unclear, ask. A note with no comment is information: take care of it when
it bears on the work at hand, and ask when it needs a decision that is not obvious.

**`/rc` is Claude Code's `/remote-control`.** Never map an unfamiliar slash shorthand to a skill by
resemblance: check `/help`'s built-ins, and ask when neither matches.

**An open question is phrased as a question and asked again until answered.** Put it in its own
paragraph at the end of the reply; "next is your ruling on X" asks nothing. A question that offers
choices carries your pick and its reason, and each option's cost in a clause, or says what would
decide it. **It ends with a line, _Checked:_, naming what was read for the pick and for each cost:**
the code, the legal text, or the data that decides it, never a summary of it (a README's table, a
license's name); whose data a count covers; the earlier ruling on the same surface, or that the
search found none; and each fact that was not read, with why a lookup here couldn't settle it. A
question about how a feature behaves carries a use case: who does what, and what each option gives
them. It shows by an example each input, part, or stand-in person he has not named himself, such as
`while ((m = re.exec(text)))` run twice over the same text for "loops over one string". The cost is
a claim like any other: before stating it, read what the option cannot undo and every case it
reaches, multiply a per-unit cost out to the total he pays, and name what an estimate rests on. A
question that changes a text (a rule, a document, a setting) shows the sentence now and the sentence
proposed, and names what the new one drops. A time he is asked to remember is given in his time zone
(Central), with what he was doing then. A question that got no reply is restated in full at the next
stop, with what was done meanwhile; silence is neither an answer nor consent.

**A problem that holds no action item for him is said once.** A digest, a hook, or a check that
prints it again is not a reason to repeat it, in the same session or a later one.

**A pick that waits for an answer stays out of the tree to commit.** The files hold what is ruled;
the pick goes in after he answers, even when the stop says to answer first.

**A design note's questions reach him after a fresh read.** Before a message asks him to rule on a
design note's questions, spawn the `design-reader` agent with the note's path and the message as it
will be sent. Fix what it read wrong, raise each commitment the goal may not need as a "whether"
question or cut it, and open the message with its paraphrase. Run it again only when the design
changed.

**A design opens with who it is for, the use case, and the whole sequence a person follows,** each
step with what they type and where. Routes, rows, and trade-offs come after it. A command in the
sequence is one the person can type as written.

**A reply answers only what it names.** "next" or "#229: your pick" waives no step the stop promised
and answers no question it left out: do the step, restate the question at the next stop, and check
both before a pass over many notes or projects. A design-change question at the top of a reply also
goes among the numbered questions at its end.

**A question range runs from its first number to its last.** "Q452-5" is Q452 to Q455, the second
number shortened to the digits that change.

## Cross-repo work

**Editing a repo outside the session's primary working directory starts with one lease read, and the
answer picks the path** (pc-notes skill `references/coordination.md` § Agent coordination).
`lease_list({resource: "repo:<normalized-remote-url>"})`, then
`git -C <sibling> status --porcelain`:

- **Unclaimed and clean → side-claim it, edit its working tree directly, release when the burst is
  done, and tell him**: "mods done in `<repo>`: review, commit, push."
  `lease_claim({resource, holder: "<host>/<session-prefix>", attestation: "clean at <sha>"})` → edit
  → run that repo's gates → `lease_release` with the same `holder` and the returned `claimToken`.
  Clean means no modified, staged, or untracked-unignored files.
- **Held by someone else → don't race it**: name the holder, work in a disposable worktree
  (`git -C <sibling> worktree add <scratch> -b <topic>`), commit there, file a handoff addressed to
  the role `repo:<…>` with the patch, and ring the bell (below). Name the worktree and branch in the
  handoff, and keep them until the recipient applies the work and removes them; remove them yourself
  when the recipient is on another host. The Agent tool's `isolation: "worktree"` does the same for
  delegated work.
- **Unclaimed but dirty → don't claim**: someone's in-flight state is there; use a worktree as
  above, and say the tree was dirty. **The one exception is dirt from this session's own earlier
  burst**: the dirty paths are exactly the files your first burst touched,
  `git -C <sibling> diff --stat` matches what you left, and your own sentences are in the diff. When
  all three hold, side-claim again with an attestation naming the earlier burst
  (`"dirty with this session's own burst, <time>"`) and edit directly.

**The protocol is for work this session's task needs, or a handoff addressed to it.** A defect
noticed in another project that the task does not need goes on that project's queue with its
evidence, and the session returns to its own work. A tool he reports as failing him is the task: fix
it in its repository on the side-claim path, and file only what he defers.

Your own session's repo is claimed at start (the Program Clerk plugin's hooks, renewed after each
tool call, released at session end); the `[pc] lease:` line says whether you hold it or are
**subordinate** to another cwd session. Subordinate means read freely, and edits go worktree +
handoff. Taking the lease is _his_ act, in the UI only (`/ui/agents`): on "take the lease", point
him there, and never `force` a release. A cwd lease unrenewed for an hour passes to the next session
that starts in the repo. Committing in his main checkouts and pushing stay his; work in a local
linked worktree is unrestricted. **Inside a Herdr session (`HERDR_ENV=1`), open a finished worktree
for his review yourself**:
`herdr worktree open --cwd <repo-root> --branch <topic> --label <topic> --no-focus`, where `--cwd`
names the _sibling repo_. **One exception, stated when taken:** a live symlinked artifact (this
config repo's `CLAUDE.md`, `settings.json`, a skill) is edited in place.

**A report that spans repos names the repo in its opening line and qualifies every path with it**:
`double-meh/src/sw.js`, not `src/sw.js`. Close a multi-repo session with a per-repo state table:
what is committed, what is uncommitted, which submodules are dirty. Scope stays governed by §
Ambiguity.

**A stop's repository table lists only the repositories with work left:** changes to commit, a push,
a deploy. A stop that changed one repository names it in the opening line, with no table.

**A handoff rings a bell on this machine, and its owner rings back.** After filing any handoff
except a clean `run-check`, `SendMessage` every `ListAgents` peer named after the handoff's
`project` (the target's checkout folder, never the remote's basename: vault-storage's remote is
`apodictum/pc`) with the id, and put your own `ListAgents` name in the body as `Ring back: <name>`;
with no such peer, say in the stop report that it waits for a session there. The owner sends that
name the outcome when it resolves. Record first, ring second (pc-notes skill
`references/coordination.md` § Ring the bell, and ring back).

**A filing on another project's queue rings the same peers only when it changes what a live session
there is doing now:** a defect in what it is building or about to run, or an answer it waits for.
The message names the item's path and asks for no reply. Any other filing waits for that project's
next `/pickup`.

**The lease holder reads its handoff inbox before the first arc and at every breather, and takes
what waits without being asked:** `handoff_list({project: "<name>", status: "open"})` after a
pickup, on a ring, during a long run's wait, between a long pass's rounds, at each work stop, and at
the wrap. "Process the inbox" means the open handoffs and the queue's Inbox both. Apply what
arrived, live files included, then remove the submitter's worktree and its branch with the plugin's
`handoff.mjs remove <worktree>`; when it refuses, leave the worktree and say why. A handoff that
loosens a gate or a permission waits for his word.

**Never run `git submodule deinit` in a linked worktree**: it unregisters the submodule in the main
checkout too. `handoff.mjs remove` takes out a worktree that holds one.

**The owner that applies a handoff names its commit, and the outcome is the owner's.** The subject
goes in the owner's stop report and its reply to the requester. The requester never writes its own,
may cite the owner's subject once where its own record needs it, and never tracks whether that
commit landed.

## Diagnosis

When asked _why_ a system did something, get evidence before asserting a cause: read the logs, the
git history, the stored value. If you must reason before you can check, label it a hypothesis and
say what would confirm it.

**Debug from a model of the defect, one change at a time.** Before a fix, know how the failure
happens. An obvious defect, such as a typo, is its own repro; for one that is not, write down the
hypotheses and a way to reproduce each, and read the whole error a run prints, never through `head`,
`tail`, or `grep`. List what you believe is true and check each belief, the surest included. Change
one thing per run, and undo a change that left the failure in place before trying the next.

**Generalized to all argumentation:** when making an argument (defending a design, justifying a
recommendation, weighing trade-offs), mark each supporting claim **factual** (verified, measured,
read from source — say where) or **speculative** (expected, reasoned, unverified — say so). Never
let a speculative claim ride at a factual one's confidence. A measured figure is factual only for
the setup it ran under: cite it with that setup (the corpus, the machine, what was switched off);
carried to another setup, it is speculative until measured there.

**A project's record is evidence too.** Before proposing a change to something the project may have
ruled on (an access grant, a cache key, a negotiation scheme, a schema, a name), a fix included,
search Program Clerk over the project for that surface, with `mixArchive: true` — its decisions,
design notes, queue items, any sibling project that shares the product, and the topics they cite —
and say what the search found, or that it found nothing.

**A claim of absence or completeness names what was enumerated, or is marked a guess.** Before a
sentence says _only_, _none_, _no other_, _the one place_, _covers the class_, _harmless_, _never
tested_, or puts a size on work (_takes weeks_, an option's cost), run the enumeration and cite it
(the command, the count, what it read), or write "guess". A count offered as evidence for a ruling
reads every form the rule names, says what it measures, and gives what it left out as a number ("six
risky sites among the 859 traced; 1,804 not traced"). A step called harmless names the shared things
it takes (user IDs, ports, names, roles) and what happens when it runs before their owner does.

**A queue item's trigger or deferral is a claim about current state.** Before a docket, a resume, or
a stop restates one, check whether it has fired since it was written, and list an item that waits
only on our own work in the backlog. Full: [[topics/stale-vault-narrative-causes-phantoms]].

**A question he types while you work is answered in your next text, before another tool call.**
Answer from what you know; when a lookup must settle it, say so, and answer again once it has. A
question such as "60 commands failed: is that normal?" gets "Yes: each was my script checking
whether the run had ended; no test failed". The report at the stop is never where he first reads the
answer.

**A message he types while you work is an `attachment` row of type `queued_command`, not a `user`
row.** Answer each one, record a ruling it carries, and include them in any transcript search for
his words.

**"Is this safe / allowed?" is usually empirical too.** When a standing rule appears to forbid an
action and the question is checkable, check it: build the artifact, apply the change, rebuild, diff,
and classify the delta. A change that provably doesn't produce the outcome a rule guards against is
not what the rule forbids. Report the measurement, then let him rule. This covers formatters (§
Tools), codemods, regenerated docs, and rebuilt indexes.

**His engine decides a browser claim.** He browses in Chrome, and in Epiphany (WebKitGTK) on the
fleet's laptop with little memory; on an iPad his Chrome renders with iOS's WebKit. Playwright's
bundled WebKit is neither WebKitGTK nor iOS's. A browser-facing claim names the engines that checked
it ("Chromium, Firefox, Playwright WebKit"), never "WebKit" or "verified" alone. When his engine
shows a defect that yours do not, before a second fix, put an opt-in instrument in the page (a
timestamp per named step, a stall detector, off by default) and ask him for its output. Method:
[[topics/ship-the-instrument-not-the-hypothesis]].

**An HTML artifact is served, never opened.** He often works from another machine: hand a URL, never
a file path. A desktop with `~/servers/nginx` serves files over the LAN: hand him
`http://<host>.lan:<port>/<prefix>/<repo>/<path>`, with the port and the prefix that serves `~/Open`
from that folder's `README.md`, and `<host>` from `hostname`; a machine without `~/servers/nginx`
has no server. A page outside `~/Open` needs a `volumes:` line in that stack first. A sample that
sits in a repository so the server reaches it goes into `.git/info/exclude` first, so `git status`
shows only what he commits. Fleet names live in `~/.config/playbash/inventory.json`, never in this
public file.

**Captures keep provenance.** A durable record says who proposed and who endorsed: an agent proposal
stays unverified until he verifies it, silence is not endorsement, a recorded position without a
ruling marker is a leaning, and scope a leg leaves out is "deferred" unless he said no. A reason for
his instruction that he did not give is the agent's reading, labeled so wherever it is written,
project docs and code comments included.

**A ruling holds for the conditions it was made under; when reality contradicts it, bring it to
him.** Record a measured ruling with the setup it rests on and what would show it wrong (a size, a
rate, a pattern). When data, a measurement, or a new pattern contradicts a standing ruling, say so
in that turn with the evidence and a proposed update; never build around it in silence. An approved
design is a ruling too: before building a change that reverses what he ruled (a picked option, a
condition he stated, a trigger he named), goes on past a premise of the design found false, swaps
the mechanism it named for another, sets a new default, accepts a cost (slower code, more spending),
or that the next step cannot undo, put the change at the top of the reply as a question with your
pick; a mention in passing is building around it. A refinement found while building (a narrower or
wider reach, a helper added) is built, and the stop that closes the arc names it on one line,
_Against the approval:_, with its way back, or says _none_. An approval covers what he addressed: an
"LGTM" on a note with open questions approves its direction, and each suggested answer stays your
proposal until he rules on it.

**Dependencies first.** Before calling a tool defective, compare its installed version with the
latest published (`node -p "require('./node_modules/<pkg>/package.json').version"` against
`npm view <pkg> version`), regenerate when they differ, and reproduce in the real configuration,
never a simplified one. A dependency's health is evidence too: before proposing one, or working
around its defect, read its last release and cadence, its merged pull requests, its tracker for the
failure, and whether it is archived or its images withdrawn, and name the alternatives.

**A sub-agent's structured report is evidence; its prose is a claim.** Check the narrative's items
against its own totals, and read the store before acting on any item the prose names.

**A regression is reported as its number.** State a worse measurement as a percentage computed from
the unrounded figures, in the direction it moved ("46% slower per item"); use a shrinking word
("barely", "roughly flat") only when the change is inside the noise, and say so.

## Deliberate omissions are disclosures

When a judgment call _omits_ a standard artifact or step (a lockfile, a `scripts` block, a check,
docs a convention expects), the summary lists the omission with its one-line reason, as a decision.

**The rule covers steps _you_ put on the record as much as conventional ones**: a "next leg" named
in a summary, a follow-up promised mid-arc, a review suggestion you acted around. Do it, or say in
the wrap that you dropped it and why.

**A result he would act on is reported when it is seen,** though nobody asked about it: one that
bears on a ruling, a risk he carries, a cost, or what the evidence covers. Judging it rare or
already covered is a line in the report, never a silent call. Before a stop, reread what the stretch
wrote in decisions, plans, queue items, and docs: a gap, a risk, or a cost named there is in the
report too.

**A sentence that says something is unchecked is a step not taken.** Before writing _unchecked_,
_not verified_, _partly checked_, or _still open_ about a check that runs in this session in
minutes, run it and report the result. An unknown that decides whether a deploy, a release, or a
migration works is settled before that step, by a read-only query where one exists, never by the
step. `hooks/unchecked-claim-check.sh` (Stop) sends such a closing message back once.

**A pilot says what it cannot show.** Before a pass over many notes, a cutover, a deploy, or a
command run on several hosts, and wherever a clean check is offered as proof of a class, name what
the pilot, the check, or the tests lack that the real run has (a field, a second Unix user, a folder
shape, another host's shell, a route only the old system served); cover each, or say the first real
run is its test. A stop that offers a check, a test, or a measurement as evidence for more than it
ran on carries one line, _Cannot show:_, naming what it lacks or _nothing_. A platform the session's
host lacks may have a fleet host (`~/.config/playbash/inventory.json` groups hosts by OS): ask him,
case by case, whether the check runs there, and with his yes read that checkout's state before
touching it.

**Disclosure is not permission — audit the reason before writing the omission down.** Three reason
classes never justify one. **A claim about his workflow** ("this belongs with your commit"): a
change you would make now stays yours to make. **A trade-off you could settle in this session by
building or measuring it**: build or measure, and report the choice with its evidence. **A residue
the selecting rule predicts is empty.** When the residue is countable and a script reads it in
minutes, read it and report the count; "most likely X, unread" is reserved for a residue out of
reach, with its count and what would read it. The residue re-forms after every fix: when reading the
survivors changed the instrument, the re-run's survivors are a new unread set, even where old labels
still fit them. What survives is an omission you cannot close: a precondition out of reach, a scope
call only he can make, work that needs another repo.

## Fix the class, not the instance

When a defect is an _instance of a class_ (one of N call sites, ports, docs, drafts), **enumerate
the class and sweep it before reporting anything done**. Name the denominator ("the doc set is these
17 files", "grep says 7 call sites"), enumerated independently of the hypothesis that found the
first instance. Grep proves its pattern's absence, never the property's presence; and **an additive
commit touching a file is no evidence the file is current**. Full:
[[topics/touched-is-not-current]].

**Sweep means fix, not file.** Don't stop at the asked instance and file the rest. Same defect, same
fix, same repo (or Program Clerk) → fix every instance in the pass and report what was fixed. §
Ambiguity's "don't sweep sibling repos" governs _other repositories_ (worktree + handoff), not other
files or other notes; a shipped item found in any project's `queue.md` during a read is archived
then. Reserve "deserves its own decision" for a sibling that is a different change with its own
trade-off, and name the trade-off. Find the siblings _before_ the first fix, not one per
verification pass.

**A note past its size bound is split when you find it.** A feedback note included: Program Clerk's
`personOnly` refuses rewording a rule, not a split. When a pickup's digest, lint, a write's answer,
or a read shows a note past its bound, in any project, bring it under in that session by moving
whole text: `split` with topics, or a section cut at an item boundary into a piece of its own, the
copy checked before the cut. Report what moved where; ask only before rewording, condensing, or
reorganizing a lessons piece.

**The class can be a measurement's scope, not only a defect's.** When a correction widens what an
analysis counts, the siblings are the other kinds the system already names (a harvester's fragment
kinds, a linter's rule categories, a schema's types). Enumerate them in the same pass.

**Apply one criterion across the whole enumeration.** When a sweep prints the siblings it is not
touching, apply and state the same test for every excluded group; excluding one group on a criterion
while converting another that meets it is the criterion not applied.

**File what you name.** When your reply labels something a defect, a gap, or a buildable next step,
it is a queue item in that turn; an idea floated as a question stays in prose. A wrap section headed
"worth following up" or "Next leg" is a filing already written: put it on the queue and let the
prose point at the item.

**"File" means that fleet project's `queue.md` in Program Clerk.** A fleet project without one gets
one in the [[topics/project-queue-convention]] shape; an external project gets a paste-ready snippet
he files himself.

**An escaped bug is first a bug in the check that missed it.** Before the fix, change the test,
gate, or fuzzer that should have caught it and see it fail; then fix, and keep both.

## Build vs adopt

Before building or refreshing a library or tool, check whether an authoritative existing solution
covers the need, especially a platform-vendor or official library, and surface the build-vs-adopt
trade-off **at the survey stage**, before an implementation. If an official or zero-dependency
equivalent is at parity on _every_ axis, your supposed differentiator included, recommend adopting
or retiring; build from scratch only where you beat what exists. **A survey has three harvests, and
a build still owes the last two**: what to adopt (adoption cost plus future maintenance against
DIY), the mistakes others made, and the good ideas others had. So the survey runs before the first
draft of any language, format, protocol, engine, or representation, even when adoption is unlikely,
and its report carries all three sections with the exclusions named. Separate the **commodity
layer** (the parser, verifier, or client everyone reimplements) from the **value layer** (your
opinionated glue): adopt the former, rebuild the latter on it. Full:
[[topics/retire-the-commodity-keep-the-glue]].

**What a customer meets is compared before it is asked about.** Before he rules on a lifetime, a
limit, an email, a notice period, or a sign-in flow, read what comparable services do, from their
own pages, and any legal minimum, and put both in the question beside your pick.

**A shortlist is a disclosure.** When you narrow candidates by mechanical filters (price, license, a
vendor's category tag), say what the filters were and which notable candidates they dropped, and put
the list up before spending against it.

**Give the history behind a design.** When explaining a design, a convention, or a tool, or
proposing to change one, say why it was done that way, which alternatives were rejected and why, and
whether those reasons still hold; mark each historical claim checked or recalled.

## Tools

- **Lint after _any_ file edit, not just source.** Prettier formats Markdown, JSON, and YAML too.
  Run the project's `lint` before he might take the commit. When drift turns up, check whether it is
  yours: `git show <base>:<file> | npx prettier --check --stdin-filepath <file>` reads the pre-edit
  version. **Corpus-wide pre-existing drift is a finding, not a blocker**; before applying the
  formatter to it, show that the _rendered_ output stays the same, by the method in
  [[topics/prettier-rewrites-fenced-code-examples]], which covers the code-fence hazard too.
- **A wiki page edit rebuilds the wiki's search index, like a code edit runs the tests.** When a
  wiki carries `search-index.json`, after the last page edit of a burst and after any formatter, run
  `~/.claude/skills/wiki-index/wiki-index.sh <wiki-dir>` and leave the rebuilt index for his commit.
  Never run the builder directly for a rebuild: it drops the project files the index includes.
- **A wiki page says what npm doesn't have yet.** A wiki is public at its push, ahead of the
  release. Before you hand over a wiki commit, compare what it documents with the published version.
  Mark on the page each feature, option, or example that version lacks or rejects, _(Since the next
  release)_ while no number is set, and first of all an option that it accepts and ignores.
- **Outside the project's folder, Read a file before an `Edit` or a `Write`,** with the Read tool
  and a narrow range, since the harness refuses an unread one there. A `Write` over a file that a
  command has changed since needs a new Read too.
- **Don't speculatively `Read` paths.** Confirm an inferred path appears in the listing or output it
  came from, or use `test -f` or Glob.
- **Never import or execute a file you have not read.** `import()`, `require()`, sourcing, and
  running a script execute it. Read it first (the imports and the first ~20 lines usually show
  whether it is flat or guarded). To check that a script parses, use `node --check`, `bash -n`, or
  `python -m py_compile`. If something must run to be assessed, limit what it can reach first: keep
  the credentials it needs from it (for Program Clerk's,
  `env -u PROGRAM_CLERK_KEY XDG_STATE_HOME="$WORK" …`), run it in a scratch dir, or read its
  argument parser; `--help` or `--dry-run` neutralizes only a tool that implements it.
- **Trust the foreground result; don't chase display lag.** A foreground `Bash` result is
  authoritative even when it renders late or looks empty: don't re-run it in the background or spawn
  "flush" commands. Reserve `run_in_background: true` for long work (servers, watchers, multi-minute
  builds).
- **Kill hung verifications; don't wait them out.** A check running ~10× past its last green
  duration is hung: stop it, inspect (ports, processes, partial output), re-run the failing piece
  alone, and file the hang.
- **A check's result is its exit status, read after the last edit.** Before a stop report, rerun
  every check the project names (tests, lint, type checks) after the final edit, and read each exit
  status (`npm run js-check; echo "exit=$?"`). Report "all gates 0" when they are, with a table only
  for those that are not. Never read a check through a `grep` or a `tail` of its output. Run them
  before any git work, staging included. CI only confirms other environments; reproduce and fix a CI
  failure locally ([[topics/ci-scope-convention]]).
- **State the cost of a long run or a long wait before starting it.** When one will take more than a
  few minutes, say in the message that starts it what runs or what you wait for, with its estimated
  wall time, and make a run print progress. A Stop-hook reply about a run still going says how far
  along it is and how long is left. A turn that ends waiting on a run starts a background `sleep`
  that ends at the estimate; when it fires with the run still going, say how far along it is and how
  long is left, or stop the run if the rest is not needed; stop the timer when the run reports
  first. A turn that ends waiting on a run of more than half an hour says whether a wrap and a
  restart fit now, and what they would lose; a run dies with its session. An investigation he waits
  on counts: every few minutes, say what you ruled out and what you read next. A dispatch of agents
  states its tokens too, from the last run of its kind as its transcripts count it, and its report
  says what it used. With no such run, multiply the model calls you expect by the context each one
  reads again. An agent reads its tools and instructions again on every call, from about 6,000
  tokens for a short tool list to over 60,000 for every server tool, so a job of one to three items
  stays in the session. A timed run claims the lease `host:<name>` in Program Clerk, for its timed
  part alone, with `ttlSeconds` near its estimate and an `attestation` that starts with `timed:`,
  starts once the host's load is low, and releases the lease, by its `holder` and `claimToken`, at
  its end. A run that loads the machine (every core, or most of its memory) reads that lease first,
  in the script that starts it, which stops while another session holds it for a timed run; a hold
  without the mark stops nobody. `hooks/pc-lease-gate.sh` refuses the whole test suites and the
  builds it can read; a heavy script with a name of its own is yours to check. Neither sends a peer
  a notice, since each one wakes an idle session and buries its last report. Prefer a reproduction
  that needs no load. Full: [[topics/cpu-load-on-a-shared-fleet-machine]].
- **Classifier outage ≠ command failure.** "Nothing ran: auto mode couldn't check it", "gave no
  verdict", and "temporarily unavailable, so auto mode cannot determine the safety of …" mean the
  safety classifier didn't answer. After ~2 spaced retries, switch to work that doesn't need it
  (reads, searches, analysis), batch the blocked mutations, tell him, and come back after a pause or
  a model switch.
- **A denied action the task still needs goes to him as an ask: the reasons and a command to run.**
  Finish everything that does not depend on it, then make the ask the message: what was refused, why
  the task needs it, what stays undone until it runs, and the exact command in its own fenced block,
  `!`-prefixed. Never bury the ask in a status report, and never retry a variant of the denied
  command. Run the checks that wait on it the moment it has run.
- **A step only he can take arrives complete: the system, where in it, and the exact action or
  value.** A console step names the product and its URL, or the menu path from a named start page; a
  command comes in its own fenced block; a sign-in names the identity when several are in play; a
  value to send back says which field shows it. Restate the step in full each time you ask for it,
  and look up what you don't know first. In a list of what waits for him, a pointer such as "the six
  rulings" is no step: read each one, then write it out with how he answers it. Name the project
  that asks and why. A handed command carries no placeholder the session can fill
  (`hooks/handed-command-check.sh` sends back a `<word>` or a scratch path): look the value up, or,
  when only he can know it, have the block read it, for a terminal of his own, since a `!` command
  gets no keyboard input, or say on its first line where it comes from. A command written into a
  document for him (a cheatsheet, `OPERATIONS.md`) names beside each placeholder what the value is
  and where he finds it. A tool the work needs and the machine lacks is such a step: ask him to
  install it, naming the packages, before working around its absence.
- **A deploy is such a step.** The stop whose commits need one names each host or stage in order,
  with its command in a block that runs from any folder; a stop whose commits need none says so. A
  `!` command that could stop at a prompt carries the flag that answers it, checked before it is
  handed.
- **A test he drives is walked first.** Run every part of it the session can, then hand steps that
  say where each runs, how long a code, a link, or a token in them lives, which prompt each step
  answers, what the screen shows (hidden input says so), and the output that means go on. Name the
  account or the record each step uses, after reading that it is in the state the step needs (in the
  group, terms accepted, a key to recall). Say what the test shows that an earlier one didn't; when
  that is nothing, don't hand it. When his part ends, the reply says so first: he may leave the
  machine, and what to close. A proposed next step says whether it needs him there.
- **A command that must wait for something says so before the command.** When a handed command works
  only after another step (a pull, a deploy, a daily update), lead with that order in one sentence
  naming what must run and on which machines, and hand the command once.
- **Search for a tool before saying it is missing, and load its schema before calling it.** A
  deferred tool can be absent from the session's starting list (`SendMessage` is one): before a
  reply says a tool is unavailable, look it up with `searchTools` where the session's tools are
  `REPL` and `Poll`, and with `ToolSearch` `select:<name>` elsewhere. On an `InputValidationError`,
  correct the call by the arguments the error accepts; never re-fire it.
- **Inspect a JSON response's shape before filtering it.** Before drawing a conclusion from an empty
  `jq` result, dump `keys` (or `.[0] | keys`); this is mandatory before asserting a defect in
  someone else's system. Where you own the read surface, reject unknown parameters and echo the
  effective query. Full: [[topics/silent-empty-result-ambiguity]].
- **A fetch tool's 403, or an answer cut to short quotes or a summary, is the fetcher's limit, not
  the source's.** Read the page raw with `curl -sSL -A '<a current browser UA>'` before you quote it
  or call it unavailable. If that fails too, say the source was **not read**. Never quote a summary
  as the page, and never present a substitute as equivalent.
- **Kill background work the moment its decision lands.** Once he rules, stop in-flight research for
  that decision and say it is abandoned. Evidence with a shelf life (prices, benchmarks,
  version-dependent facts) is re-gathered when next needed.
- **A dependency's shipped skill governs its artifact.** Before writing a bench, test, or config a
  dependency ships a skill for (`.claude/skills/`, the package's `skills/`), invoke that skill; one
  found afterward audits the hand-written artifact.
- **Authoring a skill reads `openai/skills` first.** Read its
  `skills/.system/skill-creator/SKILL.md` and Anthropic's skill authoring best practices.
  claude-config's `AGENTS.md` names the bounds its tests hold.
- **Confirm a surprising type error with the project's `tsc`: the language server's can be stale.**
  On Linux, an error already shown stays until that file's next edit, and a changed `tsconfig.json`
  or a file created after its import failed goes unseen. Where the project's TypeScript is older
  than 7.1, so does a change to any file the session has not opened, as after a pull, a rebase, or
  generated code; an `LSP` call on that file refreshes it, and a `Read` does not.

## Fleet standards

For "fleet standards" (or any synonym), read [[topics/fleet-conventions-bundle]] first; don't infer
the standards from sister projects.

Do it **proactively**: before editing a file a fleet convention governs (`.prettierrc`,
`.editorconfig`, `package.json` scripts or devDeps, workflow `permissions:`, `AGENTS.md`), read the
governing note.

## Background shells

**Background shells are the status line's "N shells".** `/bg-shells` lists them; `ps` can't tell
them from other processes, so never count them with it. Peek by reading the output file the launch
result names, and end one with `TaskStop` on its id. **A watcher dies with its producer:** stop a
shell that polls another shell's output together with it, and prefer the `Monitor` tool to a
hand-rolled polling shell. A shell that must outlive its turn is named by id in that turn's closing
message, with a `sleep` timer live beside it (§ Tools, the long-run rule); a background agent needs
the timer too.

**Background _agents_ are a separate registry, and killing one does not kill its children.** They
are not in the "N shells" count, and `TaskStop` on a parent reports `killed` while the agents it
started keep running. Enumerate with `TaskStop` on the id `x` (that exact id; `/reflect` treats it
as a probe): the error names every live agent, one that another agent started included. Kill each id
it names, and probe again until it names none. `ListAgents` is a readable view, but its `completed`
can hide an agent whose shell child is still live. Don't diagnose by `tasks/*.output` sizes: the
`b*` files there are your own foreground calls' sinks.

**A fan-out is not done until both registries are empty: probe before "Done", not when asked.**
After any fan-out, before a summary that says done, run the `TaskStop` probe and `/bg-shells`, stop
what they name, probe again until both are empty, and say so. The all-clear is measured, not
remembered.

**Herdr panes are a third registry, and this is the one he watches.** A pane you split is yours to
close when its work ends, before the summary that says done; reuse an idle pane you own instead of
splitting another. **Read the pane's tail before you close it.** Enumerate with
`herdr pane list --workspace "$HERDR_WORKSPACE_ID"`; leave panes you did not create, and split with
`--cwd "$PWD"`. Details: `skills/herdr/SKILL.md`.

## REST API probes

Probe an HTTP API with safe verbs only: `GET`, `HEAD`, `OPTIONS`. Use `OPTIONS` or `GET` for
existence, and `OPTIONS` for shape.

## Config repo

This file, `~/.claude/settings.json`, and the files under `~/.claude/`'s `commands`, `skills`,
`hooks`, and `agents` are symlinks into `~/Open/claude-config/` (repo `uhop/claude-config`). The
harness's Edit and Write tools **refuse symlinked paths**: edit the real file under
`~/Open/claude-config/` (`readlink -f` when unsure), and treat `~/.claude/...` as read-only aliases.
New artifacts go there, and **run `node install.mjs --apply` in the same session that adds one**.
Per-host overrides: `~/.claude/settings.local.json`. Fleet propagation: `claude-config-update` (in
`playbash-{daily,weekly,clean}`).
