# claude-config

Personal Claude Code configuration — commands, skills, hooks, settings, and `CLAUDE.md`.

## Install

```bash
git clone https://github.com/uhop/claude-config.git ~/Open/claude-config
cd ~/Open/claude-config
node install.mjs           # dry-run (default)
node install.mjs --apply   # symlink files into ~/.claude/
```

The installer is idempotent — safe to re-run after `git pull`. It also removes a link into this
checkout whose target is gone, such as a skill that was renamed, and leaves everything else in
`~/.claude/` alone.

The TypeScript language server is a plugin pinned in `settings.json`, and its install is one step
per machine. Start any Claude Code session once so it registers the pinned marketplace (one whose
login has expired still does), then run:

```bash
claude plugin install typescript-native-lsp@uhop-pinned
```

When the pin moves, a machine keeps its installed copy. After it pulls the change, start a session
so the marketplace takes the new pin, then run:

```bash
claude plugin update typescript-native-lsp@uhop-pinned
```

### On chezmoi-managed machines

If you also use the [dotfiles](https://github.com/uhop/dotfiles) chezmoi repo, install claude-config
**before** the first `chezmoi apply`. The dotfiles repo includes a Windsurf-side bridge script that
requires `~/.claude/skills/` to exist — installing claude-config first lets it succeed on first
apply. (If you do them in the other order, the bridge fails the first time with a clear message;
just re-run `chezmoi apply` after this installer.)

Once both are bootstrapped, `playbash-{daily,weekly,clean}` (from dotfiles) will keep this repo
refreshed via a `claude-config-update` wrapper that does `git pull --ff-only` +
`node install.mjs --apply`.

## What gets installed

Top-level `CLAUDE.md`, `settings.json`, and the contents of `commands/`, `skills/`, `hooks/`, and
`agents/` are symlinked into `~/.claude/`, except the files git ignores, such as Python's bytecode
and a script's local state. The installer removes a link into the checkout whose file is gone or
ignored. Anything else in `~/.claude/` (per-host `settings.local.json`, runtime caches, `plugins/`,
`projects/`, `sessions/`, etc.) is left untouched.

### Two skills on their own

`process-review` and `transcript-profile` need nothing else from this repository, so you can install
either one into any agent that Vercel's [`skills` CLI](https://github.com/vercel-labs/skills)
supports:

```bash
export DISABLE_TELEMETRY=1 # the CLI collects anonymous usage data unless this is set
npx skills add uhop/claude-config --skill process-review
npx skills add uhop/claude-config --skill transcript-profile
```

- `process-review` reads a repository's `git log` for signs of how its work landed, such as the same
  fix reaching a sibling file weeks later, or releases cut too close together.
- `transcript-profile` reads Claude Code's session transcripts on your machine and reports where the
  time and the context went, per tool, and which calls failed. It sends nothing anywhere.

Both need Node.js 22 or later.

### `agents/`

- `design-reader.md` — reads one design note with no session context, before the note's questions go
  to the user, and reports what it proposes and what it commits the work to that the author's
  message does not show: Sonnet at `medium` effort with `omitClaudeMd`, read-only. A running session
  sees a new agent type from a later message, not in the turn that installs it.

### `hooks/`

`PreToolUse` / `PostToolUse` scripts that gate or react to tool calls. Currently:

- `code-rules-gate.sh` — refuses an `Edit` or a `Write` that introduces a code rule a program can
  check, and tells the agent the rule and its reason: a split on `'\n'` in a repository's file, a
  regex lookbehind, an exported bare `Symbol()`, a raw NUL, a raw invisible character (a
  bidirectional control, a zero-width character, a tag character, a misplaced byte-order mark),
  whose place it names. The rules live in `hooks/lib/code_rules.py`, not in the global `CLAUDE.md`,
  so a session reads one only when it breaks it. Only what the edit adds counts, so a file's older
  breaks never block an edit. An exception is a line holding `code-rules: allow <id>`: one the edit
  adds brings up the person's permission prompt, and one already in the file stays approved. A
  lookbehind's exception is the agent's to judge, with no prompt. A write through Bash is not read.
- `git-commit-gate.sh` — reinstates the old default-deny for `git commit` and the other verbs that
  make a commit (`am`, `merge`, `cherry-pick`, `revert`, `rebase`, a `pull` that may merge; their
  `--ff-only`, `--squash`, `--no-commit`, and `--abort` forms make none), but allows it in projects
  that opt in by creating `.claude/git-commit-allowed`, which it refuses an agent's write to outside
  the temp and cache directories. Wired in via `settings.json`'s `hooks.PreToolUse`. A free
  substring pre-filter, then the shared parser (`hooks/lib/shell_segments.py`, the lease gate's)
  decides whether the verb is executed — heading a segment, behind a shell keyword, `xargs`,
  `parallel`, `watch`, or `find -exec`, inside `$(...)`, in a `bash -c` string, in a heredoc a shell
  receives — or is data: a heredoc body `cat` receives, a quoted string, a `git log --grep`
  argument. With the parser unavailable the substring verdict stands, since this gate defaults to
  deny. It follows a variable the command assigns, denies a site that stays unknown, and needs no
  marker for a scratch repository under the temp or cache directory or for a linked worktree. A
  commit that skips the hooks (`--no-verify`, `commit -n`, `-c core.hooksPath=`) is refused wherever
  it reaches a real repository, a linked worktree of one included, and allowed in a fixture
  repository. The script's header comment documents the why and the contract; the per-project marker
  is intended to be committed alongside the project so the opt-in travels with the code.
- `handed-command-check.sh` — a `Stop` hook: a `<word>` placeholder or a scratch path in a command
  block of the turn's closing message sends the agent back once, since a command he runs carries no
  placeholder the session can fill and the scratchpad is no delivery location. So does a quoted
  value holding an instruction ("paste", "fill in", an ellipsis) and a `git push` behind `!`.
- `rm-guard-gate.sh` — a `PreToolUse` hook on `Bash`: refuses an `rm` whose path starts with a
  variable spelled without `:?` (`$W/x`, `"$W"/x`, `${W}/x`) and names the `"${W:?}"/x` form. Claude
  Code's own check holds some such commands 120 seconds on a permission prompt nobody answers, then
  refuses them. A bare `"$WORK"` and `$HOME/…` pass. It reads the command with the shared parser, so
  an `rm` inside `bash -c`, `$(...)`, `xargs`, or a heredoc a shell receives counts, and one in a
  quoted string does not. Fails open.
- `unchecked-claim-check.sh` — a `Stop` hook: a closing message that calls a fact unchecked ("I
  haven't checked", "from memory", "as I recall") sends the agent back once to run the check or say
  why it cannot, with its matcher in `lib/unchecked_claims.py`.
- `pc-lease-gate.sh` — a `PreToolUse` hook on `Bash`: resolves every repository a write-shaped
  command names (redirections, `sed -i`, `tee`, `cp`/`mv` destinations, `rm`, `mkdir`, mutating
  `git` verbs, `prettier --write`, `npm install`, with `cd` tracked and heredoc bodies ignored, read
  by `hooks/lib/shell_segments.py`, shared with the commit gate) to its normalized remote URL, asks
  Program Clerk who holds that lease, and blocks the call when the holder is someone other than this
  session, pointing at the worktree and handoff path instead. Linked worktrees are never blocked,
  since they are that path. It only reads: the Program Clerk plugin claims, renews, and releases the
  leases and gates the edit tools, and this hook stays until the question of gating shell writes at
  all is settled. It keys a lease by the remote alone, the repository mode of Eugene's account. It
  also refuses a command that loads every core, a whole test suite or a build (`npm test`,
  `npm run test:*` and `build`, `tape6`, `node --test`, `node-gyp`, `make`, `docker build`), while
  another session holds `host:<name>` with a note that starts with `timed:`, since the load would
  spoil that session's timing. A few named test files, a suite that runs one test at a time, a
  command pinned by `taskset`, and one sent over `ssh` pass. **Fails open on every unknown**, a
  refused lookup included. A 10-second cache per lease keeps a burst of commands to one request.
- `agent-aliases.sh` — a `SessionStart` hook: drops the dotfiles' `cp`, `mv`, `ln`, and `rm`
  aliases, which ask before they act, from the Bash tool's shell, where nobody can answer. It writes
  one `unalias` line to the file `CLAUDE_ENV_FILE` names, which Claude Code runs before each Bash
  command. A person's own terminal keeps the aliases.
- `session-title.sh` — a `SessionStart` hook: titles a session after its folder, unless the person
  named it. Claude Code otherwise writes a title from the first prompt, and every session that opens
  with `/pickup` gets the same one, under which no other session can tell them apart. With a title
  set, a session keeps the name `<folder>-<xx>`, which is how a handoff finds its peer. Fails open.
- `fleet-brief.sh` — a `SessionStart` hook for the brief's lines that only this fleet needs, which
  the plugin leaves out: agent-workflow's Active items, the count waiting for `/clarify`, and the
  queue's finished titles (`hooks/lib/queue-lint.mjs`), as one `[pc] fleet:` line when one of them
  has something to say. Fails open.

## Uninstall

`rm` the symlinks under `~/.claude/`. The runtime files Claude Code creates (caches, sessions,
plugins) are unaffected.
