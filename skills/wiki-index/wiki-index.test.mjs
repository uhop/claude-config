// The script against scratch repositories, with a stand-in `npx` that records its call. Run:
// node --test skills/wiki-index/wiki-index.test.mjs

import {after, before, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const script = fileURLToPath(new URL('wiki-index.sh', import.meta.url));

let work;
let project;
let wiki;
let call;
let built;

const env = () => ({
  ...process.env,
  PATH: `${join(work, 'bin')}:${process.env.PATH}`,
  CALL: call,
  BUILT: built,
  GIT_CONFIG_GLOBAL: '/dev/null'
});

const git = (cwd, ...args) => {
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
  const result = spawnSync('git', [...identity, '-c', 'protocol.file.allow=always', ...args], {
    cwd,
    encoding: 'utf8',
    env: env()
  });
  assert.equal(result.status, 0, result.stderr);
};

const run = (cwd, ...args) => spawnSync(script, args, {cwd, encoding: 'utf8', env: env()});

const writeIndex = (dir, ...pages) =>
  writeFileSync(
    join(dir, 'search-index.json'),
    JSON.stringify({v: 1, docs: pages.map((page, id) => ({id, page}))})
  );

// The stand-in writes its folder, then one argument a line, and copies `built` to an --out.
const builderCall = () => {
  const [cwd, ...args] = readFileSync(call, 'utf8').trimEnd().split(/\r?\n/);
  return {cwd, args: args.slice(args.indexOf('wiki-search-index@latest') + 1)};
};

before(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), 'wiki-index-')));
  call = join(work, 'call');
  built = join(work, 'built');
  mkdirSync(join(work, 'bin'));
  writeFileSync(
    join(work, 'bin/npx'),
    [
      '#!/bin/sh',
      'printf "%s\\n" "$PWD" "$@" >"$CALL"',
      'while [ $# -gt 0 ]; do',
      '  if [ "$1" = --out ]; then cp "$BUILT" "$2" || exit 1; fi',
      '  shift',
      'done',
      ''
    ].join('\n'),
    {mode: 0o755}
  );

  const seed = join(work, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q');
  writeFileSync(join(seed, 'Home.md'), '# Home\n');
  writeIndex(seed, 'Home');
  git(seed, 'add', '.');
  git(seed, 'commit', '-q', '-m', 'Seed.');
  git(work, 'clone', '-q', '--bare', seed, 'owner/demo.wiki.git');

  project = join(work, 'demo');
  wiki = join(project, 'wiki');
  mkdirSync(join(project, 'docs'), {recursive: true});
  git(project, 'init', '-q');
  git(project, 'submodule', '--quiet', 'add', join(work, 'owner/demo.wiki.git'), 'wiki');
  writeFileSync(join(project, 'README.md'), '# demo\n');
  writeFileSync(join(project, 'docs/api.md'), '# API\n');
});

beforeEach(() => {
  rmSync(call, {force: true});
  rmSync(built, {force: true});
});

after(() => rmSync(work, {recursive: true, force: true}));

test('a wiki that folds in no project file is rebuilt from its pages', () => {
  writeIndex(wiki, 'Home', 'Usage');
  const result = run(project);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(builderCall().args, ['--wiki', wiki, '--repo', 'owner/demo']);
});

test('the files an index folds in are passed on, from the project folder', () => {
  const pages = ['../blob/master/README.md', '../blob/master/docs/api.md'];
  writeIndex(wiki, 'Home', pages[0], pages[0], pages[1]);
  const result = run(work, 'demo/wiki');
  assert.equal(result.status, 0, result.stderr);
  const {cwd, args} = builderCall();
  assert.equal(cwd, project);
  assert.deepEqual(args.slice(0, 4), ['--wiki', wiki, '--repo', 'owner/demo']);
  assert.deepEqual(
    args.filter((_, i) => args[i - 1] === '--file'),
    ['README.md', 'docs/api.md']
  );
  assert.deepEqual([...new Set(args.filter((_, i) => args[i - 1] === '--branch'))], ['master']);
});

test('a folded-in file the project no longer has stops the rebuild', () => {
  writeIndex(wiki, 'Home', '../blob/main/GONE.md');
  const result = run(project);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /GONE\.md/);
  assert.equal(existsSync(call), false);
});

test('a standalone wiki clone stops before it drops a folded-in file', () => {
  const clone = join(work, 'standalone');
  git(work, 'clone', '-q', join(work, 'owner/demo.wiki.git'), clone);
  writeIndex(clone, 'Home', '../blob/main/README.md');
  const result = run(clone);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /README\.md/);
  assert.equal(existsSync(call), false);

  writeIndex(clone, 'Home');
  assert.equal(run(clone).status, 0);
});

test('an unreadable index stops the rebuild', () => {
  writeFileSync(join(wiki, 'search-index.json'), '<<<<<<< HEAD\n');
  const result = run(project);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /search-index\.json/);
  assert.equal(existsSync(call), false);
});

const indexText = () => readFileSync(join(wiki, 'search-index.json'), 'utf8');

test('a check passes an index a rebuild would leave as it is', () => {
  writeIndex(wiki, 'Home', '../blob/main/README.md');
  writeFileSync(built, indexText());
  const result = run(project, '--check');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /is current/);
  const {cwd, args} = builderCall();
  assert.equal(cwd, project);
  assert.equal(args[args.indexOf('--file') + 1], 'README.md');
});

test('a check names a stale index with a status of its own, and leaves it as it was', () => {
  writeIndex(wiki, 'Home');
  const before = indexText();
  writeFileSync(built, 'another index\n');
  const result = run(work, '--check', 'demo/wiki');
  assert.equal(result.status, 3, result.stderr);
  assert.match(result.stdout, /is stale/);
  assert.equal(indexText(), before);
  const {args} = builderCall();
  assert.equal(existsSync(args[args.indexOf('--out') + 1]), false);
});

test('a check whose builder did not run is neither current nor stale', () => {
  writeIndex(wiki, 'Home');
  const result = run(project, '--check');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not checked/);
});
