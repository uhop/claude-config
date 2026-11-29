#!/usr/bin/env node
// bg-shells.mjs — list background shells started in the current Claude Code
// session by walking the session's JSONL transcript. The "N shells" count in
// the Claude Code status line maps to `Bash(run_in_background: true)` calls
// from this session; their shell_ids are returned in the corresponding
// tool_result. This script enumerates them so the agent doesn't have to run
// `ps` (which won't find them — they live in the harness's registry).
//
// Background signal sources (in priority order):
//   1) `row.toolUseResult.backgroundTaskId` — modern Claude Code (≥ 2.1.x).
//      The shell-id is alphanumeric (`bc4hsi1fy`), not `bash_<n>`. The
//      tool_use input no longer carries `run_in_background` (the harness
//      strips it on persist).
//   2) `"Command running in background with ID: <id>"` in the result body —
//      same modern shape, text form.
//   3) `bash_<n>` token in the result body — legacy Claude Code.
//
// Completion: the harness writes a `<task-notification>` block naming the
// task id and its status (`completed`, `failed`, `killed`) — as a
// `queue-operation` row while a turn is running, or inside the user row that
// delivers it — so a shell with one is done whether or not the agent ever
// read it (2026-09-22). Kill detection accepts both `TaskStop(task_id|shell_id)`
// (modern) and `KillShell(shell_id)` (legacy). A shell with neither is `live`,
// and that is the only status a done-claim may not carry. `launched_this_turn`
// in the JSON says the shell started after the turn's own input, which the Stop
// hook leaves alone (claude-config D45).
//
// Usage:
//   bg-shells.mjs                       # list as text
//   bg-shells.mjs --json                # JSON output
//   bg-shells.mjs --live                # only shells with no completion and no stop
//   bg-shells.mjs --session=<path>      # override session JSONL path
//   bg-shells.mjs --all-sessions        # walk every session in the cwd's project dir
//                                       # (use when the current session split or
//                                       # a previous session left strays)

import {readdirSync, readFileSync, statSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

if (!import.meta.main)
  throw new Error(
    'bg-shells.mjs is a CLI entry point, not a module — run it, do not import it (importing executes it). To check it loads, use `node --check`.'
  );

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  for (const a of args) {
    if (a === name) return true;
    if (a.startsWith(name + '=')) return a.slice(name.length + 1);
  }
  return fallback;
};

const SESSION_OVERRIDE = opt('--session', null);
const AS_JSON = opt('--json', false) === true;
const LIVE_ONLY = opt('--live', false) === true;
const ALL_SESSIONS = opt('--all-sessions', false) === true;

const NOTIFICATION_RE = /<task-notification>([\s\S]*?)<\/task-notification>/g;
const TASK_ID_RE = /<task-id>([A-Za-z0-9_-]+)<\/task-id>/;
const STATUS_RE = /<status>([a-z_-]+)<\/status>/;
const SUMMARY_RE = /<summary>([^<]*)<\/summary>/;
const EXIT_RE = /\(exit code (-?\d+)\)/;
const STOP_FEEDBACK_RE = /^\s*Stop hook feedback/;

const rowText = row => {
  const c = row.message?.content;
  if (typeof c === 'string') return c;
  return Array.isArray(c) ? c.map(b => b?.text ?? '').join('\n') : '';
};

const cwdToProjectDir = cwd => cwd.replace(/\//g, '-');

const findSessionFiles = () => {
  if (SESSION_OVERRIDE) return [SESSION_OVERRIDE];
  const root = join(homedir(), '.claude', 'projects');
  const cwdHash = cwdToProjectDir(process.cwd());
  let dir = join(root, cwdHash);
  let entries;
  try {
    entries = readdirSync(dir, {withFileTypes: true});
  } catch {
    // Fallback: pick newest .jsonl across ALL project dirs (when launched
    // from a path Claude Code hashed differently).
    let projects;
    try {
      projects = readdirSync(root);
    } catch {
      return [];
    }
    let bestDir = null;
    let bestMtime = 0;
    for (const p of projects) {
      const full = join(root, p);
      try {
        const es = readdirSync(full, {withFileTypes: true});
        for (const e of es) {
          if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
          const fp = join(full, e.name);
          const stat = statSync(fp);
          if (stat.mtimeMs > bestMtime) {
            bestMtime = stat.mtimeMs;
            bestDir = full;
          }
        }
      } catch {
        continue;
      }
    }
    if (!bestDir) return [];
    dir = bestDir;
    entries = readdirSync(dir, {withFileTypes: true});
  }
  const jsonl = entries
    .filter(e => e.isFile() && e.name.endsWith('.jsonl'))
    .map(e => ({path: join(dir, e.name), mtime: statSync(join(dir, e.name)).mtimeMs}))
    .sort((a, b) => b.mtime - a.mtime);
  if (jsonl.length === 0) return [];
  return ALL_SESSIONS ? jsonl.map(j => j.path) : [jsonl[0].path];
};

const sessionPaths = findSessionFiles();
if (sessionPaths.length === 0) {
  console.error('No session transcript found.');
  process.exit(1);
}

const shellsBySession = [];

for (const sessionPath of sessionPaths) {
  const content = readFileSync(sessionPath, 'utf8');
  const killedIds = new Set();
  // task id → {status, exit, summary} from the harness's completion block.
  const notified = new Map();
  // tool_use_id → tentative bash entry. Every Bash tool_use lands here; only
  // entries that pick up a shell_id (from the corresponding tool_result) are
  // confirmed as background and emitted.
  const bashByUseId = new Map();
  // The row of the input that started the current turn: a person's or a wake-up's.
  let turnStart = -1;

  for (const [lineNo, line] of content.split(/\r?\n/).entries()) {
    if (!line) continue;

    // The notification is read off the raw line: it appears in rows of more
    // than one type (queue-operation, user), and the tags survive JSON
    // escaping untouched.
    if (line.includes('<task-notification>')) {
      for (const m of line.matchAll(NOTIFICATION_RE)) {
        const block = m[1];
        const id = TASK_ID_RE.exec(block)?.[1];
        if (!id) continue;
        const summary = (SUMMARY_RE.exec(block)?.[1] ?? '').replace(/\\"/g, '"');
        notified.set(id, {
          status: STATUS_RE.exec(block)?.[1] ?? 'completed',
          exit: EXIT_RE.exec(summary)?.[1] ?? null,
          summary
        });
      }
    }

    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }

    // Assistant rows carry tool_use entries.
    if (row.type === 'assistant' && Array.isArray(row.message?.content)) {
      for (const b of row.message.content) {
        if (b?.type !== 'tool_use') continue;
        if (b.name === 'Bash' || b.name === 'Agent' || b.name === 'Task') {
          bashByUseId.set(b.id, {
            tool_use_id: b.id,
            kind: b.name === 'Bash' ? 'shell' : 'agent',
            command: b.input?.command ?? '',
            description: b.input?.description ?? '',
            agent_type: b.name === 'Bash' ? null : (b.input?.subagent_type ?? null),
            started_iso: row.timestamp ?? null,
            line: lineNo,
            shell_id: null
          });
        } else if (
          (b.name === 'TaskStop' || b.name === 'KillShell') &&
          (b.input?.task_id || b.input?.shell_id)
        ) {
          killedIds.add(b.input.task_id ?? b.input.shell_id);
        }
      }
      continue;
    }

    // User rows carry tool_results. Two signals identify background:
    //   1) Modern: `row.toolUseResult.backgroundTaskId` (sibling of `message`).
    //   2) Legacy: the result body text contains "Command running in
    //      background with ID: <id>" or a bare `bash_<n>` token.
    if (row.type !== 'user') continue;
    const blocks = Array.isArray(row.message?.content) ? row.message.content : [];
    const trBlock = blocks.find(b => b?.type === 'tool_result' && b.tool_use_id);
    if (!trBlock) {
      if (!row.isMeta && !STOP_FEEDBACK_RE.test(rowText(row))) turnStart = lineNo;
      continue;
    }
    const entry = bashByUseId.get(trBlock.tool_use_id);
    if (!entry) continue;

    // An async agent's result names its id; its notification and TaskStop use the same id
    // (reflect 2026-11-11, M1).
    if (entry.kind === 'agent') {
      const text =
        typeof trBlock.content === 'string'
          ? trBlock.content
          : Array.isArray(trBlock.content)
            ? trBlock.content.map(s => s?.text ?? '').join('\n')
            : '';
      const id = /^Async agent launched/.test(text)
        ? /agentId:\s*([A-Za-z0-9_-]+)/.exec(text)?.[1]
        : null;
      if (id) entry.shell_id = id;
      continue;
    }

    const bgId = row.toolUseResult?.backgroundTaskId;
    if (bgId) {
      entry.shell_id = bgId;
      continue;
    }

    // Legacy fallback: only when `toolUseResult` is absent ENTIRELY. On
    // modern data toolUseResult is always present, and the lack of
    // `backgroundTaskId` means the call was foreground — falling back to
    // text-pattern matching here is a false-positive trap (any fg bash
    // output that mentions a bash_<n> token or the "Command running in
    // background" string would otherwise get misclassified as bg).
    if (row.toolUseResult) continue;

    const body =
      typeof trBlock.content === 'string'
        ? trBlock.content
        : Array.isArray(trBlock.content)
          ? trBlock.content.map(s => s?.text ?? '').join('\n')
          : '';
    // Anchored to start of body — the harness emits this line first when
    // backgrounding. Embedded matches risk misclassifying a foreground call
    // whose output happens to mention a shell-id-shaped token.
    const m = /^Command running in background with ID:\s*([A-Za-z0-9_-]+)/.exec(body);
    if (m) entry.shell_id = m[1];
  }

  let shells = [...bashByUseId.values()].filter(e => e.shell_id);
  for (const sh of shells) {
    sh.launched_this_turn = sh.line > turnStart;
    const note = notified.get(sh.shell_id);
    if (killedIds.has(sh.shell_id)) {
      sh.status = 'killed';
      sh.live = false;
    } else if (note) {
      sh.status = `done (${note.status}${note.exit === null ? '' : `, exit ${note.exit}`})`;
      sh.live = false;
      sh.summary = note.summary;
    } else {
      sh.status = 'live (no completion notification and no stop in the transcript)';
      sh.live = true;
    }
  }
  if (LIVE_ONLY) shells = shells.filter(sh => sh.live);

  shellsBySession.push({session: sessionPath, shells});
}

if (AS_JSON) {
  console.log(JSON.stringify(shellsBySession, null, 2));
} else {
  for (const {session, shells} of shellsBySession) {
    console.log(`Session: ${session}`);
    if (shells.length === 0) {
      console.log(
        LIVE_ONLY
          ? '  No live background shells.\n'
          : '  No background shells found in this transcript.\n'
      );
      continue;
    }
    const live = shells.filter(sh => sh.live).length;
    console.log(`  Found ${shells.length} background shell(s) or agent(s), ${live} live:\n`);
    for (const sh of shells) {
      const cmd = sh.command.replace(/\s+/g, ' ');
      const cmdPreview = cmd.length > 120 ? cmd.slice(0, 119) + '…' : cmd;
      console.log(`  - shell_id: ${sh.shell_id ?? '(not captured)'}    status: ${sh.status}`);
      if (sh.started_iso) console.log(`    started:  ${sh.started_iso}`);
      if (sh.description) console.log(`    desc:     ${sh.description}`);
      console.log(`    cmd:      ${cmdPreview}`);
      console.log();
    }
  }
  console.log(
    'Peek: Read the output file the launch result named (…/tasks/<id>.output). Stop: TaskStop(task_id).'
  );
}
