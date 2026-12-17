import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {
  addErrors,
  errorName,
  errorsMarkdown,
  errorsReport,
  newErrors,
  toolName
} from './errors.mjs';
import {callsOf} from './sequences.mjs';

const T0 = Date.parse('2026-01-05T12:00:00Z');
const call = (id, name, input = {}, message = id, at = T0) => ({
  type: 'assistant',
  timestamp: new Date(at).toISOString(),
  message: {id: message, content: [{type: 'tool_use', id, name, input}]}
});
const answer = (id, content = 'ok', failed = false) => ({
  type: 'user',
  message: {
    content: [{type: 'tool_result', tool_use_id: id, content, ...(failed && {is_error: true})}]
  }
});
const reportOf = (transcripts, {tools = '', top = 20, since = 0} = {}) => {
  const state = newErrors(tools);
  transcripts.forEach((rows, i) => addErrors(state, 'file' + i, callsOf(rows), since));
  return errorsReport(state, top);
};

test('a server added by hand and by a plugin is one server', () => {
  assert.equal(toolName('mcp__plugin_my-notes_notes__read_file'), 'mcp__notes__read_file');
  assert.equal(toolName('mcp__notes__read_file'), 'mcp__notes__read_file');
  assert.equal(toolName('Bash'), 'Bash');

  const rows = [
    call('a', 'mcp__notes__read'),
    answer('a', 'no such note', true),
    call('b', 'mcp__plugin_my-notes_notes__read'),
    answer('b')
  ];
  for (const tools of ['mcp__notes__', 'mcp__plugin_my-notes_notes__']) {
    const r = reportOf([rows], {tools});
    assert.equal(r.byTool.length, 1);
    assert.deepEqual([r.calls, r.errors, r.byTool[0].nextWorked], [2, 1, 1]);
  }
});

test('an error is named by what recurs in it', () => {
  const same = (a, b) => assert.equal(errorName(a), errorName(b));
  same('no file at /home/a/one.md', 'no file at /srv/two/three.md');
  same('no file at notes/one.md', 'no file at notes/deep/two.md');
  same('line 12: bad', 'line 7: bad');
  same(
    'no task 0a1b2c3d-1111-4222-8333-444455556666',
    'no task ffff0000-1111-4222-8333-444455556666'
  );
  same('<tool_use_error>Not read yet.</tool_use_error>', 'Not  read\nyet.');
  same('\x1b[31mred\x1b[0m', 'red');
  same(
    '{"error":"no note at a/b/c.md","code":"notFound"}',
    '{\n "code": "notFound", "error": "no note at d/e/f.md"}'
  );

  assert.equal(errorName('{"error":"no note","code":"notFound"}'), 'notFound: no note');
  const advice = '\n\nIf the call does not match {this} schema, correct it.';
  assert.equal(errorName('{"error":"no note","code":"notFound"}' + advice), 'notFound: no note');
  assert.equal(
    errorName('{\n  "error": "no note",\n  "details": {\n    "x": 1\n  }\n}' + advice),
    'no note'
  );
  assert.equal(errorName('{"error":{"message":"too many"}}'), 'too many');
  assert.equal(errorName('{"path":"x"}'), '{"path":"x"}');
  assert.equal(errorName('{broken'), '{broken');
  assert.equal(
    errorName('Exit code 127\nno such command, 3 tries'),
    'Exit code 127 no such command, # tries'
  );
  assert.notEqual(errorName('Exit code 1'), errorName('Exit code 2'));
  assert.notEqual(errorName('unknown argument: path'), errorName('unknown argument: file'));
  assert.equal(errorName('read and/or write'), 'read and/or write');
  assert.equal(errorName(''), '(no text)');
  assert.ok(errorName('long '.repeat(500)).length <= 160);
});

test('the next try is the next message that calls the tool', () => {
  const after = rows => {
    const {nextWorked, nextFailed, noNext} = reportOf([
      [call('a', 'T', {n: 1}, 'm1'), ...rows]
    ]).byTool.find(tool => tool.name === 'T');
    return [nextWorked, nextFailed, noNext];
  };
  const bad = answer('a', 'bad', true);
  assert.deepEqual(after([bad]), [0, 0, 1]);
  assert.deepEqual(after([bad, call('b', 'T'), answer('b')]), [1, 0, 0]);
  assert.deepEqual(after([bad, call('b', 'T'), answer('b', 'bad', true)]), [0, 1, 1]);
  assert.deepEqual(after([bad, call('b', 'Other'), answer('b')]), [0, 0, 1]);
  assert.deepEqual(after([bad, call('b', 'T')]), [0, 0, 1], 'a call with no answer says nothing');

  const sibling = call('b', 'T', {n: 2}, 'm1');
  assert.deepEqual(after([sibling, bad, answer('b')]), [0, 0, 1], 'sent beside the failed call');
  assert.deepEqual(
    after([sibling, bad, answer('b'), call('c', 'T'), answer('c', 'bad', true)]),
    [0, 1, 1]
  );
});

test('a call that a second transcript repeats counts once', () => {
  const history = [call('a', 'T'), answer('a', 'bad', true)];
  const r = reportOf([history, [...history, call('b', 'T'), answer('b')]]);
  assert.deepEqual([r.calls, r.errors, r.transcripts], [2, 1, 2]);
});

test('errors that recur are ranked, and those seen once are counted', () => {
  const fails = (id, text, input, at) => [call(id, 'T', input, id, at), answer(id, text, true)];
  const r = reportOf([
    [...fails('a', 'bad 1', {x: 1}, T0 + 86_400_000), ...fails('b', 'rare', {})],
    [...fails('c', 'bad 2', {y: 1, b: 2}, T0)]
  ]);
  assert.deepEqual([r.kinds, r.once], [2, 1]);
  assert.deepEqual(r.recurring, [
    {
      tool: 'T',
      error: 'bad #',
      count: 2,
      transcripts: 2,
      nextWorked: 0,
      nextFailed: 1,
      noNext: 1,
      sent: ['x'],
      last: '2026-01-06'
    }
  ]);
});

test('an answer saved to a file and a repeated call are counted', () => {
  const saved =
    'Error: result (112,164 characters across 683 lines) exceeds maximum allowed tokens. Output has been saved to /x/y.txt.';
  const r = reportOf([
    [
      call('a', 'T', {p: 1}),
      answer('a', '<persisted-output>\nOutput too large (30.7KB).'),
      call('b', 'T', {p: 1}),
      answer('b', [{type: 'text', text: saved}]),
      call('c', 'T', {p: 2}),
      answer('c', 'it says <persisted-output> further on'),
      call('d', 'U', {p: 1}),
      answer('d')
    ],
    [call('e', 'T', {p: 1}), answer('e')]
  ]);
  const {tooLarge, repeats, errors} = r.byTool.find(tool => tool.name === 'T');
  assert.deepEqual([tooLarge, repeats, errors], [2, 1, 0]);
});

test('a call before the window is left out', () => {
  const rows = [
    call('a', 'T', {}, 'a', T0 - 1000),
    answer('a', 'bad', true),
    call('b', 'T'),
    answer('b')
  ];
  assert.deepEqual([reportOf([rows]).calls, reportOf([rows], {since: T0}).calls], [2, 1]);
  assert.equal(reportOf([rows], {since: T0}).errors, 0);
});

test('a report of nothing says so', () => {
  assert.match(errorsMarkdown(reportOf([])), /0 calls in 0 transcripts/);
});

test('profile.mjs --errors prints the tables, and only when asked', t => {
  const root = mkdtempSync(join(tmpdir(), 'errors-test-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const project = join(root, '-home-x-alpha');
  mkdirSync(join(project, 's1', 'subagents'), {recursive: true});
  const jsonl = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n';
  writeFileSync(
    join(project, 's1.jsonl'),
    jsonl([
      call('a', 'mcp__v__read', {path: 'p'}),
      answer('a', 'a | b', true),
      call('b', 'mcp__v__read', {path: 'p'}),
      answer('b', 'a | b', true),
      call('c', 'mcp__v__read', {path: 'q'}),
      answer('c'),
      call('d', 'Bash', {command: 'ls'}),
      answer('d')
    ])
  );
  writeFileSync(
    join(project, 's1', 'subagents', 'agent-1.jsonl'),
    jsonl([call('e', 'mcp__v__read', {path: 'p'}), answer('e', 'a | b', true)])
  );
  const script = fileURLToPath(new URL('./profile.mjs', import.meta.url));
  const run = (...args) =>
    execFileSync(process.execPath, [script, '--root', root, ...args], {encoding: 'utf8'});

  const {errors} = JSON.parse(run('--errors', '--tools', 'mcp__v__', '--json'));
  assert.deepEqual([errors.calls, errors.errors, errors.tools], [3, 2, 'mcp__v__']);
  assert.equal(JSON.parse(run('--json')).errors, undefined);
  const deep = JSON.parse(run('--errors', '--include-sidechain', '--json')).errors;
  assert.deepEqual([deep.calls, deep.errors], [5, 3]);

  const text = run('--errors');
  assert.match(text, /^\| mcp__v__read \| 3 \| 2 \| 66\.7% \| 1 \| 1 \| 0 \| 0 \| 1 \|$/m);
  assert.match(text, /^\| 2 \| 1 \| mcp__v__read \| a \\\| b \| path \| 1 of 2 \| 2026-01-05 \|$/m);
  assert.doesNotMatch(text, /By total wall time|Repeated sequences/);
  const both = run('--errors', '--sequences');
  assert.match(both, /# Tool errors/);
  assert.match(both, /# Repeated sequences/);
});
