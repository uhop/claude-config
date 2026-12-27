#!/usr/bin/env bash
# wiki-index.sh — rebuild a GitHub wiki's search-index.json with the latest builder, or check it.
set -u

usage() {
  cat <<'EOF'
Usage: wiki-index.sh [--check] [WIKI_DIR]

Rebuilds WIKI_DIR/search-index.json with `npx wiki-search-index@latest`.
Without WIKI_DIR: the current repository when it is a wiki clone, else its wiki/ submodule.
Project files the index already folds in, such as README.md, stay in it.
Offline, npm uses its cached builder. Never commits.

--check rebuilds into a temporary file and compares: exit 0 when the index is current,
3 when it is stale, 1 when it could not be checked. The index stays as it is.
EOF
}

dir=
check=
undone='the index was not rebuilt'
for arg in "$@"; do
  case "$arg" in
    -h | --help) usage; exit 0 ;;
    --check) check=1 undone='the index was not checked' ;;
    -*) echo "wiki-index: unknown option: $arg" >&2; usage >&2; exit 2 ;;
    *)
      [ -z "$dir" ] || { echo "wiki-index: expected one directory, got more" >&2; exit 2; }
      dir=$arg
      ;;
  esac
done

origin_of() { git -C "$1" remote get-url origin 2>/dev/null; }
is_wiki() {
  case "$(origin_of "$1")" in
    *.wiki.git | *.wiki) return 0 ;;
  esac
  return 1
}

if [ -z "$dir" ]; then
  top=$(git rev-parse --show-toplevel 2>/dev/null) || top=$PWD
  if is_wiki "$top"; then
    dir=$top
  elif [ -d "$top/wiki" ] && is_wiki "$top/wiki"; then
    dir=$top/wiki
  else
    echo "wiki-index: no wiki found at $top or $top/wiki" >&2
    exit 1
  fi
fi

is_wiki "$dir" || { echo "wiki-index: $dir is not a GitHub wiki clone (origin: $(origin_of "$dir"))" >&2; exit 1; }
[ -f "$dir/search-index.json" ] || {
  echo "wiki-index: $dir has no search-index.json; add wiki search with /wiki-organize first" >&2
  exit 1
}

dir=$(cd "$dir" && pwd) || exit 1
repo=$(origin_of "$dir" | sed -E 's#\.git$##; s#\.wiki$##; s#.*[/:]([^/]+/[^/]+)$#\1#')
before=$(git -C "$dir" hash-object search-index.json)

# A rebuild from the pages alone drops the project files the index folds in (--file), so it names them again.
folded=$(node -e '
  const {docs} = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
  for (const page of new Set(docs.map(doc => doc.page))) {
    const match = /^\.\.\/blob\/([^/]+)\/(.+)$/.exec(page);
    if (match) console.log(match[1] + "\t" + match[2]);
  }
' "$dir/search-index.json" 2>/dev/null) || {
  echo "wiki-index: $dir/search-index.json is unreadable, so the files it folds in are unknown; restore it first" >&2
  exit 1
}

args=(--wiki "$dir" --repo "$repo")
project=$(git -C "$dir" rev-parse --show-superproject-working-tree)
while IFS=$'\t' read -r branch file; do
  [ -n "$file" ] || continue
  [ -n "$project" ] && [ -f "$project/$file" ] || {
    echo "wiki-index: the index folds in $file, not found in ${project:-a project: $dir is a standalone clone}; $undone" >&2
    exit 1
  }
  args+=(--branch "$branch" --file "$file")
done <<<"$folded"

if [ -n "$check" ]; then
  built=$(mktemp) || exit 1
  trap 'rm -f "$built"' EXIT
  args+=(--out "$built")
fi

# The builder links a --file by the path it is given, so it runs from the project's folder.
cd "${project:-$dir}" || exit 1

# Retries off: offline, npm serves its cached builder, and with nothing cached it fails in under a second, not ~70 s.
npx -y --fetch-retries=0 wiki-search-index@latest "${args[@]}" || {
  echo "wiki-index: the builder did not run (offline with no cached copy?); $undone" >&2
  exit 1
}

if [ -n "$check" ]; then
  if cmp -s "$dir/search-index.json" "$built"; then
    echo "wiki-index: $dir/search-index.json is current"
    exit 0
  fi
  echo "wiki-index: $dir/search-index.json is stale: a rebuild changes it"
  exit 3
fi

after=$(git -C "$dir" hash-object search-index.json)
if [ "$before" = "$after" ]; then
  echo "wiki-index: $dir/search-index.json was already current"
else
  echo "wiki-index: $dir/search-index.json rebuilt (uncommitted)"
fi

# A wiki is public at its push, so its pages can describe what the last release doesn't have.
[ -n "$project" ] && [ -f "$project/package.json" ] || exit 0
grep -Eq '"private"[[:space:]]*:[[:space:]]*true' "$project/package.json" && exit 0
release=$(git -C "$project" describe --tags --abbrev=0 2>/dev/null) || exit 0
git -C "$project" diff --quiet --ignore-submodules=all "$release" -- \
  . ':!*.md' ':!llms*.txt' ':!.*' ':!tests' ':!package.json' ':!package-lock.json'
[ $? -eq 1 ] || exit 0
pages=$(
  git -C "$dir" -c core.quotePath=false diff --name-only --diff-filter=d HEAD -- '*.md'
  git -C "$dir" -c core.quotePath=false ls-files --others --exclude-standard -- '*.md'
)
[ -n "$pages" ] || exit 0
echo "wiki-index: the code is ahead of $release, the last release. Compare each page changed here with $release, and mark what it lacks or rejects _(Since the next release)_:"
printf '%s\n' "$pages" | sed 's/^/  /'
