// How a Claude Code transcript's row reads as the user's turn.

// A message typed while the agent works is stored as an attachment, not a user
// row. Hand-backs can ride the same mode, so their envelopes stay out.
export const asHumanRow = row => {
  const a = row?.type === 'attachment' ? row.attachment : null;
  if (a?.type !== 'queued_command' || a.commandMode !== 'prompt' || typeof a.prompt !== 'string')
    return row;
  if (/^\s*<(?:agent-message|cross-session-message|task-notification)\b/.test(a.prompt)) return row;
  return {...row, type: 'user', queued: true, message: {role: 'user', content: a.prompt}};
};
