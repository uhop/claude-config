// fleet-status.mjs against stand-in plugins: a suspended account's answer ends the run with the
// account's line alone, a checkout's project is the one the plugin names, and only an admin's list
// opens what a repository shows to a few.

import assert from 'node:assert/strict';
import {execFileSync, spawn, spawnSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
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
    'project.mjs': 'export const projectAt = async () => ({name: "from-plugin"});\n',
    'checkout.mjs':
      'export const addressOf = url => url.replace(/^https?:\\/\\//, "").toLowerCase();\n'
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

// The collector of the plugin: what it was asked for each repository goes to `ASKED`.
const collector = async options => {
  const {appendFileSync} = await import('node:fs');
  const {owner, name, project, tracked, isOptedIn} = options;
  const repo = `${owner}/${name}`;
  const asked = {repo, tracked, own: isOptedIn(repo), moved: isOptedIn('else/where')};
  appendFileSync(process.env.ASKED, JSON.stringify(asked) + '\n');
  if (name === 'closed') return {repo, project, skipped: true, reason: 'private', events: []};
  return {
    ...{repo, project, events: [], errors: [], summary: {events: 0}, snapshot: {repo}},
    ...(tracked
      ? {}
      : {withheld: {what: '2 unpublished security advisories', url: 'https://x.test/a'}})
  };
};

const standInGh = () => {
  const args = process.argv.slice(2).join(' ');
  if (args.startsWith('repo list')) {
    const of = name => ({name, nameWithOwner: `me/${name}`, isArchived: false, isFork: false});
    console.log(JSON.stringify(['open', 'listed'].map(name => ({...of(name), isPrivate: false}))));
  } else if (/\buser$/.test(args)) console.log('{"login": "me"}');
  else if (args.includes('repos/')) console.log('{"private": true}');
};

test('an admin’s list alone opens what a repository shows to a few, and what is left out is said', async () => {
  const plugin = pluginWith('gated', null);
  const lib = join(plugin, 'scripts', 'lib');
  writeFileSync(
    join(lib, 'github.mjs'),
    `export const renderBrief = () => 'the brief';\nexport const eventLine = () => '';\nexport const collectRepo = ${collector};\n`
  );
  writeFileSync(
    join(lib, 'queue.mjs'),
    readFileSync(join(lib, 'queue.mjs'), 'utf8').replace(
      /export const queueOf.*/,
      "export const queueOf = async (_, project) => ({trackers: {trackers: project === 'closed' ? [{kind: 'github', ref: 'org/closed'}] : []}});"
    )
  );
  const bin = join(work, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}\n(${standInGh})();\n`, {mode: 0o755});

  const lists = {listed: ['https://GitHub.com/me/listed'], closed: 'github.com/org/closed'};
  const settingsOf = folder => {
    const project = folder.split('/')[1];
    if (!(project in lists)) return [];
    return [{path: `${folder}/settings.md`, frontmatter: {private_repositories: lists[project]}}];
  };
  const answers = {
    '/notes/projects/': () => ({files: ['closed/', 'listed/', 'open/']}),
    '/fleet/status': () => ({baselines: []}),
    '/notes/query': body => ({items: settingsOf(JSON.parse(body).folder)})
  };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const answer = answers[new URL(req.url, 'http://h').pathname]?.(body);
    res.writeHead(answer ? 200 : 404, {'content-type': 'application/json'});
    res.end(JSON.stringify(answer ?? {}));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const collect = (...args) =>
    new Promise(resolve => {
      const asked = join(work, `asked-${args.join('-').replace(/\W+/g, '-')}`);
      writeFileSync(asked, '');
      const child = spawn(process.execPath, [SCRIPT, 'collect', ...args], {
        env: {
          ...process.env,
          ASKED: asked,
          PATH: `${bin}${delimiter}${process.env.PATH}`,
          PROGRAM_CLERK_PLUGIN_ROOT: plugin,
          PROGRAM_CLERK_URL: `http://127.0.0.1:${server.address().port}`
        }
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', chunk => (stdout += chunk));
      child.stderr.on('data', chunk => (stderr += chunk));
      child.on('close', code => {
        const rows = readFileSync(asked, 'utf8').split(/\r?\n/).filter(Boolean);
        resolve({code, stdout, stderr, asked: rows.map(row => JSON.parse(row))});
      });
    });
  try {
    const fleet = await collect('--fleet', '--brief', '--no-packages');
    assert.equal(fleet.code, 0, fleet.stderr);
    const by = Object.fromEntries(fleet.asked.map(row => [row.repo, row]));
    const closed = {tracked: false, own: false, moved: false};
    assert.deepEqual(by['me/open'], {repo: 'me/open', ...closed});
    assert.deepEqual(by['me/listed'], {repo: 'me/listed', tracked: true, own: true, moved: false});
    assert.deepEqual(
      by['org/closed'],
      {repo: 'org/closed', ...closed},
      'a tracker entry opens none'
    );
    assert.match(fleet.stderr, /org\/closed: skipped \(private/);
    assert.match(
      fleet.stdout,
      /the brief\n[^]*me\/open: left out 2 unpublished security advisories, .*https:\/\/x\.test\/a/
    );
    assert.doesNotMatch(fleet.stdout, /me\/listed: left out/);

    const packages = await collect('--repo', 'org/closed', '--packages-only');
    assert.match(packages.stdout, /"skipped": true/, 'nor for the packages alone');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
