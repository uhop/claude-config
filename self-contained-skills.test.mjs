// Two skills are installed one folder at a time, so each holds all it runs.
// Run: node --test self-contained-skills.test.mjs

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import process from 'node:process';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const skills = fileURLToPath(new URL('./skills/', import.meta.url));
const SHIPPED = ['process-review', 'transcript-profile'];

for (const name of SHIPPED)
  test(`${name} passes its tests from its folder alone`, t => {
    const work = mkdtempSync(join(tmpdir(), 'one-skill-'));
    t.after(() => rmSync(work, {recursive: true, force: true}));
    cpSync(join(skills, name), join(work, name), {recursive: true});
    const tests = readdirSync(join(work, name)).filter(file => file.endsWith('.test.mjs'));
    assert.ok(tests.length > 0);
    const {NODE_TEST_CONTEXT: _, ...env} = process.env;
    const result = spawnSync(process.execPath, ['--test', ...tests], {
      cwd: join(work, name),
      encoding: 'utf8',
      env
    });
    assert.equal(result.status, 0, result.stdout.slice(-2000) + result.stderr);
  });

// The copies are one piece of knowledge, the shape of a transcript's row, so they change together.
test("each skill reads a transcript's row as /reflect does", () => {
  const codeOf = file =>
    readFileSync(join(skills, file), 'utf8')
      .split(/\r?\n/)
      .filter(line => !/^\s*\/\//.test(line))
      .join('\n');
  const original = codeOf('reflect/reflect-lib.mjs');
  for (const name of SHIPPED) {
    const copies = codeOf(`${name}/rows.mjs`)
      .trim()
      .split(/\n\n(?=\S)/);
    assert.ok(copies.length > 0);
    for (const copy of copies) assert.ok(original.includes(copy), `${name}/rows.mjs: ${copy}`);
  }
});
