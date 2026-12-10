import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {checkoutOf, mainCheckout, projectOf} from './vault-project.mjs';

const script = relative => fileURLToPath(new URL(relative, import.meta.url));

let work, main, linked, plain;
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], {stdio: 'ignore'});

before(() => {
  work = mkdtempSync(join(tmpdir(), 'vault-project-'));
  main = join(work, 'main-name');
  linked = join(work, 'other-name');
  plain = join(work, 'no-repo');
  mkdirSync(main);
  mkdirSync(plain);
  git(main, 'init', '-q');
  git(
    main,
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@example.invalid',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'x'
  );
  git(main, 'remote', 'add', 'origin', 'https://github.com/o/r.git');
  git(main, 'worktree', 'add', '-q', '--detach', linked);
});

after(() => rmSync(work, {recursive: true, force: true}));

test('a linked worktree stands for its main checkout, a plain checkout for itself', () => {
  assert.equal(
    mainCheckout('/cache/wt', '/home/u/Open/claude-config/.git'),
    '/home/u/Open/claude-config'
  );
  assert.equal(mainCheckout('/home/u/Open/x', '/home/u/Open/x/.git'), '/home/u/Open/x');
  assert.equal(
    mainCheckout('/srv/x', '/srv/bare.git'),
    '/srv/x',
    'a bare repository names nothing'
  );
});

test('a project is its main checkout’s folder, and no repository is its own folder', () => {
  assert.equal(projectOf(main), 'main-name');
  assert.equal(projectOf(linked), 'main-name');
  assert.equal(checkoutOf(linked), main);
  assert.equal(projectOf(plain), 'no-repo');
});

test('the marker names the project, in a worktree too', () => {
  mkdirSync(join(linked, '.claude'));
  writeFileSync(join(linked, '.claude/vault-project'), 'named\n');
  try {
    assert.equal(projectOf(linked), 'named');
    writeFileSync(join(linked, '.claude/pc-project'), 'renamed\n');
    assert.equal(projectOf(linked), 'renamed', "the plugin's name wins over the old one");
  } finally {
    rmSync(join(linked, '.claude'), {recursive: true});
  }
});

/** Runs a script in the worktree against a server that answers everything with an empty 404. */
const requestsOf = async (args, extraEnv = {}) => {
  const urls = [];
  const server = createServer((req, res) => {
    urls.push(decodeURIComponent(req.url));
    res.writeHead(404, {'Content-Type': 'application/json'}).end('{"error":"none"}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = {
    ...process.env,
    PROGRAM_CLERK_URL: `http://127.0.0.1:${server.address().port}`,
    PROGRAM_CLERK_KEY: 'k',
    ...extraEnv
  };
  await new Promise(resolve => {
    const child = spawn(args[0], args.slice(1), {cwd: linked, env, stdio: 'ignore'});
    child.on('close', resolve);
  });
  await new Promise(resolve => server.close(resolve));
  return urls;
};

test('fleet-status --cwd in a worktree reads its main checkout’s project', async () => {
  // The collector, the queue, and the connection are the installed plugin's; a stand-in folder
  // keeps the test off this machine's, and its key file.
  const plugin = mkdtempSync(join(work, 'plugin-'));
  mkdirSync(join(plugin, 'scripts', 'lib'), {recursive: true});
  const stand = {
    'github.mjs': "export const renderBrief = () => '';\nexport const eventLine = () => '';\n",
    'queue.mjs':
      'export const SOURCE_RE = /^github /;\nexport const SOURCE_HELP = "";\n' +
      'export const queueOf = async () => ({trackers: {trackers: []}});\n' +
      'export const fileItem = async () => ({});\n',
    'common.mjs':
      'export const NO_KEY = "";\n' +
      'export const connectionOf = (env = process.env) =>\n' +
      '  ({base: env.PROGRAM_CLERK_URL, key: env.PROGRAM_CLERK_KEY, source: "variable"});\n'
  };
  for (const [name, text] of Object.entries(stand))
    writeFileSync(join(plugin, 'scripts', 'lib', name), text);
  copyFileSync(script('./stand-in-http.mjs'), join(plugin, 'scripts', 'lib', 'http.mjs'));
  const urls = await requestsOf(
    ['node', script('../fleet-status/fleet-status.mjs'), 'show', '--cwd'],
    {PROGRAM_CLERK_PLUGIN_ROOT: plugin}
  );
  assert.ok(
    urls.some(url => url.includes('project=main-name')),
    urls.join('\n')
  );
  assert.ok(!urls.some(url => url.includes('other-name')), urls.join('\n'));
});
