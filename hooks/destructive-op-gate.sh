#!/bin/bash
# destructive-op-gate.sh — PreToolUse hook for Bash.
#
# Reserves OUTWARD-FACING / IRRECOVERABLE operations for the user; lets all
# reads and local-only writes through. Policy: ~/.claude/CLAUDE.md "Git /
# npm gates". This hook enforces what prefix-deny rules can't express
# (deny is blunt — can't tell `gh api` GET from POST, `git clean -n` from
# `-fd`, or an S3 download from an upload).
#
# Scope (user's chosen policy — "outward/destructive only"):
#   gh   — DENY operations that mutate GitHub-side state (issue/pr/release/
#          gist/repo create·edit·merge·close·comment·delete·…, `gh api`
#          with a non-GET method or body fields). ALLOW reads AND
#          local-only writes (clone, pr checkout, run/release download),
#          and `gh api graphql` whose every query is inline and names no
#          `mutation` (2026-10-30).
#          Driver: an agent once filed a public `gh issue create` when
#          asked for an internal Program Clerk queue item. Internal plans don't go
#          to public queues.
#   aws  — DENY destructive ops (create/put/update/delete/modify/terminate/
#          run/… , s3 rm/mv/rb/mb, s3 cp/sync that UPLOAD to s3). ALLOW
#          reads (describe/list/get/scan/query, logs start-query and
#          stop-query, s3 ls, sts get-caller-identity) and s3 downloads.
#   git  — DENY the one op git itself can't undo: `git clean -f`
#          (untracked files have no reflog). reset --hard, checkout/restore,
#          git rm, stash drop, branch -D stay free (git-recoverable).
#
# Compound commands (`a && gh issue create`, `x | aws s3 rm …`, `;`-chains,
# newlines) are split into segments and each segment is analyzed — a
# mutating verb anywhere in the chain is caught, not just the leading one.
# A command nested in a subshell `( … )`, a `bash -c` argument, a `$(…)` or
# backtick substitution, or a heredoc fed to a shell is found by the shared
# parser and analyzed the same way (2026-10-30). Words that never run do not
# count: a quoted string handed to a command that does not run its text, and
# a heredoc body no shell receives (2026-11-02). Nor does a redirection, wherever
# it sits, save a here-string handed to what runs its input (2026-11-03).
#
# push / tag / npm publish live in settings.json's absolute deny, which
# matches a literal prefix: `git -C <dir> push` passes it (2026-09-30). So
# git push, git tag, git clean -f, and npm publish are also read here through
# the shared parser (hooks/lib/shell_segments.py), which finds the verb after
# global options. `git commit` is in git-commit-gate.sh. Default-ALLOW:
# anything not matched here passes.
#
# Contract (Claude Code docs): stdin JSON {tool_name, tool_input:{command}};
# exit 0 = pass to next stage, exit 2 = block (stderr shown to user).
# Fail-open on malformed/empty payload or missing jq.

payload=$(cat)
command -v jq >/dev/null 2>&1 || exit 0

tool=$(jq -r '.tool_name // ""' <<<"$payload" 2>/dev/null)
[[ "$tool" != "Bash" ]] && exit 0

cmd=$(jq -r '.tool_input.command // ""' <<<"$payload" 2>/dev/null)
[[ -z "$cmd" ]] && exit 0
# The word tests read the text without its quotes and backslashes, and a `$'...'` string
# always goes to the parser, so `pu''sh`, `p\ush`, and `$'\x70ush'` are read (8k).
flat=${cmd//[\'\"\\]/}
ansi_c=0
[[ "$cmd" == *"\$'"* ]] && ansi_c=1

deny() {
  cat >&2 <<EOF
BLOCKED: $1 — reserved for the user by ~/.claude/hooks/destructive-op-gate.sh.

$2

Run it yourself if intended. If this is a read-only / local-only command I
should be free to run (a false positive), refine the hook's match.
EOF
  exit 2
}

# Prints yes when the segment is `gh api graphql` and every `query` field is
# inline text with no `mutation` in it: GraphQL always POSTs, so its fields
# alone say nothing. Prints other when the segment's command is not `gh` (the
# words sat in a quoted string), and no otherwise. Not a read: a query file,
# which can change between this check and the run, even by the same command;
# a `$` or backtick outside single quotes; a call nested in another command,
# whose shell may expand it first.
#
# Every heredoc in this file sits in a function, never in `$( … )` or `<( … )`
# directly: Bash 3.2, macOS's /bin/bash, can fail to parse one there depending on
# its text, and a syntax error exits 2, which reads as a block on every call.
graphql_query_reads() {
  SEG="$1" PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 - "$2" <<'PY' 2>/dev/null
import os, re, sys
sys.path.insert(0, sys.argv[1])
from shell_segments import command_tokens

FIELDS = {'-f', '--raw-field', '-F', '--field'}
VALUE_OPTS = {'-H', '--header', '-q', '--jq', '-t', '--template', '--hostname',
              '--cache', '-p', '--preview', '-X', '--method'}
MUTATION = re.compile(r'\bmutation\b', re.I)

def expands(seg):
    q = None
    for c in seg:
        if q:
            if c == q:
                q = None
            elif q == '"' and c in '$`':
                return True
        elif c in '\'"':
            q = c
        elif c in '$`':
            return True
    return False

def verdict(seg):
    toks = command_tokens(seg)
    if not toks:
        return 'no'
    if os.path.basename(toks[0]) != 'gh':
        return 'other'
    if expands(seg):
        return 'no'
    args, positional, queries, k = toks[1:], [], 0, 0
    while k < len(args):
        a = args[k]
        k += 1
        if a == '--input' or a.startswith('--input='):
            return 'no'
        if a in FIELDS:
            if k >= len(args):
                return 'no'
            opt, val = a, args[k]
            k += 1
        elif a.startswith(('--raw-field=', '--field=')):
            opt, val = a.split('=', 1)
        elif a[:2] in ('-f', '-F'):
            opt, val = a[:2], a[2:]
        elif a in VALUE_OPTS:
            k += 1
            continue
        elif a.startswith('-'):
            continue
        else:
            positional.append(a)
            continue
        key, eq, value = val.partition('=')
        if not eq:
            return 'no'
        if key == 'query':
            if (opt in ('-F', '--field') and value.startswith('@')) or MUTATION.search(value):
                return 'no'
            queries += 1
    return 'yes' if positional[:2] == ['api', 'graphql'] and queries > 0 else 'no'

print(verdict(os.environ.get('SEG', '')))
PY
}

graphql_verdict() {
  if (( nested_seg )); then echo no; return; fi
  local lib v
  lib="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib"
  [[ -x /usr/bin/python3 && -f "$lib/shell_segments.py" ]] || { echo no; return; }
  v=$(graphql_query_reads "$1" "$lib")
  echo "${v:-no}"
}

# Analyze ONE shell segment (no &&/||/;/| inside). Calls deny() (which
# exits 2) on a reserved op; returns normally otherwise.
analyze_segment() {
  local seg="$1" raw="${2:-$1}"

  # ── git clean (only git op git can't undo) ──
  if [[ "$seg" =~ (^|[^[:alnum:]_./-])git[[:space:]]+clean([[:space:]]|$) ]]; then
    local force=0 dry=0
    [[ "$seg" =~ (^|[[:space:]])--force([[:space:]]|=|$) ]] && force=1
    [[ "$seg" =~ (^|[[:space:]])-[a-zA-Z]*f[a-zA-Z]* ]] && force=1
    [[ "$seg" =~ (^|[[:space:]])--dry-run([[:space:]]|$) ]] && dry=1
    [[ "$seg" =~ (^|[[:space:]])-[a-zA-Z]*n[a-zA-Z]* ]] && dry=1
    if [[ $force -eq 1 && $dry -eq 0 ]]; then
      deny "git clean force-delete of untracked files" \
           "Untracked files are not in git — no reflog, no history, no recovery."
    fi
  fi

  # ── gh: deny outward GitHub-state mutations ──
  if [[ "$seg" =~ (^|[^[:alnum:]_./-])gh[[:space:]] ]]; then
    local -a _t; read -ra _t <<<"$seg"
    local i=0 n=${#_t[@]} ghcmd="" ghsub="" ghhelp=0
    while (( i < n )) && [[ "${_t[i]}" != "gh" ]]; do ((i++)); done
    ((i++))
    # Only what follows `gh` is its own: `time -f … gh api` has no body field.
    local ghrest=" ${_t[*]:i} "
    while (( i < n )); do
      local t="${_t[i]}"; ((i++))
      # A help flag never mutates, wherever it sits: `gh gist edit --help`
      # was blocked on 2026-09-13, and the usage the agent could not read cost
      # a wrong paste (projects/claude-config/queue-archive, 2026-09-15).
      [[ "$t" == "--help" || "$t" == "-h" ]] && ghhelp=1
      # The one flag `gh` takes between a group and its subcommand that has a value.
      if [[ "$t" == "-R" || "$t" == "--repo" ]]; then ((i++)); continue; fi
      [[ "$t" == -* ]] && continue
      if [[ -z "$ghcmd" ]]; then ghcmd="$t"; elif [[ -z "$ghsub" ]]; then ghsub="$t"; fi
    done

    if (( ghhelp )); then
      :
    elif [[ "$ghcmd" == "api" ]]; then
      local is_get=0
      [[ "$ghrest" =~ (-X|--method)[[:space:]=]*(GET|get) ]] && is_get=1
      if [[ "$ghrest" =~ (-X|--method)[[:space:]=]*(POST|PUT|PATCH|DELETE|post|put|patch|delete) ]]; then
        deny "gh api write (non-GET method)" "Mutating the GitHub API is reserved."
      fi
      local gq=other
      [[ "$ghsub" == "graphql" ]] && gq=$(graphql_verdict "$raw")
      if [[ "$gq" == no ]]; then
        deny "gh api graphql (not a verified read)" \
             "A GraphQL call passes only when every query is inline and has no \`mutation\`, no \`\$\` or backtick outside single quotes can change it, and no other command wraps it."
      elif [[ "$gq" == other && $is_get -eq 0 && "$ghrest" =~ (^|[[:space:]])(-f|-F|--field|--raw-field|--input)([[:space:]]|=) ]]; then
        deny "gh api write (body fields imply POST)" "gh api auto-POSTs when fields are present — reserved."
      fi
    else
      # Mutating subcommands. clone/checkout/download/view/list/status/diff/
      # checks/browse/search are deliberately absent (read or local-only).
      local mut='^(create|edit|merge|close|reopen|delete|comment|review|ready|lock|unlock|pin|unpin|transfer|rename|archive|unarchive|fork|sync|set|add|remove|rm|enable|disable|cancel|rerun|run|develop|promote|publish|unpublish|approve|revoke|rotate)$'
      if [[ "$ghsub" =~ $mut ]]; then
        deny "gh write (mutates GitHub state): $ghcmd $ghsub" \
             "Creating/editing issues, PRs, releases, comments, etc. is reserved — internal plans don't go to public queues."
      fi
    fi
  fi

  # ── aws: deny destructive ops + s3 uploads ──
  if [[ "$seg" =~ (^|[^[:alnum:]_./-])aws[[:space:]] ]]; then
    local -a _a; read -ra _a <<<"$seg"
    local i=0 n=${#_a[@]} svc="" op=""
    while (( i < n )) && [[ "${_a[i]}" != "aws" ]]; do ((i++)); done
    ((i++))
    local gval=" --region --profile --output --endpoint-url --query --page-size --max-items --starting-token --ca-bundle --cli-read-timeout --cli-connect-timeout --cli-binary-format --cli-error-format --color "
    while (( i < n )); do
      local t="${_a[i]}"
      if [[ "$t" == --*=* ]]; then ((i++)); continue; fi
      if [[ "$t" == -* ]]; then
        if [[ "$gval" == *" $t "* ]]; then ((i+=2)); else ((i++)); fi
        continue
      fi
      if [[ -z "$svc" ]]; then svc="$t"; ((i++)); continue; fi
      op="$t"; break
    done

    # awscli sends nothing for either: `help` as the operation's only argument
    # (elsewhere it is a value), and --generate-cli-skeleton, whose `output` form
    # runs on a stubbed client (awscli/customizations/generatecliskeleton.py).
    local local_only=0 k
    [[ "${_a[i+1]:-}" == help ]] && (( i + 2 == n )) && local_only=1
    for ((k=i+1; k<n; k++)); do
      [[ "${_a[k]}" == --generate-cli-skeleton || "${_a[k]}" == --generate-cli-skeleton=* ]] && local_only=1
    done

    if (( local_only )); then
      :
    elif [[ "$svc" == "s3" ]]; then
      case "$op" in
        rm|mv|rb|mb|website)
          deny "aws s3 $op (destructive)" "Removing/moving/creating S3 buckets or objects is reserved." ;;
        cp|sync)
          # An s3:// word after the first argument is what gets written. A long flag
          # takes the next word unless awscli says it is boolean: its list comes from
          # customizations/s3/subcommands.py, s3/syncstrategy/, and data/cli.json.
          local s3bool=" --dryrun --follow-symlinks --force --force-glacier-transfer --human-readable --ignore-glacier-warnings --no-follow-symlinks --no-guess-mime-type --no-overwrite --no-progress --only-show-errors --progress-multiline --quiet --recursive --summarize --validate-same-s3-paths --delete --exact-timestamps --size-only --debug --cli-auto-prompt --no-cli-auto-prompt --no-cli-pager --no-paginate --no-sign-request --no-verify-ssl "
          local first=1 written=0 j tk
          for ((j=i+1; j<n; j++)); do
            tk="${_a[j]}"
            if [[ "$tk" == s3://* ]]; then
              (( first )) || written=1
              first=0
            elif [[ "$tk" == --* ]]; then
              [[ "$tk" == *=* || "$s3bool" == *" $tk "* || "${_a[j+1]:-}" == s3://* ]] || ((j++))
            else
              first=0
            fi
          done
          if (( written )); then
            deny "aws s3 $op upload to S3" "Writing to S3 is reserved; downloads (s3:// → local) are allowed."
          fi
          ;;
        *) : ;;  # ls, presign, … → allow
      esac
    elif [[ "$svc" == logs && "$op" =~ ^(start|stop)-query$ ]]; then
      :  # Logs Insights: a query reads a log group, and stop-query ends one's own
    elif [[ "$op" =~ ^(create|delete|put|update|modify|terminate|run|start|stop|reboot|attach|detach|associate|disassociate|authorize|revoke|enable|disable|register|deregister|add|remove|set|reset|restore|copy|cancel|abort|purge|tag|untag|import|publish|send|invoke|execute|deploy|destroy|rotate|replace|promote|apply|change|move|write|batch-write|transact-write)(-|$) ]]; then
      deny "aws write/destructive: $svc $op" "Creating/modifying/deleting AWS resources is reserved."
    fi
  fi
}

# The parser's reading: a segment the shell would split, with a heredoc body no
# shell receives left out. Each record is "<nested>\037<words>\037<segment>",
# NUL-terminated; nested is 1 for a command inside another, 0 for a top-level
# segment with its `(`/`{` removed; <words> is the segment with its quoted text
# masked unless the command runs its text, and its redirections removed. It prints
# once it has read the whole command, so one that dies prints nothing, and the raw
# split below still decides.
word='(^|[^[:alnum:]_-])'
lib="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib"
parser_records() {
  CMD="$cmd" PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 - "$lib" <<'PY' 2>/dev/null
import os, sys
sys.path.insert(0, sys.argv[1])
from shell_segments import parse_heredocs, heredoc_runs, runs_its_text, runs_what_it_writes, mask_quoted, mask_values, segments, command_tokens, run_tokens, substitutions, without_redirects, bare, SHELLS, DEPTH

def leaves(cmd, nested, depth=0):
    if depth > DEPTH:
        return []
    out = []
    text, bodies = parse_heredocs(cmd)
    for prefix, body, quoted, rest in bodies:
        if heredoc_runs(prefix, rest, text):
            out += leaves(body, 1, depth + 1)
        if not quoted:
            for s in substitutions(body, quotes=False):
                out += leaves(s, 1, depth + 1)
    for s in substitutions(text):
        out += leaves(s, 1, depth + 1)
    for seg in segments(text):
        b = bare(seg)
        if b:
            toks = run_tokens(mask_values(b))
            if toks[:1] in (['gh'], ['aws']):
                words = ' '.join(t if t and not any(c.isspace() for c in t) else "''" for t in toks)
            else:
                keep = not command_tokens(b) or runs_its_text(b) or runs_what_it_writes(b, text)
                words = bare(without_redirects(b if keep else mask_quoted(b)))
            out.append((nested, words, b))
        toks = command_tokens(seg)
        if toks and os.path.basename(toks[0]) in SHELLS:
            for a in toks[1:]:
                if not a.startswith('-'):
                    out += leaves(a, 1, depth + 1)
    return out

for nested, words, seg in leaves(os.environ.get('CMD', ''), 0):
    sys.stdout.write(f'{nested}\037{words}\037{seg}\0')
PY
}

parsed=0
if [[ -x /usr/bin/python3 && -f "$lib/shell_segments.py" ]]; then
  if [[ $ansi_c -eq 1 || "$flat" =~ ${word}(gh|aws)([^[:alnum:]_-]|$) || ( "$flat" =~ ${word}git([^[:alnum:]_-]|$) && "$flat" =~ ${word}clean([^[:alnum:]_-]|$) ) ]]; then
    while IFS=$'\037' read -r -d '' nested_seg seg raw; do
      parsed=1
      [[ -z "${seg// /}" ]] && continue
      analyze_segment "$seg" "$raw"
    done < <(parser_records)
  else
    parsed=1
  fi
fi

# With no parser, or one that died: drop redirections first, since a word they
# leave reads as the command's own, then split on shell operators (&& || ; | &
# and newlines) with no idea of quotes, which errs toward denying.
nested_seg=0
if (( ! parsed )); then
  seglist=$(printf '%s' "$flat" | sed -E 's/[0-9]*&?[<>]+[&|]?[[:space:]]*[^[:space:];|&]*/ /g; s/\|\||&&|;|\||&/\n/g')
  while IFS= read -r seg; do
    [[ -z "${seg// /}" ]] && continue
    analyze_segment "$seg"
  done <<< "$seglist"
fi

reserved_verbs() {
  CMD="$cmd" PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 - "$lib" <<'PY' 2>/dev/null
import os, sys
sys.path.insert(0, sys.argv[1])
from shell_segments import parse_heredocs, heredoc_runs, segments, run_tokens, ssh_command, git_split, substitutions, unread_words, SHELLS, DEPTH

NPM_VALUE_OPTS = {'-C', '-w'}

def has_flag(args, name, letter):
    return any(a == name or (a.startswith('-') and not a.startswith('--') and letter in a[1:]) for a in args)

# npm reads `--<any config key> <value>`, so a word after a long option is either.
def npm_verb(args):
    k = 0
    while k < len(args):
        a = args[k]
        if not a.startswith('-'):
            return a
        if a in NPM_VALUE_OPTS or (a.startswith('--') and '=' not in a):
            if k + 1 < len(args) and args[k + 1] == 'publish':
                return 'publish'
            k += 2
            continue
        k += 1
    return ''

def reserved(cmd, depth=0):
    if depth > DEPTH:
        return []
    out = []
    text, bodies = parse_heredocs(cmd)
    for prefix, body, quoted, rest in bodies:
        if heredoc_runs(prefix, rest, text):
            out += reserved(body, depth + 1)
        if not quoted:
            for s in substitutions(body, quotes=False):
                out += reserved(s, depth + 1)
    for s in substitutions(text):
        out += reserved(s, depth + 1)
    for seg in segments(text):
        toks = run_tokens(seg)
        if not toks:
            named = unread_words(seg)
            if 'git' in named:
                out += ['git ' + v for v in ('push', 'tag') if v in named]
            if {'npm', 'publish'} <= named:
                out.append('npm publish')
            continue
        name, args = os.path.basename(toks[0]), toks[1:]
        if name == 'git':
            verb, _, k = git_split(args)
            rest = args[k + 1:]
            if verb in ('push', 'tag'):
                out.append('git ' + verb)
            elif verb == 'clean' and has_flag(rest, '--force', 'f') and not has_flag(rest, '--dry-run', 'n'):
                out.append('git clean')
        elif name == 'npm' and npm_verb(args) == 'publish':
            out.append('npm publish')
        elif name == 'ssh':
            out += reserved(ssh_command(args), depth + 1)
        elif name in SHELLS:
            for a in args:
                if not a.startswith('-'):
                    out += reserved(a, depth + 1)
    return out

print('\n'.join(reserved(os.environ.get('CMD', ''))))
PY
}

if [[ $ansi_c -eq 1 || ( "$flat" =~ ${word}(git|npm)([^[:alnum:]_-]|$) && "$flat" =~ ${word}(push|tag|clean|publish)([^[:alnum:]_-]|$) ) ]]; then
  found=
  if [[ -x /usr/bin/python3 && -f "$lib/shell_segments.py" ]]; then
    found=$(reserved_verbs)
  fi
  case "${found%%$'\n'*}" in
    'git push')
      deny "git push" "Pushing is reserved: pushed history cannot be taken back. Between two local repositories in a test, fetch from the other side: \`git -C <dst> fetch <src> <ref>:<ref>\`." ;;
    'git tag')
      deny "git tag" "Tags are reserved; list them with \`git for-each-ref refs/tags\`." ;;
    'git clean')
      deny "git clean force-delete of untracked files" \
           "Untracked files are not in git — no reflog, no history, no recovery." ;;
    'npm publish')
      deny "npm publish" "Publishing to the registry is reserved." ;;
  esac
fi

exit 0
