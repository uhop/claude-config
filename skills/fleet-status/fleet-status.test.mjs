// fleet-status.mjs against a stand-in plugin: a suspended account's answer ends the run with the
// account's line alone, as the plugin's own scripts print it.

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, test} from 'node:test';
import {fileURLToPath} from 'node:url';

const SCRIPT = fileURLToPath(new URL('./fleet-status.mjs', import.meta.url));
const LINE =
  'The account is suspended. Until the account is back, the plugin and its tools do nothing.';

const work = mkdtempSync(join(tmpdir(), 'fleet-status-'));
after(() => rmSync(work, {recursive: true, force: true}));
const plugin = join(work, 'plugin');
const lib = join(plugin, 'scripts', 'lib');
mkdirSync(lib, {recursive: true});
const stand = {
  'github.mjs': "export const renderBrief = () => '';\nexport const eventLine = () => '';\n",
  'queue.mjs':
    'export const SOURCE_RE = /^github /;\nexport const SOURCE_HELP = "";\n' +
    'export const queueOf = async () => ({trackers: {trackers: []}});\n' +
    'export const fileItem = async () => ({});\n',
  'common.mjs':
    'export const NO_KEY = "no key";\n' +
    'export const connectionOf = () => ({base: "http://pc.test", key: "k"});\n',
  'http.mjs': `export const request = async () => {\n  throw new Error(${JSON.stringify(LINE)});\n};\n`
};
for (const [name, text] of Object.entries(stand)) writeFileSync(join(lib, name), text);

test('a suspended account ends the run with its line alone', () => {
  const cwd = join(work, 'some-project');
  mkdirSync(cwd);
  const run = spawnSync(process.execPath, [SCRIPT, 'show', '--fleet'], {
    cwd,
    encoding: 'utf8',
    env: {...process.env, PROGRAM_CLERK_PLUGIN_ROOT: plugin}
  });
  assert.equal(run.status, 1, run.stderr);
  assert.equal(run.stderr.trim(), LINE);
});
