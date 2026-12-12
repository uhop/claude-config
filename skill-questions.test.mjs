// Run: node --test skill-questions.test.mjs
//
// An agent copies a skill's AskUserQuestion template into a call, and the tool refuses the whole
// call for an option field it does not know.

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const root = new URL('.', import.meta.url);
const OPTION_FIELDS = new Set(['label', 'description']);

const templatesIn = text =>
  [...text.matchAll(/AskUserQuestion\(\{([\s\S]*?)\n\s*\}\)/g)].map(match => match[1]);

const unknownFields = template => {
  const bare = template.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  const options = /options: \[([\s\S]*)\]/.exec(bare)?.[1] ?? '';
  return [...options.matchAll(/(\w+):/g)]
    .map(match => match[1])
    .filter(field => !OPTION_FIELDS.has(field));
};

test('a field the tool refuses is found, and a word before a colon in the text is not', () => {
  const template = option => `AskUserQuestion({\n  options: [\n    {${option}},\n  ],\n})`;
  const fieldsOf = option => templatesIn(template(option)).flatMap(unknownFields);
  assert.deepEqual(fieldsOf('label: "a", preview: "b"'), ['preview']);
  assert.deepEqual(fieldsOf('label: "a", description: "preview: b"'), []);
});

test("every skill's question template uses the fields the tool takes", () => {
  const files = execFileSync('git', ['ls-files', '--', 'skills/*.md'], {
    cwd: root,
    encoding: 'utf8'
  })
    .trim()
    .split(/\r?\n/);
  const found = files.flatMap(file =>
    templatesIn(readFileSync(new URL(file, root), 'utf8')).map(template => ({file, template}))
  );
  assert.ok(found.length > 0);
  assert.deepEqual(
    found.flatMap(({file, template}) => unknownFields(template).map(field => `${file}: ${field}`)),
    []
  );
});
