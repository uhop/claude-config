// Run: node --test skills/release-prep/run-gates.test.mjs

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const GATES = new URL('run-gates.mjs', import.meta.url).pathname;

const gates = (t, scripts, args = []) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'run-gates-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({name: 'p', scripts}));
  const {status, stdout, stderr} = spawnSync(process.execPath, [GATES, dir, ...args], {
    encoding: 'utf8',
    env: {...process.env, TMPDIR: dir}
  });
  return {dir, status, stderr, ...JSON.parse(stdout)};
};
const say = text => `node -e "console.log('${text}')"`;

test('each gate the digest lists runs, by its exit code, with its test count', t => {
  const result = gates(t, {
    lint: say('clean'),
    test: say('  tests: 1,234, asserts: 2,000, passed: 2,000, failed: 0'),
    'test:bun': say('Finished 705 tests.'),
    'test:deno': say('# tests 12'),
    start: 'exit 1',
    'test:pg': 'exit 1'
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(
    result.gates.map(({script, code, tests}) => [script, code, tests]),
    [
      ['test', 0, 1234],
      ['test:bun', 0, 705],
      ['test:deno', 0, 12],
      ['lint', 0, undefined]
    ]
  );
});

test('a failure names its full log, and the gates after it still run', t => {
  const result = gates(t, {test: 'echo first; echo "it broke" >&2; exit 3', lint: say('clean')});
  assert.equal(result.status, 1);
  assert.deepEqual(result.failed, ['test']);
  const [{code, log}, lint] = result.gates;
  assert.equal(code, 3);
  assert.match(readFileSync(log, 'utf8'), /first[\s\S]*it broke/);
  assert.equal(lint.code, 0);
  assert.equal(lint.log, undefined);
});

test('a test gate that ran no test is a failure, and one with no count is named', t => {
  const empty = gates(t, {test: say('tests: 0, asserts: 0')});
  assert.equal(empty.status, 1);
  assert.deepEqual(empty.failed, ['test']);
  const unread = gates(t, {test: say('all good')});
  assert.equal(unread.status, 0);
  assert.deepEqual(unread.uncounted, ['test']);
});

test('a gate that goes silent is stopped, its children too', t => {
  const started = Date.now();
  const result = gates(t, {test: 'echo going; node -e "setInterval(() => {}, 1000)"'}, [
    '--silence=1'
  ]);
  assert.equal(result.status, 1);
  assert.equal(result.gates[0].code, 'silent for 1 s');
  assert.ok(Date.now() - started < 20000);
});

test('a gate that keeps printing is not stopped', t => {
  const slow = 'for i in 1 2 3 4; do echo $i; sleep 0.5; done; echo "tests: 4, asserts: 4"';
  assert.equal(gates(t, {test: slow}, ['--silence=1']).status, 0);
});

test('a gate named beside the project is the only one to run', t => {
  const result = gates(t, {test: 'exit 1', lint: say('clean')}, ['lint']);
  assert.equal(result.status, 0);
  assert.deepEqual(
    result.gates.map(({script}) => script),
    ['lint']
  );
});

test('no log is left when every gate passes', t => {
  const {dir, status} = gates(t, {lint: say('clean')});
  assert.equal(status, 0);
  assert.deepEqual(
    readdirSync(dir).filter(name => name.startsWith('run-gates-')),
    []
  );
});
