#!/usr/bin/env bash
# SessionStart: drops the dotfiles' aliases that ask before they act (`cp -i`, `mv -i`, `ln -i`,
# `rm -I`) from the Bash tool's shell, where nobody can answer. Claude Code runs the file that
# CLAUDE_ENV_FILE names before each Bash command, after the aliases it took from ~/.bashrc.
# A person's own terminal keeps them.

[[ -n ${CLAUDE_ENV_FILE:-} ]] || exit 0
line='unalias cp mv ln rm 2>/dev/null || true'
command grep -qxF -- "$line" "$CLAUDE_ENV_FILE" 2>/dev/null ||
  { printf '%s\n' "$line" >>"$CLAUDE_ENV_FILE"; } 2>/dev/null
exit 0
