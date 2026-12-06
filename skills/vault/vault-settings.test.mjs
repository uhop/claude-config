// The scripts' connection is the installed plugin's connectionOf, which reads the key file the
// plugin renews before PROGRAM_CLERK_KEY; a stand-in plugin folder keeps the test off this
// machine's. Run: node --test skills/vault/

import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const work = mkdtempSync(path.join(os.tmpdir(), 'vault-settings-'));
after(() => rmSync(work, {recursive: true, force: true}));

const lib = path.join(work, 'plugin', 'scripts', 'lib');
mkdirSync(lib, {recursive: true});
writeFileSync(
  path.join(lib, 'common.mjs'),
  `export const NO_KEY = 'no key: pair this machine';
export const connectionOf = env => (env.KEY ? {base: env.URL, key: env.KEY, source: 'file'} : null);
`
);
process.env.PROGRAM_CLERK_PLUGIN_ROOT = path.join(work, 'plugin');
const {vaultSettings} = await import('./vault-settings.mjs');

test('the plugin’s connection, read from the environment it is given', async () => {
  assert.deepEqual(await vaultSettings({URL: 'http://pc.test', KEY: 'k'}), {
    base: 'http://pc.test',
    token: 'k',
    problem: ''
  });
});

test('no key is the plugin’s own problem line', async () => {
  assert.deepEqual(await vaultSettings({URL: 'http://pc.test'}), {
    base: '',
    token: '',
    problem: 'no key: pair this machine'
  });
});

test('a missing plugin is a problem that names it', () => {
  const probe = async url => {
    const {vaultSettings} = await import(url);
    process.stdout.write(JSON.stringify(await vaultSettings({})));
  };
  const url = JSON.stringify(import.meta.resolve('./vault-settings.mjs'));
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `(${probe})(${url})`], {
    encoding: 'utf8',
    env: {...process.env, PROGRAM_CLERK_PLUGIN_ROOT: path.join(work, 'none')}
  });
  assert.equal(run.status, 0, run.stderr);
  const got = JSON.parse(run.stdout);
  assert.equal(got.token, '');
  assert.match(got.problem, /Program Clerk plugin's scripts\/lib\/common\.mjs is missing/);
});
