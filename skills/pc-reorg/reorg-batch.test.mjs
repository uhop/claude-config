// reorg-batch.mjs against a stand-in server: what a reorganization writes in both modes, and what
// measure says of a note past its bound. Run: node --test skills/pc-reorg/

import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, test} from 'node:test';
import {fileURLToPath} from 'node:url';

const SCRIPT = fileURLToPath(new URL('./reorg-batch.mjs', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'reorg-batch-'));
after(() => rmSync(work, {recursive: true, force: true}));
const lib = join(work, 'plugin', 'scripts', 'lib');
mkdirSync(lib, {recursive: true});
writeFileSync(
  join(lib, 'common.mjs'),
  'export const NO_KEY = "no key";\n' +
    'export const connectionOf = env => ({base: env.PROGRAM_CLERK_URL, key: env.PROGRAM_CLERK_KEY});\n'
);
copyFileSync(
  fileURLToPath(new URL('../pc-notes/stand-in-http.mjs', import.meta.url)),
  join(lib, 'http.mjs')
);

// a second supersede of one path in a year: the server takes a dated slot
const ARCHIVED = 'projects/x/archive/2026/learnings-2026-12-11.md';

/** A server holding `notes` by path; `writes` keeps each supersede and PUT as it arrived. */
const serve = async (notes, {sizeBound = [], refuse, home} = {}) => {
  const writes = [];
  const answer = (req, url, body) => {
    const path = decodeURIComponent(url.pathname);
    if (path === '/system/lint')
      return {ok: true, totalIssues: 0, checks: {sizeBound: {samples: sizeBound}}};
    if (path === '/leases/claim') return {held: [], claimToken: 't'};
    if (path === '/projects/addresses')
      return {items: [{identity: 'github.com/o/short', name: 'renamed'}]};
    if (path === '/sections') {
      const prefix = url.searchParams.get('filePrefix');
      const held = Object.keys(notes).filter(p => p.startsWith(prefix));
      return {
        items: held.slice(Number(url.searchParams.get('offset'))).map(filePath => ({filePath}))
      };
    }
    if (path === '/notes/supersede') {
      writes.push({...body, path: body.newPath, ifMatch: req.headers['if-match']});
      return {old: {path: ARCHIVED}, new: {path: body.newPath}};
    }
    if (req.method === 'PUT' && path === `/notes/${refuse}`) return null;
    if (req.method === 'PUT') writes.push({...body, path: path.slice('/notes/'.length)});
    if (req.method === 'GET' && path.startsWith('/notes/'))
      return path.endsWith('/') ? {files: []} : (notes[path.slice('/notes/'.length)] ?? null);
    return {};
  };
  const server = createServer((req, res) => {
    let text = '';
    req.on('data', chunk => (text += chunk));
    req.on('end', () => {
      const value = answer(req, new URL(req.url, 'http://x'), text && JSON.parse(text));
      res.writeHead(value === null ? 404 : 200, {etag: '"e1"'});
      res.end(typeof value === 'string' ? value : JSON.stringify(value));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = {
    ...process.env,
    ...(home && {HOME: home}),
    PROGRAM_CLERK_PLUGIN_ROOT: join(work, 'plugin'),
    PROGRAM_CLERK_URL: `http://127.0.0.1:${server.address().port}`,
    PROGRAM_CLERK_KEY: 'k'
  };
  const run = (...args) =>
    new Promise((resolve, reject) =>
      execFile(process.execPath, [SCRIPT, ...args], {env}, (err, stdout, stderr) =>
        err ? reject(new Error(`${args[0]} exited ${err.code}: ${stderr}`)) : resolve(stdout)
      )
    );
  return {run, writes, close: () => new Promise(resolve => server.close(resolve))};
};

/** Takes `path` through every step, its agents' work done by `keep` and the plan given. */
const reorganize = async (notes, path, keep, plan, files = {}, refuse) => {
  const server = await serve(notes, {refuse});
  const dir = mkdtempSync(join(work, 'run-'));
  try {
    await server.run('prepare', path, `--out-dir=${dir}`);
    const [shard] = readdirSync(join(dir, 'shards'));
    const counts = {A: 0, A_weak: 0, B: 0, C: 0, D: keep.length, E: 0};
    const bullets = keep.length;
    writeFileSync(
      join(dir, 'out', shard.replace('.md', '.json')),
      JSON.stringify({sections: bullets, bullets, counts, bytes: counts, keep, defects: []})
    );
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    writeFileSync(join(dir, 'plan.json'), JSON.stringify(plan));
    await server.run('merge', `--dir=${dir}`);
    const plans = [`--dir=${dir}`, `--plan=${join(dir, 'plan.json')}`];
    await server.run('build', ...plans);
    const failure = await server.run('write', ...plans).then(
      () => null,
      err => err
    );
    if (failure && !refuse) throw failure;
    const text = readFileSync(join(dir, 'shards', shard), 'utf8');
    return {writes: server.writes, shard: text, dir, failure};
  } finally {
    await server.close();
  }
};

const lesson = (n, text) => ({n, date: '2026-12-01', class: 'D', subject: 's', text, evidence: ''});
const piece = (name, title, items) => ({
  name,
  title,
  tags: ['x'],
  summary: 'What it holds.',
  keyConcepts: ['k'],
  items
});

test('piece mode: every piece keeps the old one’s place, under a heading of its own', async () => {
  const {writes, shard} = await reorganize(
    {
      'projects/x/learnings/_about.md':
        '---\ntitle: x\n---\nAtomized from `projects/x/learnings.md`.\n',
      'projects/x/learnings/old.md':
        '---\ntitle: Old\ngrouped: true\nsequence_key: 7\n---\n## Old\n\n- One. (2026-12-01, D1)\n- Two.\n\n## A trap\n\nProse.\n'
    },
    'projects/x/learnings/old.md',
    [lesson(1, 'One.'), lesson(2, 'Two.'), lesson(3, 'Trap.')],
    {pieces: [piece('old', 'Old', [0]), piece('new', 'New', [1, 2])]}
  );
  assert.match(shard, /=== BULLET 3 \(undated\) ===\n## A trap\n\nProse\./);
  assert.deepEqual(
    writes.map(w => [w.path, w.frontmatter.grouped, w.frontmatter.sequence_key, w.body]),
    [
      ['projects/x/learnings/old.md', true, 7, '## Old\n\n- One. *(2026-12-01, D1)*\n'],
      [
        'projects/x/learnings/new.md',
        true,
        7,
        '## New\n\n- Two. *(2026-12-01)*\n- Trap. *(2026-12-01)*\n'
      ]
    ]
  );
  assert.equal(writes[0].ifMatch, '"e1"');
  assert.deepEqual(
    writes.map(w => w.frontmatter.related),
    [
      ['[[projects/x/learnings]]'],
      ['[[projects/x/learnings]]', '[[projects/x/archive/2026/learnings-2026-12-11]]']
    ],
    'the first piece has the link in the footer the server adds'
  );
});

test('note mode: the legend is in _about.md alone, and the pieces share no text', async () => {
  const {writes, dir} = await reorganize(
    {'projects/x/learnings.md': '---\ntitle: x\n---\n## A (2026-12-01)\n\nOne.\n\n## B\n\nTwo.\n'},
    'projects/x/learnings.md',
    [lesson(1, 'One.'), lesson(2, 'Two.')],
    {
      about: {...piece('', 'x — Learnings'), bodyFile: 'about.md'},
      pieces: [piece('a', 'A', [0]), piece('b', 'B', [1])]
    },
    {'about.md': 'Atomized from `projects/x/learnings.md` on 2026-12-11.\n'}
  );
  const [about, ...pieces] = writes;
  assert.equal(about.path, 'projects/x/learnings/_about.md');
  assert.deepEqual(about.frontmatter.agent.key_concepts, ['k']);
  assert.match(about.body, /^Atomized from [^]*\n## Reading it\n\n[^]*half-saved/);
  assert.equal(readFileSync(join(dir, 'pieces', '_about.md'), 'utf8'), about.body);
  assert.deepEqual(
    pieces.map(w => [w.path, 'grouped' in w.frontmatter, w.body]),
    [
      ['projects/x/learnings/a.md', false, '- One. *(§1, 2026-12-01)*\n'],
      ['projects/x/learnings/b.md', false, '- Two. *(§2, 2026-12-01)*\n']
    ]
  );
});

test('a piece named like another is refused before anything is written', async () => {
  const held = '---\ntitle: t\n---\n- One.\n- Two.\n';
  const notes = {
    'projects/x/learnings/_about.md':
      '---\ntitle: x\n---\nAtomized from `projects/x/learnings.md`.\n',
    'projects/x/learnings/old.md': held,
    'projects/x/learnings/sibling.md': held,
    'projects/x/learnings/archive/2026/free.md': held
  };
  const named = (a, b) =>
    reorganize(notes, 'projects/x/learnings/old.md', [lesson(1, 'One.'), lesson(2, 'Two.')], {
      pieces: [piece(a, 'A', [0]), piece(b, 'B', [1])]
    });
  await assert.rejects(
    named('old', 'sibling'),
    /build exited 3: [^]*sibling\.md is in the folder already/
  );
  await assert.rejects(named('old', 'old'), /build exited 3: [^]*two pieces are named old/);
  assert.equal((await named('old', 'free')).writes.length, 2, 'an archived name is free');
});

test('a write cut short leaves the missing pieces ready to put by hand', async () => {
  const notes = {'projects/x/learnings.md': '---\ntitle: x\n---\n## A\n\nOne.\n\n## B\n\nTwo.\n'};
  const {failure, dir} = await reorganize(
    notes,
    'projects/x/learnings.md',
    [lesson(1, 'One.'), lesson(2, 'Two.')],
    {
      about: {...piece('', 'x — Learnings'), bodyFile: 'about.md'},
      pieces: [piece('a', 'A', [0]), piece('b', 'B', [1])]
    },
    {'about.md': 'Atomized from `projects/x/learnings.md` on 2026-12-11.\n'},
    'projects/x/learnings/b.md'
  );
  assert.match(failure.message, /written 1 of 2 pieces/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'pieces', 'b.fm.json'), 'utf8')).related, [
    '[[projects/x/learnings]]',
    '[[projects/x/archive/2026/learnings-2026-12-11]]'
  ]);
});

test('measure: the remedy is lint’s own, and the note is not read', async () => {
  const move =
    'split it, then move whole items out of its "The calendar" section into a new "## " section';
  const row = (name, role, remedy) => ({
    filePath: `projects/x/${name}.md`,
    role,
    bytes: 3000,
    bound: 2048,
    remedy
  });
  // the server holds none of these notes, so a read of one fails the run
  const server = await serve(
    {},
    {
      sizeBound: [
        row('even', 'record', 'split'),
        row('big', 'record', move),
        row('learnings', 'lessons', 'split')
      ]
    }
  );
  try {
    const {over} = JSON.parse(await server.run('measure', '--json'));
    assert.deepEqual(
      over.map(o => [o.path, o.boundKb, o.remedy, 'tokens' in o]),
      [
        ['projects/x/even.md', 2, 'split', false],
        ['projects/x/big.md', 2, move, false],
        ['projects/x/learnings.md', 2, 'split', true]
      ]
    );
    const text = await server.run('measure');
    assert.ok(text.includes(`projects/x/big.md\n         ${move}\n`), text);
    assert.match(text, /learnings\.md\n +split; curating: ~/);
  } finally {
    await server.close();
  }
});

test('prepare finds the checkout by either name in either folder, and names ~/Open when there is none', async () => {
  const home = mkdtempSync(join(work, 'home-'));
  for (const at of [
    'Open/a',
    'Open/both',
    'Work/apodictum/b',
    'Work/apodictum/both',
    'Work/apodictum/short'
  ])
    mkdirSync(join(home, at), {recursive: true});
  const expected = {
    a: 'Open/a',
    b: 'Work/apodictum/b',
    both: 'Open/both',
    renamed: 'Work/apodictum/short',
    none: 'Open/none'
  };
  const notes = Object.fromEntries(
    Object.keys(expected).map(name => [
      `projects/${name}/learnings.md`,
      '---\ntitle: L\n---\n## 2026-12-01\n\n- **One.** Text.\n'
    ])
  );
  const server = await serve(notes, {home});
  try {
    for (const [name, at] of Object.entries(expected)) {
      const dir = mkdtempSync(join(work, 'run-'));
      await server.run('prepare', `projects/${name}/learnings.md`, `--out-dir=${dir}`);
      const {repo} = JSON.parse(readFileSync(join(dir, 'units.json'), 'utf8'));
      assert.equal(repo, join(home, at));
    }
  } finally {
    await server.close();
  }
});
