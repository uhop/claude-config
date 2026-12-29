// Run: node --test checks.test.mjs

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import process from 'node:process';
import {setImmediate as turn} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {runJobs, timedByOther} from './checks.mjs';

const script = fileURLToPath(new URL('./checks.mjs', import.meta.url));

test('every job runs once, no more than the width at a time', async () => {
  const jobs = Array.from({length: 9}, (_, i) => ({name: i}));
  let now = 0;
  let most = 0;
  const seen = [];
  await runJobs(
    jobs,
    3,
    ({name}, status) => seen.push([name, status]),
    async ({name}) => {
      most = Math.max(most, ++now);
      const turns = name % 4;
      for (let i = 0; i <= turns; ++i) await turn();
      --now;
      return name * 2;
    }
  );
  assert.equal(most, 3);
  assert.deepEqual(
    seen.sort(([a], [b]) => a - b),
    jobs.map(({name}) => [name, name * 2])
  );
});

test('a job answers its exit status and its output, and a missing program is a failure', async () => {
  const results = new Map();
  const node = (name, code) => ({name, command: process.execPath, args: ['-e', code]});
  await runJobs(
    [
      node('good', 'console.log("fine")'),
      node('bad', 'console.error("why"); process.exit(4)'),
      {name: 'missing', command: 'no-such-program-here', args: []}
    ],
    2,
    ({name}, result) => results.set(name, result)
  );
  assert.deepEqual(results.get('good'), {status: 0, output: 'fine\n'});
  assert.deepEqual(results.get('bad'), {status: 4, output: 'why\n'});
  assert.equal(results.get('missing').status, -1);
});

test('only another session’s timed run holds the machine', () => {
  const lease = (holder, attestation) => ({holder, attestation});
  const timed = lease('host1/a', 'timed: a benchmark');
  assert.equal(timedByOther([timed], 'host1/b'), timed);
  assert.equal(timedByOther([timed], null), timed);
  assert.equal(timedByOther([timed], 'host1/a'), null);
  assert.equal(timedByOther([lease('host1/a', 'a test suite'), lease('host1/c', null)], 'b'), null);
  assert.equal(timedByOther([], 'host1/b'), null);
});

test('a timed run on this machine stops the checks before any starts', t => {
  const work = mkdtempSync(join(tmpdir(), 'checks-test-'));
  t.after(() => rmSync(work, {recursive: true, force: true}));
  const lib = join(work, 'scripts', 'lib');
  mkdirSync(lib, {recursive: true});
  writeFileSync(
    join(lib, 'common.mjs'),
    `export const NO_KEY = 'no key';
export const connectionOf = () => ({base: 'http://pc.test', key: 'k'});
export const sessionOf = () => 'me';
export const holderOf = id => 'host1/' + id;
`
  );
  writeFileSync(
    join(lib, 'http.mjs'),
    `export const request = async () => ({
  status: 200,
  text: JSON.stringify({items: [
    {holder: 'host1/other', attestation: 'timed: a benchmark', expiresAt: '2030-01-01T00:00:00Z'}
  ]})
});
`
  );
  const {status, stdout, stderr} = spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    env: {...process.env, PROGRAM_CLERK_PLUGIN_ROOT: work}
  });
  assert.equal(status, 3, stdout + stderr);
  assert.equal(stdout, '');
  assert.match(stderr, /host1\/other holds this machine .*timed: a benchmark/);
});

test('a width that is no whole number is refused', () => {
  const {status, stderr} = spawnSync(process.execPath, [script, '--jobs', 'many'], {
    encoding: 'utf8'
  });
  assert.equal(status, 2);
  assert.match(stderr, /--jobs takes a whole number from 1, got: many/);
});
