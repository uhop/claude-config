// Pins /pc-reorg's pure layer against the shapes the 2026-10-27 reorganization of apodict's
// learnings met. Run: node --test skills/pc-reorg/

import {test} from 'node:test';
import assert from 'node:assert/strict';

import {
  splitNote,
  splitPiece,
  shardRows,
  checkResult,
  mergeResults,
  oversized,
  placeOf,
  aboutBody,
  buildPieces,
  byDate,
  estimateOf,
  frontmatterOf,
  homeOf,
  settleOf,
  shardText,
  tailRows
} from './reorg-lib.mjs';

const NOTE = `---
title: x — Learnings
tags:
  - x
---
Reusable patterns. See [[projects/x/decisions]].

- **A preamble lesson (2026-07-20).** Kept in unit 0.

## 2026-08-01 — first session

- one

## A dated lesson in its heading (2026-08-05, D12)

\`\`\`markdown
## not a heading: inside a fence
\`\`\`

## A heading with no date

- inherits 2026-08-05
`;

test('splitNote: the opening block is unit 0, a fenced heading splits nothing, dates inherit', () => {
  const {frontmatter, rows} = splitNote(NOTE);
  assert.match(frontmatter, /^---\ntitle: x — Learnings\n/);
  assert.deepEqual(
    rows.map(r => [r.n, r.date]),
    [
      [0, '2026-07-20'],
      [1, '2026-08-01'],
      [2, '2026-08-05'],
      [3, '2026-08-05']
    ]
  );
  assert.equal(rows[0].head, '(opening block)');
  assert.match(rows[2].text, /## not a heading: inside a fence/);
  assert.equal(rows[1].bytes, Buffer.byteLength(rows[1].text));
});

test('splitNote: an empty opening block is no unit', () => {
  const {rows} = splitNote('---\ntitle: t\n---\n\n## 2026-09-01 only\n\n- a\n');
  assert.deepEqual(
    rows.map(r => r.n),
    [1]
  );
});

const PIECE = `---
title: "x learnings: harvester"
---
Live lessons on the harvester.

- First lesson, two lines
  continued here. *(§12, 2026-08-08; half-saved: corpus note (a dated report))*
- Second lesson with a fence:
  \`\`\`js
  - not a bullet
  \`\`\`
  *(§40, 2026-09-01; §41, 2026-09-02)*
- Third, no tail, dated 2026-10-01.
`;

test('splitPiece: bullets with continuations, fences masked, tails kept for provenance', () => {
  const {rows: all} = splitPiece(PIECE);
  assert.equal(all[0].n, 0);
  assert.equal(all[0].text, 'Live lessons on the harvester.');
  const rows = all.slice(1);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].tail, '§12, 2026-08-08; half-saved: corpus note (a dated report)');
  assert.equal(rows[0].date, '2026-08-08');
  assert.match(rows[1].text, /- not a bullet/);
  assert.equal(rows[1].tail, '§40, 2026-09-01; §41, 2026-09-02');
  assert.equal(rows[2].tail, null);
  assert.equal(rows[2].date, '2026-10-01');
});

test('splitPiece: every line is in a unit, a heading alone with the bullet after it', () => {
  const body =
    '## Harvester\n\n- One. (2026-11-01)\n\n## A trap (2026-11-02)\n\nProse on the trap.\n\n- A detail.\n\n## Bare\n\n- Two.\n\n## Last\n\nMore prose.\n';
  const {rows} = splitPiece(`---\ntitle: t\n---\n${body}`);
  assert.deepEqual(
    rows.map(r => [r.n, r.date, r.tail, r.text]),
    [
      [1, '2026-11-01', '2026-11-01', '## Harvester\n\n- One. (2026-11-01)'],
      [2, '2026-11-02', null, '## A trap (2026-11-02)\n\nProse on the trap.'],
      [3, null, null, '- A detail.'],
      [4, null, null, '## Bare\n\n- Two.'],
      [5, null, null, '## Last\n\nMore prose.']
    ]
  );
  assert.equal(rows.map(r => r.text).join('\n\n') + '\n', body);
  assert.deepEqual(
    splitPiece('No bullet here.\n\nNor here.\n').rows.map(r => [r.n, r.text]),
    [[0, 'No bullet here.\n\nNor here.']]
  );
});

test('splitPiece: the footer a supersede adds is no part of the lesson before it', () => {
  const footer = '> Supersedes [[projects/x/learnings/archive/2026/p]].';
  const {rows} = splitPiece(
    `- One. *(§3, 2026-10-01)*\n\n${footer}\n- Two. (2026-12-01)\n- Quoted:\n\n\`\`\`\n${footer}\n\`\`\`\n`
  );
  assert.deepEqual(
    rows.map(r => [r.tail, r.text]),
    [
      ['§3, 2026-10-01', '- One. *(§3, 2026-10-01)*'],
      ['2026-12-01', '- Two. (2026-12-01)'],
      [null, `- Quoted:\n\n\`\`\`\n${footer}\n\`\`\``]
    ]
  );
});

test('splitPiece: a bullet or a heading inside a fence opens no unit', () => {
  const {rows} = splitPiece('- One:\n\n```md\n- not a bullet\n\n## not a heading\n```\n\n- Two.\n');
  assert.deepEqual(
    rows.map(r => r.text),
    ['- One:\n\n```md\n- not a bullet\n\n## not a heading\n```', '- Two.']
  );
});

test("splitPiece: a session's own dated citation is the bullet's tail, a parenthesis without a date is not", () => {
  const {rows} = splitPiece(
    '- A rule. (2026-11-03, D568)\n- A rule, dotted. (2026-11-02, D560.)\n- Another (2026-11-10, D621, D623).\n- None (as in D5).\n- Inside (2026-11-04) only.\n'
  );
  assert.deepEqual(
    rows.map(r => r.tail),
    ['2026-11-03, D568', '2026-11-02, D560', '2026-11-10, D621, D623', null, null]
  );
});

test('shardRows: contiguous, disjoint, complete, and bounded unless one unit is larger', () => {
  const rows = [5, 5, 5, 12, 3, 3].map((bytes, n) => ({n, bytes}));
  const shards = shardRows(rows, 10);
  assert.deepEqual(
    shards.map(s => s.map(r => r.n)),
    [[0, 1], [2], [3], [4, 5]]
  );
  assert.deepEqual(shards.flat(), rows);
});

const result = (over = {}) => ({
  sections: 2,
  bullets: 3,
  counts: {A: 1, A_weak: 0, B: 0, C: 1, D: 1, E: 0},
  bytes: {A: 10, A_weak: 0, B: 0, C: 20, D: 30, E: 0},
  keep: [
    {
      n: 4,
      date: '2026-09-01',
      class: 'D',
      subject: 'harvester',
      text: 'Lesson.',
      evidence: 'none found'
    }
  ],
  defects: ['a.js:1 is stale'],
  ...over
});

test('checkResult: counts must sum to bullets, keep items need class, text, subject', () => {
  assert.deepEqual(checkResult(result(), 's'), []);
  assert.match(checkResult(result({bullets: 4}), 's')[0], /counts sum to 3, bullets say 4/);
  const bad = result({keep: [{n: 1, class: 'A', text: 'x'.repeat(601), subject: ''}]});
  const problems = checkResult(bad, 's').join('\n');
  assert.match(problems, /class A is not/);
  assert.match(problems, /601 characters/);
  assert.match(problems, /no subject/);
});

test('mergeResults: sums shards, numbers keep items, refuses a bad shard', () => {
  const merged = mergeResults([
    {name: 'light-1', result: result()},
    {name: 'light-2', result: result()}
  ]);
  assert.equal(merged.bullets, 6);
  assert.equal(merged.counts.D, 2);
  assert.equal(merged.bytes.C, 40);
  assert.deepEqual(
    merged.keep.map(k => [k.id, k.shard]),
    [
      [0, 'light-1'],
      [1, 'light-2']
    ]
  );
  assert.equal(merged.defects.length, 2);
  assert.throws(() => mergeResults([{name: 'x', result: result({bullets: 9})}]), RangeError);
});

const KEEP = [
  {id: 0, n: 30, date: '2026-09-20', class: 'D', text: 'Later lesson.', evidence: ''},
  {
    id: 1,
    n: 7,
    date: '2026-08-04',
    class: 'A_weak',
    text: 'Half-saved.',
    evidence: 'Only home: tests/a.test.js:9. Not elsewhere.'
  },
  {
    id: 2,
    n: 8,
    date: '2026-08-05',
    class: 'E',
    text: 'Unsure.',
    evidence: 'Unsure whether live. Settled when the queue item ships (then B).'
  },
  {id: 3, n: 31, date: '2026-09-21', class: 'D', text: 'Same as 0.', evidence: ''}
];

test('buildPieces: dated order, merged sources cited, half-saved and unsure annotated', () => {
  const plan = {pieces: [{name: 'core', items: [0, 1, 2]}], merges: [{drop: 3, into: 0}]};
  const [piece] = buildPieces(KEEP, plan);
  assert.equal(piece.items, 3);
  assert.equal(
    piece.body,
    '- Half-saved. *(§7, 2026-08-04; half-saved: tests/a.test.js:9)*\n' +
      '- Unsure. *(§8, 2026-08-05; unsure: settled when the queue item ships (then B))*\n' +
      '- Later lesson. *(§30, 2026-09-20; §31, 2026-09-21)*\n'
  );
});

test('buildPieces: an item placed twice or nowhere is refused', () => {
  assert.throws(
    () => buildPieces(KEEP, {pieces: [{name: 'a', items: [0, 1, 2, 3, 0]}]}),
    /placed twice/
  );
  assert.throws(
    () => buildPieces(KEEP, {pieces: [{name: 'a', items: [0, 1]}]}),
    /placed nowhere: 2, 3/
  );
});

test('buildPieces: piece mode keeps a bullet’s own citation and replaces its annotation', () => {
  const sources = {1: {tail: '§12, 2026-08-08; half-saved: corpus note'}};
  const keep = [{id: 0, n: 1, date: '2026-08-08', class: 'D', text: 'Now live.', evidence: ''}];
  const [piece] = buildPieces(keep, {pieces: [{name: 'p', items: [0]}]}, {sources});
  assert.equal(piece.body, '- Now live. *(§12, 2026-08-08)*\n');
});

test('a piece keeps its place in its folder: its order, and a heading of its own', () => {
  const place = placeOf('---\ntitle: "Old"\ngrouped: true\nsequence_key: 7\n---\n');
  assert.deepEqual(place, {grouped: true, sequence_key: 7});
  assert.deepEqual(placeOf('---\ntitle: t\nagent:\n  summary: "grouped: true"\n---\n'), {});
  const plan = {
    pieces: [
      {name: 'a', title: 'Piece A', tags: ['x'], summary: 's', keyConcepts: ['k'], items: [0, 3]},
      {name: 'b', title: 'Piece B', tags: ['x'], summary: 's', keyConcepts: ['k'], items: [1, 2]}
    ]
  };
  const [a, b] = buildPieces(KEEP, plan, {place, sources: {}});
  assert.match(a.body, /^## Piece A\n\n- Later lesson\./);
  assert.match(b.body, /^## Piece B\n\n- Half-saved\./);
  assert.match(buildPieces(KEEP, plan, {sources: {}})[0].body, /^- Later lesson\./);
  const where = {folder: 'projects/x/learnings'};
  const fm = frontmatterOf(plan.pieces[1], {...where, place});
  assert.equal(fm.grouped, true);
  assert.equal(fm.sequence_key, 7);
  assert.equal(fm.title, 'Piece B');
  assert.deepEqual(fm.agent.key_concepts, ['k']);
  assert.deepEqual(fm.related, ['[[projects/x/learnings]]']);
  assert.ok(!('grouped' in frontmatterOf(plan.pieces[1], where)));
});

test("aboutBody: the plan's text, then the legend the pieces no longer carry", () => {
  const body = aboutBody(
    'Atomized from `projects/x/learnings.md` on 2026-12-11.\n\n\n',
    'projects/x/learnings'
  );
  assert.match(
    body,
    /^Atomized from `projects\/x\/learnings\.md` on 2026-12-11\.\n\n## Reading it\n\n/
  );
  assert.match(body, /filePrefix: "projects\/x\/learnings\/"/);
  for (const term of ['`§n`', '`§0`', '*half-saved*', '*unsure*'])
    assert.ok(body.includes(term), term);
  assert.ok(body.endsWith('.\n'));
});

test('oversized: the section a split would leave past the bound', () => {
  const note = text => splitNote(text).rows;
  const long = 'x'.repeat(300);
  assert.equal(oversized(note(`## A\n\na\n\n## B\n\nb\n`), 200), null);
  assert.equal(oversized(note(`## A\n\na\n\n## B\n\n${long}\n`), 200).head, 'B');
  assert.equal(oversized(note(`${long}\n\n## A\n\na\n`), 200).head, '(opening block)');
  assert.equal(oversized(note(`## A\n\n${long}\n\n## B\n\n${long}y\n`), 200).head, 'B');
  const [row] = note(`## A\n\n${long}\n`);
  assert.equal(oversized([row], row.bytes), null);
});

const pieceMode = (tail, item) =>
  buildPieces(
    [{id: 0, n: 1, date: '2026-11-03', class: 'D', text: 'Live.', evidence: '', ...item}],
    {pieces: [{name: 'p', items: [0]}]},
    {sources: {1: {tail}}}
  )[0].body;

test('buildPieces: piece mode drops an old note that opens its citation', () => {
  const again = {class: 'A_weak', evidence: 'Only home: b.js:2.'};
  assert.equal(
    pieceMode('half-saved: `mayReach` in a.js; and its test', again),
    '- Live. *(2026-11-03; half-saved: b.js:2)*\n'
  );
  assert.equal(pieceMode('unsure: whether it holds', {}), '- Live. *(2026-11-03)*\n');
});

test('buildPieces: piece mode never cites a bullet number as a section', () => {
  assert.equal(pieceMode(null, {}), '- Live. *(2026-11-03)*\n');
  assert.equal(pieceMode('2026-11-03, D568', {}), '- Live. *(2026-11-03, D568)*\n');
  assert.equal(pieceMode(null, {date: null}), '- Live.\n');
  assert.equal(
    pieceMode(null, {date: null, class: 'A_weak', evidence: 'Only home: b.js:2.'}),
    '- Live. *(half-saved: b.js:2)*\n'
  );
});

test('homeOf: a home is never cut inside a phrase', () => {
  assert.equal(
    homeOf("Only home: notes/a.md:28 ('a reader that skips it; finds no map'). Not elsewhere."),
    "notes/a.md:28 ('a reader that skips it; finds no map')"
  );
  assert.equal(
    homeOf('Only home: a.md (169 facts, "a full run. It was stopped"); b.md.'),
    'a.md (169 facts, "a full run. It was stopped")'
  );
  assert.equal(homeOf('Only home: "one; two" in `a; b`; and c.js.'), '"one; two" in `a; b`');
  assert.equal(
    homeOf('Only home: the "wait ... what" test... in a.js. Not b.'),
    'the "wait ... what" test... in a.js'
  );
  assert.equal(homeOf('Only homes: a.js:1, b.js:2 and c.js:3.'), 'a.js:1, b.js:2 and c.js:3');
  const items = ['one', 'two', 'three', 'four'].map(name => `${name}.js (${'x'.repeat(60)})`);
  assert.equal(homeOf(`Only homes: ${items.join(', ')}`), `${items.slice(0, 2).join(', ')} …`);
  const long = `one.js (${'y, '.repeat(70)}y)`;
  assert.equal(homeOf(`Only homes: ${long}, two.js`), `${long} …`);
  assert.equal(homeOf(`Only home: ${long}`), long);
});

// tokens spent and minutes taken, as the queue recorded each run
test('estimateOf is within a fifth of every real run', () => {
  for (const [mode, kb, tokens, minutes] of [
    ['note', 697, 2_300_000, 27],
    ['piece', 22, 297_586, 18.9],
    ['piece', 20, 300_272, 19.1],
    ['piece', 20, 289_981, 19]
  ]) {
    const estimate = estimateOf(mode, kb * 1024);
    for (const [named, got, want] of [
      ['tokens', estimate.tokens, tokens],
      ['minutes', estimate.wallMinutes, minutes]
    ])
      assert.ok(
        Math.abs(got / want - 1) < 0.2,
        `${mode} ${kb} KB ${named}: ${got} against ${want}`
      );
  }
});

test('homeOf and settleOf read the evidence the triage agents write', () => {
  assert.equal(
    homeOf('Only homes: the comment at bin/a.js:3; and D9.'),
    'the comment at bin/a.js:3'
  );
  assert.equal(
    settleOf('Settle by timing one run: minutes means B.'),
    'settled by timing one run: minutes means B'
  );
  assert.equal(settleOf('Unsure whether it is live'), 'it is live');
});

test('tailRows: the sections appended since the plan, numbered after it (vault-storage D546)', () => {
  const planned = '---\ntitle: x\nupdated: 2026-10-28\n---\nIntro.\n\n## A (2026-10-01)\n\nOne.\n';
  const current =
    '---\ntitle: x\nupdated: 2026-10-29\n---\nIntro.\n\n## A (2026-10-01)\n\nOne.\n\n## B (2026-10-29)\n\nTwo.\n\n## C\n\nThree.\n';
  const rows = tailRows('note', planned, current, 7);
  assert.deepEqual(
    rows.map(r => [r.n, r.head, r.date, r.text]),
    [
      [8, 'B (2026-10-29)', '2026-10-29', '## B (2026-10-29)\n\nTwo.'],
      [9, 'C', '2026-10-29', '## C\n\nThree.']
    ],
    'the frontmatter changed with the append and is no change of the body'
  );
  assert.deepEqual(tailRows('note', planned, planned, 7), [], 'nothing appended, no rows');
  assert.throws(() => tailRows('note', planned, `${planned}More of A.\n`, 7), {
    name: 'RangeError',
    message: /continues the last section/
  });
  assert.throws(() => tailRows('note', planned, planned.replace('One.', 'Edited.'), 7), {
    name: 'RangeError',
    message: /changed in place/
  });
});

test('tailRows: the bullets a piece gained, and a bullet continued refused', () => {
  const planned = '---\ntitle: p\n---\n- **One.** a.\n- **Two.** b.\n';
  const rows = tailRows('piece', planned, `${planned}- **Three.** c.\n  more of three.\n`, 2);
  assert.deepEqual(
    rows.map(r => [r.n, r.text]),
    [[3, '- **Three.** c.\n  more of three.']]
  );
  assert.throws(() => tailRows('piece', planned, `${planned}  more of two.\n`, 2), {
    name: 'RangeError',
    message: /continues the last bullet/
  });
});

test('tailRows: a section appended to a piece is a unit, and text under no heading is refused', () => {
  const planned = '---\ntitle: p\n---\n## P\n\n- **One.** a.\n';
  assert.deepEqual(
    tailRows('piece', planned, `${planned}\n## New (2026-12-01)\n\nProse.\n`, 1).map(r => [
      r.n,
      r.date,
      r.text
    ]),
    [[2, '2026-12-01', '## New (2026-12-01)\n\nProse.']]
  );
  assert.throws(() => tailRows('piece', planned, `${planned}\nMore prose.\n`, 1), {
    name: 'RangeError',
    message: /continues the last bullet/
  });
});

test('shardText: each unit under its number and date, as prepare and rebase write them', () => {
  assert.equal(
    shardText(
      [
        {n: 4, date: '2026-10-29', text: '## X\nx'},
        {n: 5, date: null, text: '## Y\ny'}
      ],
      'SECTION'
    ),
    '=== SECTION 4 (2026-10-29) ===\n## X\nx\n\n=== SECTION 5 (undated) ===\n## Y\ny\n'
  );
});

test('byDate: the undated first, then the oldest, and units in order within a day', () => {
  const items = [
    {n: 7, date: '2026-09-02'},
    {n: 12, date: '2026-09-01'},
    {n: 3, date: '2026-09-02'},
    {n: 9, date: null}
  ];
  assert.deepEqual(
    items.toSorted(byDate).map(item => item.n),
    [9, 12, 3, 7]
  );
});
