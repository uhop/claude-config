#!/usr/bin/env node
// /reflect scanner — walks Claude Code session transcripts under
// ~/.claude/projects/**/*.jsonl and emits candidate workflow-improvement
// signals (corrections, confirmations, stuck loops, repeated failures,
// surprises) for the agent to dedupe + route via SKILL.md.
//
// Detection is structural / regex-based; semantic judgment is the agent's
// job downstream. Better to surface a noisy candidate than to silently drop
// a real signal.
//
// Usage:
//   reflect.mjs                              # default --since=last-run (falls back to 7d)
//   reflect.mjs --since=24h|7d|14d|YYYY-MM-DD
//   reflect.mjs --project=NAME               # filter by project dir basename
//   reflect.mjs --out="$WORK/scan.json"     # write JSON to file (also stdout); $WORK from mktemp -d
//   reflect.mjs --include-sidechain          # include sub-agent transcripts (<session>/subagents/agent-*.jsonl); gate_gaps reads them either way
//   reflect.mjs --include-automated          # analyze headless `claude -p` transcripts (sdk-cli) too; gate_gaps reads them either way
//   reflect.mjs --max-excerpt-chars N        # cap each excerpt (default 800)

import {
  readdirSync,
  readFileSync,
  writeFileSync,
  statSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  closeSync
} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {dirname, join} from 'node:path';
import {homedir} from 'node:os';
import {createHash} from 'node:crypto';
import {
  correlateSession,
  projectDirForRepo,
  releaseClusters,
  repositoryReleases
} from '../process-review/git-correlate.mjs';
import {
  answerOf,
  asHumanRow,
  classifyUserTurn,
  stripSyntheticBlocks,
  errorSignature,
  promptOf,
  isSuppressed,
  isAutomatedEntrypoint,
  firstLine,
  parseSideNote,
  windowShortfallDays
} from './reflect-lib.mjs';

if (!import.meta.main)
  throw new Error(
    'reflect.mjs is a CLI entry point, not a module — run it, do not import it (importing executes it). To check it loads, use `node --check`.'
  );

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  for (const a of args) {
    if (a === name) return true;
    if (a.startsWith(name + '=')) return a.slice(name.length + 1);
  }
  return fallback;
};

const SINCE = opt('--since', 'last-run');
const PROJECT_FILTER = opt('--project', null);
const OUT_PATH = opt('--out', null);
const INCLUDE_SIDECHAIN = opt('--include-sidechain', false) === true;
const INCLUDE_AUTOMATED = opt('--include-automated', false) === true;
const MAX_EXCERPT = Number(opt('--max-excerpt-chars', '800'));

const STATE_FILE = join(homedir(), '.cache', 'reflect', 'last-run.json');

const resolveWindowStart = since => {
  if (since === 'last-run') {
    if (existsSync(STATE_FILE)) {
      try {
        const s = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
        // Guard against a corrupt (far-future) cached value — e.g. a 19-digit
        // <seconds><nanoseconds> blob from a bad `date +%s%3N` write. Allow up
        // to a day of clock skew, else fall through to the 7d default rather
        // than computing a future window that scans nothing.
        if (typeof s.last_run_ms === 'number' && s.last_run_ms <= Date.now() + 86400e3) {
          return s.last_run_ms;
        }
      } catch {}
    }
    return Date.now() - 7 * 86400 * 1000;
  }
  const m = since.match(/^(\d+)([hdw])$/);
  if (m) {
    const n = Number(m[1]);
    const unit = m[2];
    const ms = unit === 'h' ? n * 3600e3 : unit === 'd' ? n * 86400e3 : n * 7 * 86400e3;
    return Date.now() - ms;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(since)) {
    return Date.parse(since + 'T00:00:00Z');
  }
  throw new Error(`unrecognized --since value: ${since}`);
};

const windowStartMs = resolveWindowStart(SINCE);

// Previous report ref for this host, written into the cache by
// reflect-state.mjs step 9. Surfaced as `prior_report` so the carried-forward
// resolution step cannot be skipped by omission — a deferral noted only in a
// report body is write-only (2026-08-09: two deferrals checked two months
// later — one silently dropped, one accidentally re-derived seven weeks late).
const priorReport = (() => {
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8')).report ?? null;
  } catch {
    return null;
  }
})();

// The pattern library, the per-turn classifier, the failure-suppression list
// and the text helpers live in ./reflect-lib.mjs (pure, pinned by
// reflect.test.mjs). This file is the walk, the passes and the output.

// --- Transcript walking -------------------------------------------------

const ROOT = join(homedir(), '.claude', 'projects');

const collectTranscripts = () => {
  const out = [];
  let projects;
  try {
    projects = readdirSync(ROOT);
  } catch {
    return out;
  }
  for (const projectDir of projects) {
    if (PROJECT_FILTER && !projectDir.includes(PROJECT_FILTER)) continue;
    const projectPath = join(ROOT, projectDir);
    let entries;
    try {
      entries = readdirSync(projectPath);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.endsWith('.jsonl')) continue;
      const fp = join(projectPath, entry);
      const stat = statSync(fp);
      if (stat.mtimeMs < windowStartMs) continue;
      out.push({
        path: fp,
        project: projectDir,
        session_id: entry.replace(/\.jsonl$/, ''),
        mtime: stat.mtimeMs
      });
    }
    // Sub-agent transcripts live in <session>/subagents/agent-*.jsonl (rows
    // still carry isSidechain: true, agentId, and the parent sessionId). No
    // top-level transcript carried a sidechain row in the 30 days to
    // 2026-09-05 (400 agent files did), so without this walk
    // --include-sidechain included nothing. Without the flag the walk still
    // runs, for the gate-gap watcher alone (8w).
    for (const entry of entries) {
      const dir = join(projectPath, entry, 'subagents');
      let agents;
      try {
        agents = readdirSync(dir);
      } catch {
        continue;
      }
      for (const agent of agents) {
        if (!agent.endsWith('.jsonl')) continue;
        const fp = join(dir, agent);
        const stat = statSync(fp);
        if (stat.mtimeMs < windowStartMs) continue;
        out.push({
          path: fp,
          project: projectDir,
          session_id: `${entry}/${agent.replace(/\.jsonl$/, '')}`,
          mtime: stat.mtimeMs,
          watchOnly: !INCLUDE_SIDECHAIN
        });
      }
    }
  }
  return out;
};

const transcripts = collectTranscripts();

// A transcript whose mtime is within LIVE_WINDOW of the scan is still being
// written — its tail is not yet on disk, so analyzing it silently under-reports
// (silent-empty-result-ambiguity, producer side). Skip + surface it loudly so a
// missed live session can't read as a genuinely quiet window.
const scanMs = Date.now();
const LIVE_WINDOW_MS = Number(opt('--live-window-secs', '120')) * 1000;
const liveSessions = [];
// Floor for state_watermark_iso: the next run's window must start at or before
// the earliest row of any session we skipped, or those rows land before
// windowStartMs and get dropped at the row filter below — a skipped session
// silently becoming an unreachable one.
const liveFloorsMs = [];
let earliestRowMs = null;

// First user/assistant row timestamp, read from the head of the file rather
// than the whole transcript (these run to tens of MB). null when undetermined.
const firstRowMs = fp => {
  let fd;
  try {
    fd = openSync(fp, 'r');
    const buf = Buffer.alloc(65536);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const lines = buf.subarray(0, n).toString('utf8').split(/\r?\n/);
    if (n === buf.length) lines.pop(); // last line may be truncated mid-JSON
    for (const line of lines) {
      if (!line) continue;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      if (row.type !== 'user' && row.type !== 'assistant') continue;
      if (row.timestamp) return Date.parse(row.timestamp);
    }
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  return null;
};

// Flatten a row into:
//   - `userText`: user-authored prose only (string content or text blocks),
//     with synthetic blocks stripped. Empty for pure tool_result rows.
//   - `toolResultText`: all tool_result bodies, used for excerpt context.
//   - `errorResults`: [{id, text}] for tool_results with is_error=true, and
//     for a command that hung at a prompt, whose text is the prompt; used to
//     compute per-error signatures (don't mix with success bodies).
//   - hasToolUse / toolNames / toolInputs: structural.
const flatten = row => {
  const out = {
    userText: '',
    toolResultText: '',
    errorResults: [],
    hasToolUse: false,
    toolNames: [],
    toolInputs: [],
    toolUseIds: []
  };
  const content = row.message?.content;
  if (typeof content === 'string') {
    out.userText = stripSyntheticBlocks(content);
    return out;
  }
  if (!Array.isArray(content)) return out;
  const extractBody = block => {
    if (typeof block.content === 'string') return block.content;
    if (Array.isArray(block.content)) {
      return block.content
        .filter(s => s?.type === 'text' && typeof s.text === 'string')
        .map(s => s.text)
        .join('\n');
    }
    return '';
  };
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      const cleaned = stripSyntheticBlocks(block.text);
      if (cleaned.length > 0) out.userText += (out.userText ? '\n' : '') + cleaned;
    } else if (block.type === 'tool_use') {
      // Push name / input / id together so the three arrays stay index-aligned
      // — Pass 2's stuck-loop gate reads toolUseIds[j] alongside toolInputs[j].
      out.hasToolUse = true;
      out.toolNames.push(block.name ?? '(unknown)');
      out.toolInputs.push(block.input ?? {});
      out.toolUseIds.push(block.id ?? null);
    } else if (block.type === 'tool_result') {
      const body = extractBody(block);
      if (body) out.toolResultText += (out.toolResultText ? '\n' : '') + body;
      const prompt = promptOf(body);
      if (block.is_error === true || prompt) {
        out.errorResults.push({id: block.tool_use_id, text: prompt || body});
      }
    }
  }
  return out;
};

// Build an excerpt from a list of events, capped at MAX_EXCERPT chars.
// Shows whatever's most informative per event: user text, assistant text +
// tool use, or tool result preview.
const buildExcerpt = events => {
  const parts = [];
  for (const e of events) {
    // A user-role row with no typed text is a tool_result carrier — label it
    // honestly, or excerpt readers attribute tool output to the user (the
    // 2026-07-27 misdiagnosis blamed three signals on `USER:`-rendered rows).
    const prefix = e.role !== 'user' ? 'ASSISTANT' : e.userText ? 'USER' : 'TOOL_RESULT';
    let body = e.userText || e.toolResultText || '';
    if (e.toolNames?.length) body = `[tool_use ${e.toolNames.join(',')}] ` + body;
    if (e.hasToolResultError) body = `[tool_result ERROR] ` + body;
    parts.push(`${prefix}: ${body.replace(/\s+/g, ' ').trim()}`);
  }
  let s = parts.join('\n');
  if (s.length > MAX_EXCERPT) s = s.slice(0, MAX_EXCERPT - 1) + '…';
  return s;
};

// Fingerprint of a tool_use input: sha1 over the full stringify, not a
// truncated prefix. The old 200-char prefix collided distinct calls that
// shared a long preamble — e.g. three `cat > /tmp/foo.md <<'EOF'` heredocs
// with different bodies hashed to one fingerprint, manufacturing a fake
// stuck loop. Hashing the whole input kills that class.
const inputFingerprint = input => {
  try {
    return createHash('sha1').update(JSON.stringify(input)).digest('hex');
  } catch {
    return '';
  }
};

// Human time beside every epoch: a report names a moment by its ISO time and
// its session's subject, never by `ts=` (reports/2026-09-15, the
// evidence coordinates item); the epoch stays for the transcript lookup.
const iso = ms => (ms == null ? null : new Date(ms).toISOString());

// --- Detection ----------------------------------------------------------

const signals = {
  corrections: [],
  confirmations: [],
  stuck_loops: [],
  repeated_failures: [],
  surprises: [],
  multi_release: [],
  release_alerts: [],
  side_notes: [],
  gate_gaps: [],
  hook_firings: []
};

// Every Bash command in the window, for the gate-gap watcher after the loop (8w). It reads
// the sub-agent and headless sessions the flags leave out of the other passes, since the
// gates read their commands too.
const bashCommands = [];
const bashCommandsOf = row =>
  row.type === 'assistant' && Array.isArray(row.message?.content)
    ? row.message.content
        .filter(
          b => b?.type === 'tool_use' && b.name === 'Bash' && typeof b.input?.command === 'string'
        )
        .map(b => b.input.command)
    : [];

// Per-session git correlation (Pass 4), reported alongside the signals so a
// reader can see which sessions produced commits and which were talk only.
const sessionGit = [];

// Every analyzed session's releases, clustered per package after the loop.
const windowReleases = [];

// Headless transcripts (entrypoint sdk-cli) are listed, not analyzed, unless
// --include-automated: their "user" turns are a launcher's prompt, and Pass 4
// would attribute the launcher's commits to them (reports/2026-08-30 P4).
const automatedSessions = [];

// Every human-authored turn of every analyzed session, by first line — the
// agent's reading pass (see reflect-lib.mjs § User-turn listing).
const userTurns = [];

// Repeated-failure detection works across sessions: aggregate (toolName, errorSig) → count
const failureBuckets = new Map();
const failureExamples = new Map();
// Distinct sessions per bucket: `occurrences` aggregates across the window,
// and "4 occurrences" read as an over-count on 2026-09-11 when it was one
// failure in each of four sessions under different project directories.
const failureSessions = new Map();

let sessionsAnalyzed = 0;

for (const t of transcripts) {
  if (scanMs - t.mtime < LIVE_WINDOW_MS) {
    const firstMs = firstRowMs(t.path);
    liveSessions.push({
      project: t.project,
      session_id: t.session_id,
      path: t.path,
      mtime_iso: new Date(t.mtime).toISOString(),
      age_seconds: Math.round((scanMs - t.mtime) / 1000),
      first_row_iso: firstMs === null ? null : new Date(firstMs).toISOString()
    });
    // undetermined first row → don't advance at all for this session
    liveFloorsMs.push(firstMs === null ? windowStartMs : firstMs);
    continue;
  }
  let content;
  try {
    content = readFileSync(t.path, 'utf8');
  } catch {
    continue;
  }

  const events = [];
  // toolUseIdsByEvent[i] = list of {id, name} emitted by event i so we can
  // map tool_result_id → tool name regardless of how they're interleaved.
  // id → {name, batch}. `batch` is the logical turn that emitted the tool_use
  // (see turnSeq below), so Pass 3 can tell parallel calls from one turn apart
  // from sequential retries across turns.
  const toolUseRegistry = new Map();
  let turnSeq = 0;
  let entrypoint = null;
  for (const line of content.split(/\r?\n/)) {
    if (line.length === 0) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    row = asHumanRow(row);
    const ts = row.timestamp ? Date.parse(row.timestamp) : null;
    const inWindow = !ts || ts >= windowStartMs;
    if (inWindow) {
      for (const command of bashCommandsOf(row))
        bashCommands.push({project: t.project, session_id: t.session_id, ts, command});
    }
    if (t.watchOnly) continue;
    if (!INCLUDE_SIDECHAIN && row.isSidechain === true) continue;
    if (row.type !== 'user' && row.type !== 'assistant') continue;
    // A user row whose `origin.kind` is not `human` is harness traffic — a
    // sub-agent hand-back (`peer`) or a task notification — never the user,
    // whatever its text says (2026-09-15, reports/2026-09-15 P2: 13
    // hand-backs scored as corrections). Rows without `origin` (tool results,
    // `<bash-input>` echoes, local slash commands) fall through to the text
    // stripper.
    if (row.type === 'user' && typeof row.origin?.kind === 'string' && row.origin.kind !== 'human')
      continue;
    if (entrypoint === null && row.type === 'user' && typeof row.entrypoint === 'string') {
      entrypoint = row.entrypoint;
    }
    if (!inWindow) continue;
    if (ts && (earliestRowMs === null || ts < earliestRowMs)) earliestRowMs = ts;
    // Parallel tool calls are NOT one row: the transcript streams each
    // tool_use as its own assistant row, seconds apart, so neither the row nor
    // the tool_result grouping recovers the batch. What does is contiguity —
    // a run of consecutive assistant rows with no user row between them is one
    // logical turn. Bumping on every user row keeps genuine retries distinct,
    // since those are always separated by their own error result.
    // A queued message lands between the rows of one batch; it must not split it.
    if (row.type === 'user' && !row.queued) turnSeq++;
    const f = flatten(row);
    // A meta row is the harness's (hook feedback, an image note, /context): 252 of
    // 252 since 2026-10-15 on one host (reports/2026-11-11 P4).
    // A Stop hook's feedback is counted apart, so a gate's week can be judged (D85).
    const hook =
      row.isMeta === true
        ? (/^Stop hook feedback:\s*\[([\w-]+)\]/.exec(f.userText)?.[1] ?? null)
        : null;
    const hookLine = hook ? firstLine(f.userText.replace(/^Stop hook feedback:\s*/, '')) : null;
    // A compaction summary is the harness's too; a preface defeats the text strip (reports/2026-11-16 P2).
    if (row.isMeta === true || row.isCompactSummary === true) f.userText = '';
    const answer = answerOf(row);
    if (answer) f.userText = answer.own;
    // Register tool_use ids → names for later tool_result name lookup
    const content2 = row.message?.content;
    if (Array.isArray(content2)) {
      for (const block of content2) {
        if (block?.type === 'tool_use' && block.id && block.name) {
          toolUseRegistry.set(block.id, {name: block.name, batch: turnSeq});
        }
      }
    }
    // Capture tool_result ids on user events so we can look up the tool name
    const toolResultIds = [];
    if (Array.isArray(content2)) {
      for (const block of content2) {
        if (block?.type === 'tool_result' && block.tool_use_id) {
          toolResultIds.push(block.tool_use_id);
        }
      }
    }
    events.push({
      role: row.type,
      ts,
      turn: turnSeq,
      queued: row.queued === true,
      userText: f.userText,
      toolResultText: f.toolResultText,
      errorResults: f.errorResults,
      hasToolUse: f.hasToolUse,
      hasToolResultError: f.errorResults.length > 0,
      toolNames: f.toolNames,
      toolInputs: f.toolInputs,
      toolUseIds: f.toolUseIds,
      toolResultIds,
      answer: answer !== null,
      picks: answer?.picks ?? [],
      hook,
      hookLine
    });
  }

  if (events.length === 0) continue;
  if (!INCLUDE_AUTOMATED && isAutomatedEntrypoint(entrypoint)) {
    const first = events.find(e => e.role === 'user' && e.userText);
    automatedSessions.push({
      project: t.project,
      session_id: t.session_id,
      entrypoint,
      rows: events.length,
      first_turn: firstLine(first?.userText ?? '', 80)
    });
    continue;
  }
  sessionsAnalyzed++;

  for (const e of events) {
    if (!e.hook) continue;
    signals.hook_firings.push({
      kind: 'hook_firing',
      project: t.project,
      session_id: t.session_id,
      ts: e.ts,
      ts_iso: iso(e.ts),
      hook: e.hook,
      first_line: e.hookLine
    });
  }

  // Pass 1: corrections + confirmations + surprises — scan user-authored
  // text only. Synthetic blocks (system reminders, command messages) have
  // already been stripped by flatten(), so userText is the real signal.
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.role !== 'user' || !e.userText || e.userText.length < 3) continue;

    let text = e.userText;
    // A relayed side-agent note is a finding about the main agent, read by the
    // agent (SKILL.md step 2); only Eugene's words after it are classified.
    const side = parseSideNote(text);
    if (side) {
      signals.side_notes.push({
        kind: 'side_note',
        project: t.project,
        session_id: t.session_id,
        ts: e.ts,
        ts_iso: iso(e.ts),
        title: side.title,
        heads_up: side.heads_up,
        note: side.note.length > 1500 ? side.note.slice(0, 1499) + '…' : side.note,
        ...(side.addendum && {addendum: side.addendum}),
        ...(e.queued && {queued: true})
      });
      if (side.addendum.length < 3) continue;
      text = side.addendum;
    }
    // A queued message answers the work in progress, usually after a tool result.
    const prevAssistant = e.queued || (i > 0 && events[i - 1].role === 'assistant');
    const fired = classifyUserTurn(text);
    const hasNegation = fired.negation;
    const hasObservational = fired.observational;
    const hasUnlanded = fired.unlanded;
    const hasScopeExtension = fired.scope_extension;
    const hasConfirmation = fired.confirmation;
    const hasSurprise = fired.surprise;

    if (
      !hasNegation &&
      !hasObservational &&
      !hasUnlanded &&
      !hasScopeExtension &&
      !hasConfirmation &&
      !hasSurprise
    )
      continue;

    const ctxStart = Math.max(0, i - 3);
    const ctxEnd = Math.min(events.length, i + 2);
    const excerpt = buildExcerpt(events.slice(ctxStart, ctxEnd));
    // matched_text is the user-typed message that fired the classifier,
    // shown verbatim so the agent always sees the trigger even when the
    // preceding context blows the excerpt budget.
    const matched_text = text.length > 600 ? text.slice(0, 599) + '…' : text;

    const base = {
      project: t.project,
      session_id: t.session_id,
      ts: e.ts,
      ts_iso: iso(e.ts),
      matched_text,
      excerpt,
      ...(e.queued && {queued: true})
    };

    // `unlanded` rides along so step 4 can score one hit as recurrence: the
    // user saying "you still…" is telling you this is the second time.
    // `scope_extension` rides along so step 4 can count a cluster of them.
    if ((hasNegation || hasObservational || hasUnlanded || hasScopeExtension) && prevAssistant)
      signals.corrections.push({
        ...base,
        kind: 'correction',
        ...(hasUnlanded && {unlanded: true}),
        ...(hasScopeExtension && {scope_extension: true})
      });
    if (hasConfirmation && prevAssistant)
      signals.confirmations.push({...base, kind: 'confirmation'});
    if (hasSurprise) signals.surprises.push({...base, kind: 'surprise'});
  }

  // Pass 2: stuck loops — same (toolName + input fingerprint + error
  // signature) repeated ≥ 3×, counting only repetitions whose tool_result
  // came back is_error: true. The error gate kills the iterative-test-runs
  // false-positive class: a refactor → `npm test` → fix → `npm test` cycle
  // issues identical inputs many times, but those runs succeed — progress,
  // not a pathological retry. The error signature in the key kills the
  // by-design-nonzero class: a status probe (check-drift exits 1 on drift)
  // returns different content each run, while a genuine stuck loop replays
  // the same error verbatim (2026-08-05, from the 13× check-drift FP).
  const erroredSigs = new Map(); // tool_use_id → error signature
  for (const e of events) {
    for (const err of e.errorResults) {
      const sig = errorSignature(err.text);
      // '' is a bare `Exit code N` with no error line: unsignable, uncounted.
      if (err.id && sig) erroredSigs.set(err.id, sig);
    }
  }
  const loopBuckets = new Map();
  const loopTurns = new Map(); // key → Set of turns already counted
  for (const e of events) {
    if (e.role !== 'assistant') continue;
    for (let j = 0; j < e.toolNames.length; j++) {
      if (!erroredSigs.has(e.toolUseIds[j])) continue;
      const name = e.toolNames[j];
      const fp = inputFingerprint(e.toolInputs[j]);
      const key = `${name}::${fp}::${erroredSigs.get(e.toolUseIds[j])}`;
      const arr = loopBuckets.get(key) ?? [];
      // Parallel calls sharing a fingerprint are one attempt, not N retries,
      // and they stream as separate assistant rows with distinct timestamps —
      // so dedupe on the logical turn, not on `ts`. Same rationale as Pass 3.
      const seen = loopTurns.get(key) ?? new Set();
      if (!seen.has(e.turn)) {
        seen.add(e.turn);
        loopTurns.set(key, seen);
        arr.push(e.ts);
      }
      loopBuckets.set(key, arr);
    }
  }
  for (const [key, tsList] of loopBuckets) {
    if (tsList.length < 3) continue;
    const keyLower = key.toLowerCase();
    if (isSuppressed(keyLower)) continue;
    const [name] = key.split('::', 1);
    signals.stuck_loops.push({
      kind: 'stuck_loop',
      project: t.project,
      session_id: t.session_id,
      ts: tsList[0],
      ts_iso: iso(tsList[0]),
      tool: name,
      repetitions: tsList.length,
      excerpt: `[stuck loop] tool=${name} repeated ${tsList.length}× with same input fingerprint, erroring identically each time`
    });
  }

  // Pass 3: cross-session error aggregation. One bucket per (tool, errSig)
  // built from the actual is_error tool_result text — not concatenated
  // with adjacent successes.
  // Per-transcript: `batch` values are indices into this transcript's events.
  const countedBatches = new Set();
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.role !== 'user' || e.errorResults.length === 0) continue;
    for (const err of e.errorResults) {
      const reg = err.id ? toolUseRegistry.get(err.id) : null;
      const resolved = reg?.name ?? (i > 0 ? events[i - 1]?.toolNames?.[0] : null) ?? '(unknown)';
      const errSig = errorSignature(err.text);
      if (!errSig) continue; // a bare `Exit code N`: nothing to bucket on
      const key = `${resolved}::${errSig}`;
      // Parallel calls fail as a unit: one permission rejection or one
      // cancelled batch is a single decision, but its N results arrive as N
      // separate user events, so per-event counting does not catch it. Dedupe
      // on the assistant turn that issued the calls — same turn, same batch,
      // one occurrence; a genuine retry comes from a later turn and still
      // counts. Without this, one decision clears the ≥3 threshold and reaches
      // `high` confidence on recurrence that never happened. (Origin: reflect
      // 2026-07-20 — one accidental rejection of six parallel Agent calls
      // reported occurrences: 6.)
      const batchKey = `${reg?.batch ?? `evt${i}`}::${key}`;
      if (countedBatches.has(batchKey)) continue;
      countedBatches.add(batchKey);
      failureBuckets.set(key, (failureBuckets.get(key) ?? 0) + 1);
      failureSessions.set(key, (failureSessions.get(key) ?? new Set()).add(t.session_id));
      if (!failureExamples.has(key)) {
        const ctxStart = Math.max(0, i - 2);
        const ctxEnd = Math.min(events.length, i + 1);
        failureExamples.set(key, {
          project: t.project,
          session_id: t.session_id,
          ts: e.ts,
          ts_iso: iso(e.ts),
          tool: resolved,
          error_text: err.text.slice(0, 300),
          excerpt: buildExcerpt(events.slice(ctxStart, ctxEnd))
        });
      }
    }
  }

  // Pass 4: git correlation. Transcripts say what was asked; git says what
  // landed. Joining them turns a textual signal into a causal one — a commit
  // whose driving turn was a correction is rework, and two releases inside one
  // session is the cadence rule firing. Fails open: no repo, no git, no
  // correlation — never an error, since most of the value is elsewhere.
  // The window is the earliest and latest row, not the first and last: rows
  // can be out of order by a millisecond (blog-hugo 40b0306a, 2026-09-07),
  // which put end_iso before start_iso.
  const rowTs = events.map(e => e.ts).filter(ts => ts != null);
  const sessionStartMs = rowTs.length ? Math.min(...rowTs) : events[0].ts;
  const sessionEndMs = rowTs.length ? Math.max(...rowTs) : events[events.length - 1].ts;
  const correctionTs = new Set(
    signals.corrections.filter(c => c.session_id === t.session_id).map(c => c.ts)
  );

  // The user-turn listing. `adjacent`: only assistant text between this turn
  // and the previous human one — a reply with no tool call, so the two turns
  // are a quick exchange (a cluster). `correction`: the classifier already
  // fired here, so the unmarked turns are the reading. `withheld`: an ask for
  // what the report should have held, read the same way. `after_api_error`: the
  // reply before this turn was the harness's `API Error:` row, so a run of
  // "Try again." turns reads as an outage, not a cluster (2026-09-07: nine
  // such turns during an SSL outage).
  let prevHuman = -1;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.role !== 'user') continue;
    const picked = !e.userText && e.picks.length > 0;
    if (!e.userText && !picked) continue;
    const between = prevHuman >= 0 ? events.slice(prevHuman + 1, i) : [];
    const adjacent =
      between.length > 0 && between.every(x => x.role === 'assistant' && !x.hasToolUse);
    const prev = i > 0 ? events[i - 1] : null;
    const afterAssistant = prev?.role === 'assistant';
    const side = parseSideNote(e.userText);
    const own = side ? side.addendum : e.userText;
    const answers = e.queued || between.some(x => x.role === 'assistant');
    const withheld = answers && !picked && classifyUserTurn(own).withheld;
    const afterApiError = afterAssistant && /^API Error\b/.test(prev.userText ?? '');
    userTurns.push({
      project: t.project,
      session_id: t.session_id,
      ts: e.ts,
      ts_iso: iso(e.ts),
      first_line: firstLine(
        picked ? `[picked] ${e.picks.join('; ')}` : side ? side.title : e.userText
      ),
      chars: e.userText.length,
      ...(e.answer && {answer: true}),
      ...(picked && {picked: true}),
      ...(side && {side_note: true}),
      ...(side?.addendum && {addendum: firstLine(side.addendum)}),
      ...(e.queued && {queued: true}),
      ...(adjacent && {adjacent: true}),
      ...(correctionTs.has(e.ts) && {correction: true}),
      ...(withheld && {withheld: true}),
      ...(afterApiError && {after_api_error: true})
    });
    prevHuman = i;
  }

  const turns = events
    .filter(e => e.role === 'user' && e.userText)
    .map(e => ({ts: e.ts, text: e.userText, isCorrection: correctionTs.has(e.ts)}));

  let git = {
    repo: null,
    commits: [],
    correction_driven: 0,
    releases: [],
    npm: {},
    multi_release: []
  };
  try {
    git = correlateSession(t.project, sessionStartMs, sessionEndMs, turns);
  } catch {
    // correlation is enrichment; a broken repo must not fail the scan
  }

  // `first_turn` is the naming aid: a report names a session by its subject
  // and day, never by its id prefix (reports/2026-09-15, the evidence
  // coordinates item), and the first human turn is where the subject starts.
  const firstHuman = events.find(e => e.role === 'user' && e.userText);
  sessionGit.push({
    project: t.project,
    session_id: t.session_id,
    start_iso: new Date(sessionStartMs).toISOString(),
    end_iso: new Date(sessionEndMs).toISOString(),
    first_turn: firstLine(firstHuman?.userText ?? '', 80),
    repo: git.repo,
    commits: git.commits.length,
    correction_driven_commits: git.correction_driven ?? 0,
    shas: git.commits.map(c => c.sha),
    releases: git.releases.map(r => ({
      package: r.package,
      version: r.version,
      ts_iso: iso(r.ts),
      sha: r.bump?.sha ?? r.sha ?? null,
      tag: r.tag
    })),
    npm: git.npm
  });

  for (const r of git.releases)
    windowReleases.push({...r, repo: git.repo, project: t.project, session_id: t.session_id});

  // Eugene's alerts, not proposals: a release with no tag, and a version npm
  // has that no commit here carries (published from changes never pushed).
  for (const r of git.releases) {
    if (!r.package || (r.tag && r.recorded)) continue;
    signals.release_alerts.push({
      kind: 'release_alert',
      project: t.project,
      session_id: t.session_id,
      repo: git.repo,
      package: r.package,
      version: r.version,
      ts: r.ts,
      ts_iso: iso(r.ts),
      ...(!r.tag && {tag_expected: r.tag_expected}),
      ...(!r.recorded && {unrecorded: true})
    });
  }
}

try {
  for (const r of repositoryReleases(
    sessionGit.map(g => g.repo),
    windowStartMs,
    scanMs
  ))
    windowReleases.push({...r, project: projectDirForRepo(r.repo)});
} catch {
  // correlation is enrichment; a broken repo must not fail the scan
}

for (const cluster of releaseClusters(windowReleases)) {
  const [lead] = cluster.releases;
  const head = windowReleases.find(
    r => r.session_id === lead.session_id && r.version === lead.version
  );
  const ts = head?.ts ?? null;
  signals.multi_release.push({
    kind: 'multi_release',
    project: head?.project ?? null,
    session_id: lead.session_id,
    ts,
    ts_iso: iso(ts),
    ...cluster,
    note:
      'More than one release of a package within 24 hours, in one session or across ' +
      'several. Possible, but it should be the exception — usually a critical bug ' +
      'surfaced, or the first release was cut early. Known-legitimate case: ' +
      'publishing to debug a dependent repo, which is itself a process gap (link ' +
      'the package locally instead). See topics/semver-and-release-cadence § Release timing.'
  });
}

// Emit repeated_failures (≥ 3× across window), skipping suppressed sigs.
for (const [key, count] of failureBuckets) {
  if (count < 3) continue;
  const ex = failureExamples.get(key);
  const sigLower = (ex?.error_text ?? '').toLowerCase();
  if (isSuppressed(sigLower)) continue;
  signals.repeated_failures.push({
    kind: 'repeated_failure',
    occurrences: count,
    sessions: failureSessions.get(key)?.size ?? 1,
    ...ex
  });
}

// The gate gaps: a command in a spelling the gates leave unread until a session writes one (8w). The
// detectors read commands with the gates' own parser, which is Python.
const gateGapScan = {commands: bashCommands.length, error: null};
if (bashCommands.length > 0) {
  const r = spawnSync('/usr/bin/python3', ['-I', join(import.meta.dirname, 'gate-gaps.py')], {
    input: JSON.stringify(bashCommands.map(c => c.command)),
    encoding: 'utf8',
    env: {...process.env, PYTHONDONTWRITEBYTECODE: '1'},
    maxBuffer: 256 * 1024 * 1024
  });
  try {
    if (r.status !== 0)
      throw new Error(
        r.error?.message || r.stderr.trim().split(/\r?\n/).pop() || `exit ${r.status}`
      );
    for (const h of JSON.parse(r.stdout)) {
      const c = bashCommands[h.index];
      signals.gate_gaps.push({
        kind: 'gate_gap',
        item: h.item,
        title: h.title,
        shape: h.shape,
        project: c.project,
        session_id: c.session_id,
        ts: c.ts,
        ts_iso: iso(c.ts),
        matched: h.matched,
        command:
          c.command.length > MAX_EXCERPT ? c.command.slice(0, MAX_EXCERPT - 1) + '…' : c.command
      });
    }
  } catch (e) {
    gateGapScan.error = e.message;
    process.stderr.write(`WARNING: the gate-gap watcher did not run: ${e.message}\n`);
  }
}

// --- Output -------------------------------------------------------------

const totals = Object.fromEntries(Object.entries(signals).map(([k, arr]) => [k, arr.length]));

const output = {
  scan_window: {
    since: SINCE,
    start_iso: new Date(windowStartMs).toISOString(),
    end_iso: new Date(scanMs).toISOString(),
    earliest_row_iso: earliestRowMs === null ? null : new Date(earliestRowMs).toISOString()
  },
  filters: {
    project: PROJECT_FILTER,
    include_sidechain: INCLUDE_SIDECHAIN,
    include_automated: INCLUDE_AUTOMATED
  },
  totals,
  sessions_scanned: sessionsAnalyzed,
  automated: {
    count: automatedSessions.length,
    included: INCLUDE_AUTOMATED,
    sessions: automatedSessions
  },
  transcripts_seen: transcripts.filter(t => !t.watchOnly).length,
  prior_report: priorReport,
  live_sessions: liveSessions,
  state_watermark_iso: new Date(Math.min(scanMs, ...liveFloorsMs)).toISOString(),
  session_git: sessionGit,
  user_turns: userTurns,
  gate_gap_scan: gateGapScan,
  signals
};

if (liveSessions.length > 0) {
  process.stderr.write(
    `WARNING: ${liveSessions.length} live session(s) skipped — transcript still ` +
      `being written, tail not yet on disk. Re-run /reflect after they close:\n` +
      liveSessions
        .map(s => `  - ${s.project}/${s.session_id} (updated ${s.age_seconds}s ago)`)
        .join('\n') +
      `\nStep 9 MUST pass --watermark="${output.state_watermark_iso}" — advancing ` +
      `past these sessions puts their already-written rows before the next ` +
      `window start, where the row filter drops them.\n`
  );
}

const shortfall = windowShortfallDays(windowStartMs, earliestRowMs);
if (shortfall > 0) {
  process.stderr.write(
    `WARNING: the window starts ${output.scan_window.start_iso} and its earliest row is ` +
      `${output.scan_window.earliest_row_iso}, ${shortfall} days later. Older transcripts ` +
      `are gone (cleanupPeriodDays) or there were no sessions: state the real span in the report.\n`
  );
}

const json = JSON.stringify(output, null, 2);
if (OUT_PATH) {
  mkdirSync(dirname(OUT_PATH), {recursive: true});
  writeFileSync(OUT_PATH, json);
}
console.log(json);
