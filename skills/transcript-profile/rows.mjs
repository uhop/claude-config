// How a Claude Code transcript's row reads as the user's turn.

// A headless `claude -p` run writes a transcript whose "user" turns are a launcher's prompt. Every row
// of one carries this entrypoint; a row with none is read as a person's.
export const AUTOMATED_ENTRYPOINTS = new Set(['sdk-cli']);
export const isAutomatedEntrypoint = entrypoint =>
  typeof entrypoint === 'string' && AUTOMATED_ENTRYPOINTS.has(entrypoint);

export const isHumanUserRow = row =>
  row?.type === 'user' && !(typeof row.origin?.kind === 'string' && row.origin.kind !== 'human');

// A message typed while the agent works is stored as an attachment, not a user
// row. Hand-backs can ride the same mode, so their envelopes stay out.
export const asHumanRow = row => {
  const a = row?.type === 'attachment' ? row.attachment : null;
  if (a?.type !== 'queued_command' || a.commandMode !== 'prompt' || typeof a.prompt !== 'string')
    return row;
  if (/^\s*<(?:agent-message|cross-session-message|task-notification)\b/.test(a.prompt)) return row;
  return {...row, type: 'user', queued: true, message: {role: 'user', content: a.prompt}};
};

// A row's text without what the harness put in it. A slash command keeps its command line,
// `/name args`, and loses the skill text the harness appends.
export const stripSyntheticBlocks = s => {
  const command = s.match(/<command-name>([\s\S]*?)<\/command-name>/)?.[1].trim();
  const commandArgs = s.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1].trim();
  const text = stripMachineText(s);
  if (text) return text;
  return command ? [command, commandArgs].filter(Boolean).join(' ') : '';
};

const stripMachineText = s =>
  s
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<local-command-stdout>[\s\S]*?<\/local-command-stdout>/g, '')
    .replace(/<local-command-stderr>[\s\S]*?<\/local-command-stderr>/g, '')
    .replace(/<command-message>[\s\S]*?<\/command-message>/g, '')
    .replace(/<command-name>[\s\S]*?<\/command-name>/g, '')
    .replace(/<command-args>[\s\S]*?<\/command-args>/g, '')
    .replace(/<task-notification>[\s\S]*?<\/task-notification>/g, '')
    // Another session's message, or a background sub-agent's hand-back in a transcript without `origin`.
    .replace(
      /Another Claude session sent a message:\s*<(?:cross-session-message|agent-message)[\s\S]*/g,
      ''
    )
    // A compaction's summary, which the agent wrote.
    .replace(/^\s*This session is being continued from a previous conversation[\s\S]*/, '')
    // The skill text after a slash command.
    .replace(/^\s*Base directory for this skill:[\s\S]*/m, '')
    .trim();
