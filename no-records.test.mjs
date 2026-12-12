// Skills, hooks, scripts, and documents hold no decision number, plan label, or quote of a person.
// Run: node --test no-records.test.mjs

import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

// A number or a label of the private notes, an attributed date, or an origin story.
const RECORD = new RegExp(
  [
    String.raw`\b[DQ]\d{1,4}\b`,
    String.raw`\bquestions? \d+`,
    String.raw`\barcs? \d+`,
    String.raw`\(\d{1,2}[a-z](?:-\d+[a-z]?)?[,)]`,
    String.raw`\b\d{1,2}[a-z]{1,2}(?:-\d+[a-z]?)+\b`,
    String.raw`\b(?:Eugene|[Rr]uled|[Rr]eflect|[Rr]eflect report),? \(?20\d\d-`,
    String.raw`\breports/20\d\d-`,
    String.raw`\(Origin:`
  ].join('|')
);
const QUOTE = /(?:^|[\s(])[_*]"/;

const isDocument = file => /\.md$/.test(file);
const JS_PROSE = /^\s*(?:\/\/|\/?\*|(?:await )?test\()|\s\/\/ /;
const HASH_PROSE = /^\s*#|\s# /;
// In code only the words for a reader count: a comment, a docstring, or a test's title.
const isProse = (file, line) =>
  isDocument(file) ||
  /\.py$/.test(file) ||
  (/\.m?js$/.test(file) ? JS_PROSE : HASH_PROSE).test(line);
// The style guide's digests quote the guide, and its examples are in italics.
const isDigest = file => file.startsWith('skills/writing-style/references/');

export const recordsIn = (file, text) =>
  text.split(/\r?\n/).flatMap((line, i) => {
    if (!isProse(file, line)) return [];
    const found = RECORD.test(line) || (isDocument(file) && !isDigest(file) && QUOTE.test(line));
    return found ? [`${file}:${i + 1}`] : [];
  });

test('a record is found in a document, a comment, and a title, and data is not read', () => {
  for (const line of [
    'It is read whole (8k).',
    'The parser decides (claude-config D43).',
    'Ruled 2026-08-19: one dash.',
    'Asked as question 228.',
    '(Origin: one bad release.)',
    'He said _"ship it"_ then.'
  ])
    assert.deepEqual(recordsIn('a.md', line), ['a.md:1'], line);
  assert.deepEqual(recordsIn('a.mjs', "// read by words (8i)\nconst a = 'D43';"), ['a.mjs:1']);
  assert.deepEqual(recordsIn('a.mjs', "test('it holds (D43)', () => {"), ['a.mjs:1']);
  assert.deepEqual(recordsIn('a.sh', 'x=1 # since D44'), ['a.sh:1']);
  assert.deepEqual(
    recordsIn('a.md', 'A date such as 2026-08-19, a size (8 KB), and "a term".'),
    []
  );
});

test('no skill, hook, script, or document holds a record of the private notes', () => {
  // The global CLAUDE.md explains labels, so it holds examples of them.
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8'
  })
    .split(/\r?\n/)
    .filter(file => /\.(?:md|mjs|js|sh|py|yml|tmpl)$|ignore$/.test(file))
    .filter(
      file => !['CLAUDE.md', 'no-records.test.mjs'].includes(file) && existsSync(root + file)
    );
  assert.ok(files.length > 100, `${files.length} files read`);
  assert.deepEqual(
    files.flatMap(file => recordsIn(file, readFileSync(root + file, 'utf8'))),
    []
  );
});
