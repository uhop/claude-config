// Run: node --test skills/release-check/sidecar-exports.test.mjs
// The comparison is tsc's, so these tests run the real one, linked where a project installs its own.

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import process from 'node:process';

const DIGEST = new URL('release-digest.mjs', import.meta.url).pathname;

const tsc = process.env.PATH.split(path.delimiter)
  .map(dir => path.join(dir, 'tsc'))
  .find(existsSync);

const project = (t, files, {installed = true} = {}) => {
  const work = mkdtempSync(path.join(tmpdir(), 'sidecar-exports-test-'));
  t.after(() => rmSync(work, {recursive: true, force: true}));
  const dir = path.join(work, 'project');
  const temp = path.join(work, 'temp');
  mkdirSync(temp);
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(dir, rel)), {recursive: true});
    writeFileSync(path.join(dir, rel), text);
  };
  write('package.json', '{"name": "p", "private": true, "type": "module"}\n');
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  if (installed) {
    assert.ok(tsc, 'no tsc on PATH: npm install --global typescript');
    mkdirSync(path.join(dir, 'node_modules/.bin'), {recursive: true});
    symlinkSync(tsc, path.join(dir, 'node_modules/.bin/tsc'));
  }
  const out = spawnSync('node', [DIGEST, dir, '--no-network'], {
    encoding: 'utf8',
    env: {...process.env, TMPDIR: temp}
  });
  assert.equal(out.stderr, '');
  return {
    exports: JSON.parse(out.stdout).checks.sidecarExports,
    left: [...readdirSync(temp), ...readdirSync(path.join(dir, 'src'))]
  };
};

const exportsOf = (...args) => project(...args).exports;

test('modules that match pass, none of them runs, and nothing is left behind', t => {
  const {exports, left} = project(t, {
    'src/a.js': "throw new Error('ran');\nexport const a = 1;\nexport default a;\n",
    'src/a.d.ts': 'export declare const a: number;\nexport default a;\nexport type A = number;\n',
    'src/bin.js': '#!/usr/bin/env node\nprocess.exit(5);\n',
    'src/bin.d.ts': 'export {};\n'
  });
  assert.deepEqual(exports, {
    status: 'ok',
    compared: 2,
    undeclared: [],
    unexported: [],
    unread: []
  });
  assert.deepEqual(left, ['a.d.ts', 'a.js', 'bin.d.ts', 'bin.js']);
});

test('an export the sidecar lacks is an action, one that `export *` brings in too', t => {
  const e = exportsOf(t, {
    'src/index.js': "export * from './defs.js';\nexport * from 'dep';\nexport const own = 1;\n",
    'src/index.d.ts': 'export declare const own: number;\n',
    'src/defs.js': 'export const isB = 1;\nexport const isA = 1;\n',
    'src/defs.d.ts': 'export declare const isA: number;\nexport declare const isB: number;\n',
    'node_modules/dep/package.json': '{"name": "dep", "type": "module", "exports": "./i.js"}\n',
    'node_modules/dep/i.js': 'export const fromDep = 1;\n',
    'node_modules/dep/i.d.ts': 'export declare const fromDep: number;\n'
  });
  assert.equal(e.status, 'action');
  assert.deepEqual(e.undeclared, [{file: 'src/index.js', names: ['fromDep', 'isA', 'isB']}]);
  assert.deepEqual(e.unexported, []);
});

test('a declared name the module lacks is an action', t => {
  const e = exportsOf(t, {
    'src/a.js': 'class Match {}\nexport const match = () => new Match();\n',
    'src/a.d.ts': 'export declare class Match {}\nexport declare const match: () => Match;\n'
  });
  assert.equal(e.status, 'action');
  assert.deepEqual(e.undeclared, []);
  assert.deepEqual(e.unexported, [{file: 'src/a.js', names: ['Match']}]);
});

test('a class declared as a type alone, a default, and a renamed export are each named', t => {
  const e = exportsOf(t, {
    'src/a.js':
      'export class C {}\nconst d = 1;\nexport default d;\nexport {d as e, d as \'odd "name"\'};\n',
    'src/a.d.ts': 'export interface C {}\n'
  });
  assert.deepEqual(e.undeclared, [{file: 'src/a.js', names: ['C', 'default', 'e', 'odd "name"']}]);
});

test('every name of a long list is given', t => {
  const names = Array.from({length: 200}, (_, i) => `aLongEnoughName${i + 100}`);
  const e = exportsOf(t, {
    'src/a.js': names.map(name => `export const ${name} = 1;\n`).join(''),
    'src/a.d.ts': 'export {};\n'
  });
  assert.deepEqual(e.undeclared, [{file: 'src/a.js', names}]);
});

test('an `export *` that does not resolve hides names on both sides, so it is an error', t => {
  const e = exportsOf(t, {
    'src/a.js': "export * from 'missing';\n",
    'src/a.d.ts': "export * from 'missing';\n",
    'src/b.js': "export * from 'untyped';\n",
    'src/b.d.ts': "export * from 'untyped';\n",
    'node_modules/untyped/package.json':
      '{"name": "untyped", "type": "module", "exports": "./i.js"}\n',
    'node_modules/untyped/i.js': 'export const u = 1;\n'
  });
  assert.equal(e.status, 'error');
  assert.deepEqual(e.unread, [
    {file: 'src/a.js', reason: "does not resolve: export * from 'missing';"},
    {file: 'src/b.js', reason: "does not resolve: export * from 'untyped';"}
  ]);
});

test('an import that does not resolve and hides no name is no finding', t => {
  const e = exportsOf(t, {
    'src/a.js': "import x from 'optional-peer';\nexport {y} from 'other-peer';\nexport {x};\n",
    'src/a.d.ts': 'export declare const x: number;\nexport declare const y: number;\n'
  });
  assert.equal(e.status, 'ok');
});

test('a file that does not parse stops the comparison, so it is an error', t => {
  const good = {'src/a.js': 'export const a = 1;\n', 'src/a.d.ts': 'export {};\n'};
  for (const [file, text] of [
    ['src/a.js', 'export const = 1;\n'],
    ['src/a.d.ts', 'export declare const a: ;\n']
  ]) {
    const e = exportsOf(t, {...good, [file]: text});
    assert.equal(e.status, 'error', file);
    assert.match(e.message, /compared nothing: .*error TS1/, file);
  }
});

test('with no tsc installed it is an error, and with no sidecar there is nothing to compare', t => {
  const bare = {installed: false};
  const js = {'src/a.js': 'export const a = 1;\n'};
  const e = exportsOf(t, {...js, 'src/a.d.ts': 'export {};\n'}, bare);
  assert.equal(e.status, 'error');
  assert.match(e.message, /npm ci/);
  assert.equal(exportsOf(t, js, bare).status, 'skip');
});
