---
name: wiki-index
description: Rebuild a GitHub wiki's `search-index.json` (the wiki-search index) with the latest `wiki-search-index` builder. Use when the user invokes /wiki-index, asks to regenerate or refresh the wiki index, or after editing wiki pages by hand. Finds the wiki (the current wiki clone, or the repository's `wiki/` submodule), infers OWNER/REPO from its origin, works offline from npm's cached builder, and never commits. Backed by `wiki-index.sh`.
user_invocable: true
---

# /wiki-index — rebuild the wiki search index

`search-index.json` is a build output of the wiki pages, so it goes stale on every page edit. This skill rebuilds it whenever the wiki changes. The standing rule that an agent rebuilds it after its own wiki edits is in `CLAUDE.md` § Tools; this skill is the same step as a command.

## Run

```bash
~/.claude/skills/wiki-index/wiki-index.sh            # the wiki of the current repository
~/.claude/skills/wiki-index/wiki-index.sh <wiki-dir> # a specific wiki clone
~/.claude/skills/wiki-index/wiki-index.sh --check    # is the index current? changes nothing
```

The script:

1. Finds the wiki: the given directory, else the current repository when its origin ends in `.wiki.git`, else that repository's `wiki/` submodule.
2. Stops when the wiki has no `search-index.json`. A wiki without one hasn't adopted wiki search; that is `/wiki-organize`'s job, not a rebuild.
3. Infers `OWNER/REPO` from the wiki's origin and passes it as `--repo`, since the builder's own inference misses some submodule origins.
4. Reads from the index which project files it folds in (`README.md`, through the builder's `--file`) and passes each one on with the branch it links to, from the project's folder. A rebuild from the pages alone drops those sections. The script stops, with the index as it was, when the index is unreadable, a folded file is gone from the project, or the wiki is a standalone clone with no project around it.
5. Runs `npx -y wiki-search-index@latest` with retries off. Offline, npm serves the builder it cached last; with nothing cached, the run fails in under a second instead of retrying for about 70 seconds. Always `@latest`: a bare `npx wiki-search-index` runs whatever version npm cached, and an older one can write different headings.
6. Reports whether the index changed.
7. Names the pages with uncommitted changes when the project's code is ahead of its last tag. The wiki is public at its push, so compare each one with that release and mark what it lacks or rejects, _(Since the next release)_. The script can't tell whether a page needs the mark. A private package and a project with no tag get no reminder.

With `--check`, the script takes the same steps into a temporary file and compares. It exits 0 when the index is current, 3 when it is stale, and 1 when it could not be checked. `/release-check` and `/fleet-fix` read the index this way, since a checkout writes its files in an order of its own and their times say nothing.

## Add or drop a folded file

The script keeps what the index holds. To fold in a file, or drop one, run the builder once from the project's folder and name every file the index is to keep:

```bash
npx -y wiki-search-index@latest --wiki wiki --repo OWNER/REPO --branch main --file README.md
```

## After it runs

- Run it after any formatter pass over the wiki pages (`prettier --write`), never before; a formatter run after the rebuild leaves the index stale again.
- Leave the rebuilt index uncommitted, next to the pages it describes; the user commits the wiki. Report the wiki's repository by name, since a wiki is a separate repository from its project.
- When the host was offline, say so: the index was built with whatever builder version this host last downloaded.

Related: `/wiki-organize` (adds wiki search and the first index), `/document-wiki-page` (per-page authoring).
