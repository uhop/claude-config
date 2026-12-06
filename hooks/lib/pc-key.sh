# shellcheck shell=bash
# The person's Program Clerk key, read as the plugin's connectionOf reads it: the key file first,
# which the plugin renews weekly, then PROGRAM_CLERK_KEY, whose copy a renewal leaves behind.
#
# Usage: key=$(pc_key)   prints the key, or nothing when neither holds one.

pc_key() {
  local file=${XDG_STATE_HOME:-$HOME/.local/state}/program-clerk/key key=''
  [[ -r $file ]] && { read -r key <"$file" || true; }
  printf '%s' "${key:-${PROGRAM_CLERK_KEY:-}}"
}
