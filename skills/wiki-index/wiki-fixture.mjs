// For tests: a scratch project whose wiki submodule carries an index that folds in the README, and
// a stand-in `npx` that builds an index from the text of the pages and files it is given. With
// NO_CACHE set it has no builder offline, and with NO_BUILDER none at all.

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import process from 'node:process';
import {fileURLToPath} from 'node:url';

const script = fileURLToPath(new URL('wiki-index.sh', import.meta.url));

const builder = () => {
  const {readdirSync, readFileSync, writeFileSync} = process.getBuiltinModule('node:fs');
  const {join} = process.getBuiltinModule('node:path');
  const args = process.argv.slice(2);
  const valuesOf = name => args.filter((_, i) => args[i - 1] === name);
  const {NO_BUILDER, NO_CACHE, npm_config_offline} = process.env;
  if (NO_BUILDER || (NO_CACHE && npm_config_offline)) process.exit(1);
  const [wiki] = valuesOf('--wiki');
  const [branch] = valuesOf('--branch');
  const [out = join(wiki, 'search-index.json')] = valuesOf('--out');
  const read = (page, file) => ({page, text: readFileSync(file, 'utf8')});
  const pages = readdirSync(wiki).filter(name => name.endsWith('.md'));
  const docs = [
    ...pages.sort().map(name => read(name.replace(/\.md$/, ''), join(wiki, name))),
    ...valuesOf('--file').map(file => read(`../blob/${branch}/${file}`, file))
  ];
  writeFileSync(out, JSON.stringify({v: 1, docs}));
};

export const wikiProject = t => {
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'wiki-project-')));
  t.after(() => rmSync(work, {recursive: true, force: true}));
  const env = {
    ...process.env,
    PATH: `${join(work, 'bin')}:${process.env.PATH}`,
    GIT_CONFIG_GLOBAL: '/dev/null'
  };
  const run = (cwd, command, ...args) => {
    const result = spawnSync(command, args, {cwd, encoding: 'utf8', env});
    assert.equal(result.status, 0, result.stderr);
  };
  const git = (cwd, ...args) =>
    run(
      cwd,
      'git',
      ...['user.name=t', 'user.email=t@example.invalid', 'protocol.file.allow=always'].flatMap(
        setting => ['-c', setting]
      ),
      ...args
    );

  mkdirSync(join(work, 'bin'));
  writeFileSync(join(work, 'bin/npx'), `#!/usr/bin/env node\n(${builder})();\n`, {mode: 0o755});

  const seed = join(work, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q');
  writeFileSync(join(seed, 'Home.md'), '# Home\n');
  writeFileSync(
    join(seed, 'search-index.json'),
    JSON.stringify({v: 1, docs: [{page: 'Home'}, {page: '../blob/main/README.md'}]})
  );
  git(seed, 'add', '.');
  git(seed, 'commit', '-q', '-m', 'Seed.');
  git(work, 'clone', '-q', '--bare', seed, 'owner/demo.wiki.git');

  const project = join(work, 'demo');
  mkdirSync(project);
  git(project, 'init', '-q', '-b', 'main');
  writeFileSync(join(project, 'README.md'), '# demo\n');
  writeFileSync(join(project, 'package.json'), '{"name": "demo", "private": true}\n');
  git(project, 'submodule', '--quiet', 'add', join(work, 'owner/demo.wiki.git'), 'wiki');
  git(project, 'add', '.');
  git(project, 'commit', '-q', '-m', 'Start.');
  run(project, script, 'wiki');

  return {project, env};
};
