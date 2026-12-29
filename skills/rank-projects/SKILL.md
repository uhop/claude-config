---
name: rank-projects
description: "Ranks the projects to work on next, across every project in Program Clerk. One read-only script prints a digest: which projects a live session holds, the dates that items and the blog's calendar name, the waits that ended, outside threads with no answer, each project's ready items, users, and last log; the agent checks a shortlist and ranks it. Use when the user invokes /rank-projects, or asks which project or projects to work on next, for a top three, five, or ten, what is ready now, or what waits across the fleet. For the state of one project, use /pickup."
user_invocable: true
---

# Rank the projects to work on next

The script collects, and you rank. Write nothing: no queue item, note, or commit comes from a
ranking.

## 1. Collect

The digest is longer than the Bash tool shows, so write it to a file and Read that file whole:

```bash
WORK=$(mktemp -d)
~/.claude/skills/rank-projects/rank-projects.mjs > "$WORK/digest.md"; echo "exit=$? $WORK/digest.md"
```

Exit `2` means that a read failed, and the message names it. Report it, and don't rank from memory.

## 2. Read the digest

- **Held by a live session:** leave these projects out of the ranking, and name them in the reply.
  `(this session)` marks the project of the folder you are in, which is free to rank.
- **`(come)`** marks a date that is today or past, where the text says that something was due, or
  could start, then. The step may be done since.
- **Ready** means that no open item blocks it and no session took it. Its text can still say that it
  waits for Eugene, a date, or a release.
- **A last log** says what held on its date. An old one can list steps that are done.
- **Outside threads** and download counts are as old as the last GitHub collection, which the first
  lines date.

## 3. Look up the releases

The script reads what an item says, never npm or GitHub. For each line under "Watching items that
wait on a release", look up whether that release is out and holds what the item names, with
`npm view <package> version` or a read-only `gh` call. A wait that ended makes the item a candidate,
and the reply says so, since the item doesn't yet.

## 4. Check the shortlist

Pick about twice as many candidates as the reply needs. For each one, read the item's text, and the
plan when the digest names one. This lists a project's items with their paths:

```bash
~/.claude/skills/pc-notes/queue-items.mjs list <project> --json
```

Take a candidate off the list when its next step can't start today, or when it waits for somebody
other than Eugene.

## 5. Rank

Pivots and infrastructure come first (the global `CLAUDE.md` § Preferences). Then weigh who waits
and for how long, a date that is near, how many people use the project, and what the work unblocks.

## 6. Reply

Give as many projects as Eugene asked for, or five. For each one, give the item's title and what it
does, why it comes now, and what it needs from Eugene, or that it can run without them. Then, a line
each:

- the projects left out because a session holds them;
- the near misses that can't start today, with what each waits for and its date;
- what you did not read.

Remove the digest's folder with `rm -rf "${WORK:?}"`.
