// Which calls failed: each tool's error rate, the errors that recur, and how the next try went.

const READ = 2000;
const NAMED = 160;

const ANSI = /\x1b\[[\d;]*[A-Za-z]/g;
const TOKEN = /[^\s'"`()<>[\]{},;:=]+/g;
// Rooted, two levels deep, or ending on a file's name; `and/or` is none of these.
const PATH = /^(?:~|\.{1,2})?\/.|\/.*\/|\/[^/]*\.\w+$/;
const ID = /\b[\da-f]{8,}(?:-[\da-f]{4,})*\b/gi;
const NUMBER = /\b(Exit code \d+)|\d+/g;
// A leading object on one line or pretty-printed: the harness can add its advice after it.
const JSON_BODY = /^\{(?:.*\}$|[\s\S]*?^\})/m;
// What the harness answers in place of a result it saved to a file.
const TOO_LARGE = /^\s*(?:<persisted-output>|Error: result [^\n]*Output has been saved to )/;

/** One server under one name, however it was added: a plugin's is mcp__plugin_<plugin>_<server>__<tool>. */
export const toolName = name => name.replace(/^mcp__plugin_[^_]+_/, 'mcp__');

const jsonError = text => {
  if (!text.startsWith('{')) return null;
  let body;
  try {
    body = JSON.parse(text.match(JSON_BODY)?.[0] ?? text);
  } catch {
    return null;
  }
  const message = body.error?.message ?? body.error ?? body.message;
  if (typeof message !== 'string') return null;
  return typeof body.code === 'string' ? body.code + ': ' + message : message;
};

/** An error's text without what differs from one case to the next: paths, ids, and numbers. */
export const errorName = text =>
  (jsonError(text.trim()) ?? text)
    .slice(0, READ)
    .replace(ANSI, '')
    .replace(/<\/?tool_use_error>/g, '')
    .replace(TOKEN, token => (PATH.test(token) ? '(path)' : token))
    .replace(ID, '(id)')
    .replace(NUMBER, (_, exit) => exit ?? '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAMED) || '(no text)';

// A call sent in the failed call's own message was no answer to the failure, so the next try is in a
// later message.
const nextTries = calls => {
  const tries = new Array(calls.length);
  const ahead = new Map(); // tool → the nearest message that calls it, how its first call went, and the try past it
  for (let i = calls.length - 1; i >= 0; --i) {
    const {tool, message, failed} = calls[i];
    const own = failed ? 'nextFailed' : 'nextWorked';
    const near = ahead.get(tool);
    const past = near?.message === message ? near.past : (near?.own ?? 'noNext');
    tries[i] = past;
    ahead.set(tool, {message, own, past});
  }
  return tries;
};

const entryOf = (table, key, fields) => {
  let entry = table.get(key);
  if (!entry) {
    entry = {...fields, nextWorked: 0, nextFailed: 0, noNext: 0};
    table.set(key, entry);
  }
  return entry;
};

export const newErrors = tools => ({
  tools: toolName(tools),
  transcripts: 0,
  seen: new Set(),
  byTool: new Map(),
  byError: new Map()
});

/** Adds one transcript's calls, as callsOf gives them. A call already counted from another file is skipped. */
export const addErrors = (state, file, calls, since = 0) => {
  const answered = calls
    .filter(call => call.answered)
    .map(call => ({...call, tool: toolName(call.tool)}))
    .filter(call => call.tool.startsWith(state.tools));
  const tries = nextTries(answered);
  const inputs = new Set();
  let counted = false;

  answered.forEach((call, i) => {
    const sent = call.tool + '\t' + call.inputText;
    const repeated = inputs.has(sent);
    inputs.add(sent);
    if (state.seen.has(call.id) || call.at < since) return;
    state.seen.add(call.id);
    counted = true;

    const {tool} = call;
    const own = entryOf(state.byTool, tool, {
      name: tool,
      calls: 0,
      errors: 0,
      tooLarge: 0,
      repeats: 0
    });
    ++own.calls;
    if (repeated) ++own.repeats;
    if (TOO_LARGE.test(call.result)) ++own.tooLarge;
    if (!call.failed) return;

    ++own.errors;
    ++own[tries[i]];
    const error = errorName(call.result);
    const kind = entryOf(state.byError, tool + '\t' + error, {
      tool,
      error,
      count: 0,
      fileSet: new Set(),
      sent: [],
      at: -Infinity
    });
    ++kind.count;
    ++kind[tries[i]];
    kind.fileSet.add(file);
    if (call.at > kind.at) {
      kind.at = call.at;
      kind.sent = Object.keys(call.input);
    }
  });
  if (counted) ++state.transcripts;
};

/** What was counted: the tools by errors, and the errors seen more than once by count. */
export const errorsReport = (state, top) => {
  const tools = [...state.byTool.values()];
  const kinds = [...state.byError.values()];
  const recurring = kinds.filter(kind => kind.count > 1);
  return {
    tools: state.tools,
    transcripts: state.transcripts,
    calls: tools.reduce((sum, tool) => sum + tool.calls, 0),
    errors: tools.reduce((sum, tool) => sum + tool.errors, 0),
    kinds: kinds.length,
    once: kinds.length - recurring.length,
    byTool: tools
      .sort((a, b) => b.errors - a.errors || b.tooLarge - a.tooLarge || b.calls - a.calls)
      .slice(0, top),
    recurring: recurring
      .sort((a, b) => b.count - a.count || b.at - a.at)
      .slice(0, top)
      .map(({fileSet, at, ...kind}) => ({
        ...kind,
        transcripts: fileSet.size,
        last: Number.isFinite(at) ? new Date(at).toISOString().slice(0, 10) : null
      }))
  };
};

const percent = (part, whole) => (whole === 0 ? '—' : `${((100 * part) / whole).toFixed(1)}%`);
const row = cells => `| ${cells.join(' | ')} |`;

export const errorsMarkdown = report => {
  const {calls, errors, transcripts, kinds, once} = report;
  return [
    `# Tool errors, ${report.tools ? `\`${report.tools}\`` : 'all tools'}`,
    '',
    `${calls} calls in ${transcripts} transcripts, ${errors} of them errors (${percent(errors, calls)}).`,
    'The next try is the next message that calls the same tool, whatever its input, so "worked" bounds recovery from above.',
    '',
    '| Tool | Calls | Errors | Rate | Next worked | Next failed | No next | Too large | Repeats |',
    '| ---- | ----- | ------ | ---- | ----------- | ----------- | ------- | --------- | ------- |',
    ...report.byTool.map(t =>
      row([
        t.name,
        t.calls,
        t.errors,
        percent(t.errors, t.calls),
        t.nextWorked,
        t.nextFailed,
        t.noNext,
        t.tooLarge,
        t.repeats
      ])
    ),
    '',
    '## Errors that recur',
    '',
    `${kinds} kinds of error, ${once} of them seen once.`,
    '',
    '| Count | Transcripts | Tool | Error | Fields sent | Next worked | Last |',
    '| ----- | ----------- | ---- | ----- | ----------- | ----------- | ---- |',
    ...report.recurring.map(e =>
      row([
        e.count,
        e.transcripts,
        e.tool,
        e.error.replaceAll('|', '\\|'),
        e.sent.join(', '),
        `${e.nextWorked} of ${e.count}`,
        e.last ?? ''
      ])
    )
  ].join('\n');
};
