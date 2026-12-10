// fleet-status.mjs against stand-in plugins: a suspended account's answer ends the run with the
// account's line alone, and a checkout's project is the one the plugin names.

import assert from 'node:assert/strict';
import {execFileSync, spawn, spawnSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, test} from 'node:test';
import {fileURLToPath} from 'node:url';

const SCRIPT = fileURLToPath(new URL('./fleet-status.mjs', import.meta.url));
const LINE =
  'The account is suspended. Until the account is back, the plugin and its tools do nothing.';

const work = mkdtempSync(join(tmpdir(), 'fleet-status-'));
after(() => rmSync(work, {recursive: true, force: true}));

/** A stand-in plugin folder: `http` is the text of its lib/http.mjs, or null for the shared stand-in. */
const pluginWith = (name, http) => {
  const plugin = join(work, name);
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
      'export const connectionOf = (env = process.env) =>\n' +
      '  ({base: env.PROGRAM_CLERK_URL ?? "http://pc.test", key: "k"});\n',
    'project.mjs': 'export const projectAt = async () => ({name: "from-plugin"});\n'
  };
  for (const [file, text] of Object.entries(stand)) writeFileSync(join(lib, file), text);
  if (http === null)
    copyFileSync(
      fileURLToPath(new URL('../pc-notes/stand-in-http.mjs', import.meta.url)),
      join(lib, 'http.mjs')
    );
  else writeFileSync(join(lib, 'http.mjs'), http);
  return plugin;
};

test('a suspended account ends the run with its line alone', () => {
  const plugin = pluginWith(
    'suspended',
    `export const request = async () => {\n  throw new Error(${JSON.stringify(LINE)});\n};\n`
  );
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

test('show --cwd asks for the project the plugin names, never the folder’s', async () => {
  const plugin = pluginWith('named', null);
  const cwd = join(work, 'folder-name');
  mkdirSync(cwd);
  const git = (...args) => execFileSync('git', ['-C', cwd, ...args], {stdio: 'ignore'});
  git('init', '-q');
  git('remote', 'add', 'origin', 'https://github.com/someone/repo.git');

  const urls = [];
  const server = createServer((req, res) => {
    urls.push(decodeURIComponent(req.url));
    res.writeHead(404, {'content-type': 'application/json'}).end('{"error":"none"}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = {
    ...process.env,
    PROGRAM_CLERK_PLUGIN_ROOT: plugin,
    PROGRAM_CLERK_URL: `http://127.0.0.1:${server.address().port}`
  };
  await new Promise(resolve =>
    spawn(process.execPath, [SCRIPT, 'show', '--cwd'], {cwd, env, stdio: 'ignore'}).on(
      'close',
      resolve
    )
  );
  await new Promise(resolve => server.close(resolve));
  assert.ok(
    urls.some(url => url.includes('project=from-plugin')),
    urls.join('\n')
  );
  assert.ok(!urls.some(url => url.includes('folder-name')), urls.join('\n'));
});
