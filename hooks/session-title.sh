#!/usr/bin/env bash
# SessionStart: titles a session after its folder. Claude Code writes a title from the first prompt
# only for a session with none, and that title replaces the name other sessions message it by,
# `<folder>-<xx>`. A name the person gave stays.
#
# FAILS OPEN, silently: no jq or an unreadable input sets no title.

command -v jq >/dev/null || exit 0
jq -c '
  ((.cwd // "") | split("/") | map(select(. != "")) | last) as $folder
  | select((.session_title // "") == "" and $folder != null)
  | {hookSpecificOutput: {hookEventName: "SessionStart", sessionTitle: $folder}}
' 2>/dev/null
exit 0
