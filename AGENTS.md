# AGENTS.md — claude-config

> Eugene Lazutkin's personal Claude Code configuration: the global `CLAUDE.md`, `settings.json`,
> skills, hooks, commands, and sub-agents, symlinked into `~/.claude/` on each fleet host. It is a
> public repository, has no `package.json`, and is not published to npm.

For the layout see [ARCHITECTURE.md](./ARCHITECTURE.md). For installing see
[README.md](./README.md).

## `CLAUDE.md` here is the global rule file

In a fleet project `CLAUDE.md` is a one-line pointer to `AGENTS.md`. Here it is the file every
Claude Code session on every fleet host loads, so it stays a whole document, and its rules bind work
in this repository too. This file holds only what is particular to the repository.

`claude-md-size.test.mjs` holds `CLAUDE.md` to 90,000 characters: Claude Code's 120,000-character
total for instruction files on a 200k-token window, less the 30,000 bytes a project's imported
`AGENTS.md` may take.

## Setup

```bash
git clone https://github.com/uhop/claude-config.git ~/Open/claude-config
cd ~/Open/claude-config
node install.mjs           # dry-run
node install.mjs --apply   # symlink into ~/.claude/
```

## Critical rules

- **Edit the real file in this checkout.** The harness's Edit and Write tools refuse a path under
  `~/.claude/`, which is a symlink.
- **Edits are live at once.** A symlinked file takes effect as soon as it changes, so a worktree
  copy of `CLAUDE.md`, `settings.json`, or a skill tests nothing.
- **Run `node install.mjs --apply` in the session that adds a file under `skills/`, `hooks/`,
  `commands/`, or `agents/`.** The installer links file by file, and a reference in `settings.json`
  goes live before the file it names is linked.
- **This repository is public.** Secrets, keys, host names, addresses, and inventories stay out of
  it, in code, comments, and prose. Public text says "the fleet", and an example uses a stand-in
  such as `host1`.
- **A skill's mechanical steps are scripts.** A step whose outcome its inputs determine belongs in a
  helper script shipped with the skill, and `SKILL.md` starts where judgment starts.
- **A skill follows `openai/skills`.** Before authoring or restructuring one, read
  [`skills/.system/skill-creator/SKILL.md`](https://github.com/openai/skills/blob/main/skills/.system/skill-creator/SKILL.md)
  and Anthropic's
  [skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices),
  which give the same rules. A body past 5,000 words is split. One past 3,000 is considered for a
  split, and kept whole only with its reason in `skill-size.test.mjs`'s `KEPT`, which fails the test
  until it is there. A `description` stays within 1,024 characters (`skill-frontmatter.test.mjs`).
  An `AskUserQuestion` template gives an option a `label` and a `description` alone
  (`skill-questions.test.mjs`).
- **Edit a gate in place, one working step at a time.** The session's lease permits it, and a hook
  is live as soon as it changes, so add a function before its call and run `bash -n` and the suite
  straight after. If the auto-mode classifier refuses an edit, revert what landed and tell Eugene.
- **Read a script before you import or run it.** Check that one parses with `node --check` or
  `bash -n`. The CLI scripts throw on import (`import.meta.main`).

## Gates

Run this after the last edit, and read its exit status instead of filtering its output:

```bash
./checks.mjs
```

It runs Prettier, the script tests, and the hook tests side by side, the script tests again without
git's global settings, and both kinds of tests again as CI runs them, in a clean environment. A
change to how `.github/workflows/tests.yml` sets up its runner goes into `checks.mjs` too. Exit `3`
means that another session holds this machine for a timed run: run the checks on another machine, or
wait. Run one check alone with `node --test <file>` or `bash <file>`.

The hook tests are plain Bash with no framework. Some read the scripts installed under `~/.claude/`
or make commits, so a clean machine needs the installer's `--apply` and a git identity first, and a
test of the release digest needs `tsc` on `PATH`; `.github/workflows/tests.yml` sets up all three.
No test reaches a real server: a script test runs against a local stand-in server with a stand-in
plugin folder in `PROGRAM_CLERK_PLUGIN_ROOT`, and a hook test sets `XDG_STATE_HOME` to a scratch
folder, so neither reads this machine's key file. Keep both in a new test.

## Code style

- **No comments that narrate the code.** A comment is a short _why_ marker: a constraint, an
  algorithm reference, or requested JSDoc. It says why, and leaves what to the code.
- ESM `.mjs` and Bash, without a build step or npm dependencies. Node's built-ins, `jq`, `gh`,
  `curl`, and `python3` are what the scripts call.
- Formatting comes from `.editorconfig` and `.prettierrc`. An override there keeps
  `proseWrap: preserve` for `word-list.md`, which agents grep, so each entry stays on one line, and
  for `agents/*.md`, whose `description:` stays on one line, like the one in a `SKILL.md`. Another
  gives `settings.json` a `printWidth` of 1, the form the plugin CLI writes through its symlink, so
  a CLI write leaves the checkout clean and `git pull --ff-only` unblocked. `.prettierignore` holds
  what must keep its exact text, and its comments say why.
- Hooks run under macOS's `/bin/bash` 3.2 on one fleet host: no `mapfile`, and a heredoc goes in a
  function, never directly inside `$( … )` (`hook-syntax.test.mjs`).
- The rest of the house style is in `CLAUDE.md` § Code.

## Third-party plugins

A plugin from outside this repository runs in every session on every fleet host, so `settings.json`
pins it to a commit that was read, and an update means reading the new commit first. Auto-update off
holds an installed copy, and only the pin holds a later install to the same code.

## Where the work is tracked

The queue, decisions, and learnings live in Program Clerk under `projects/claude-config/`, and the
same project's `feedback.md` holds the rules for working here. When Program Clerk files "Review
claude-config's rules for `<model>`" in the Inbox, review the global `CLAUDE.md` and the hooks for
that model too.
