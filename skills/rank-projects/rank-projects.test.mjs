// Run: node --test skills/rank-projects/rank-projects.test.mjs

import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {fileURLToPath} from 'node:url';
import {
  bulletsOf,
  clip,
  datesIn,
  firedIn,
  postsIn,
  releaseWaitIn,
  shiftDay,
  unansweredIn
} from './rank-projects.mjs';

const script = fileURLToPath(new URL('./rank-projects.mjs', import.meta.url));
const work = mkdtempSync(path.join(os.tmpdir(), 'rank-projects-'));
after(() => rmSync(work, {recursive: true, force: true}));

const TODAY = '2026-12-26';
const daysIn = text => datesIn(text, TODAY).map(({day}) => day);

test('every day ahead in the window counts, however the text names it', () => {
  assert.deepEqual(daysIn('The read of 2026-12-30, then 2027-01-09.'), [
    '2026-12-30',
    '2027-01-09'
  ]);
  assert.deepEqual(daysIn('Next on 2027-01-10, or in 2027.'), []);
});

test('a day that has come counts only where something was due, or could start, then', () => {
  for (const text of [
    'due 2026-12-24',
    'The step is due from Thursday 2026-12-24 at 15:56',
    'so by Sunday, 2026-12-24',
    '**From 2026-12-24:** draw 40',
    'no earlier than 2026-12-24',
    '2026-12-24 at the earliest',
    '**2026-12-24** or later',
    'from 2026-12-26'
  ])
    assert.equal(daysIn(text).length, 1, text);
  for (const text of [
    'Filed 2026-12-24',
    'built on 2026-12-24',
    'until 2026-12-24',
    'due 2026-12-11'
  ])
    assert.deepEqual(daysIn(text), [], text);
});

test('a day inside a path or a longer name is no date', () => {
  assert.deepEqual(daysIn('plans/2026-12-30, 2026-12-30-backlog, and x-2026-12-30'), []);
});

test('a day is given once, with a sentence that holds it', () => {
  const text = `First. ${'word '.repeat(60)}from 2026-12-30 it runs. Then 2026-12-30 again.`;
  const [{said}, ...rest] = datesIn(text, TODAY);
  assert.deepEqual(rest, []);
  assert.match(said, /^….*from 2026-12-30 it runs/);
  assert.ok(said.length <= 220);
  assert.equal(datesIn('One. Due 2026-12-30. Two.', TODAY)[0].said, 'Due 2026-12-30.');
});

test('an ended wait is found, and one still to end is not', () => {
  assert.equal(
    firedIn('Old.\n**2026-12-25, the trigger has fired:** it is out.\nNew.')?.slice(-10),
    'it is out.'
  );
  for (const text of ['its trigger fired', 'so the wait ended', 'The wait is over.'])
    assert.ok(firedIn(text), text);
  for (const text of [
    'The trigger has not fired.',
    'Start once the trigger has fired.',
    'when its wait has ended',
    'Hold-and-wait over a pool'
  ])
    assert.equal(firedIn(text), null, text);
});

test('a wait on a release or an outside issue is found, and no other wait', () => {
  for (const text of [
    'Waits for: a Koa v4 pre-release that ships its own types.',
    '**Trigger:** a chezmoi release that closes the issue.',
    'Waits for: a jest 30 and a c8 above 9 with no open advisory.',
    'when a/b-c#2097 closes',
    'Until\nhttps://github.com/a/b/issues/53 is fixed'
  ])
    assert.ok(releaseWaitIn(text), text);
  for (const text of [
    'once GitHub has Macs again, and run the suite before each release',
    'Waits for a second stall. The release went out.',
    'when the plan is past 2026-12-30',
    'Released in 2.0, after a long wait'
  ])
    assert.equal(releaseWaitIn(text), null, text);
  assert.equal(
    releaseWaitIn('Before each release, test. Waits for: a Deno release. More.'),
    'Waits for: a Deno release.'
  );
});

test('the calendar gives the posts of the window that are not published', () => {
  const table = [
    '| Date | Lane | Post | Slug | State |',
    '|---|---|---|---|---|',
    '| 2026-12-24 | a | Gone | `g` | draft |',
    '| 2026-12-25 | a | Late | `l` | draft |',
    '| 2026-12-26 | a | Out | `o` | **PUBLISHED 2026-12-26** |',
    '| 2026-12-29 | a | Next | `n` | Text settled. |',
    '| 2027-01-10 | a | Far | `f` | draft |'
  ].join('\n');
  assert.deepEqual(
    postsIn(table, TODAY).map(({day, post}) => [day, post]),
    [
      ['2026-12-25', 'Late'],
      ['2026-12-29', 'Next']
    ]
  );
});

test('a thread waits when a person had its last word', () => {
  const thread = fields => ({
    state: 'open',
    author: 'ann',
    title: 'T',
    updatedAt: '2026-12-24T00:00:00Z',
    lastComment: null,
    ...fields
  });
  const github = {
    items: {
      1: thread({isPr: true}),
      2: thread({lastComment: {author: 'me'}}),
      3: thread({lastComment: {author: 'bob'}}),
      4: thread({author: 'me'}),
      5: thread({author: 'dependabot[bot]', bot: true}),
      6: thread({author: 'snyk-bot'}),
      7: thread({state: 'closed'})
    },
    discussions: {
      8: thread({closed: false, answered: null}),
      9: thread({closed: false, answered: true}),
      10: thread({closed: true, answered: null})
    }
  };
  assert.deepEqual(
    unansweredIn(github, 'me').map(({kind, n}) => `${kind} ${n}`),
    ['PR 1', 'issue 3', 'discussion 8']
  );
});

test('a log section splits into its top bullets, or its paragraphs', () => {
  assert.deepEqual(bulletsOf('- One\n  - inner\n- Two'), ['One\n  - inner', 'Two']);
  assert.deepEqual(bulletsOf('One.\n\nTwo.'), ['One.', 'Two.']);
  assert.deepEqual(bulletsOf(null), []);
  assert.equal(clip('a  b\nc', 4), 'a b…');
});

const plugin = path.join(work, 'plugin');
const lib = path.join(plugin, 'scripts', 'lib');
mkdirSync(lib, {recursive: true});
const MODULES = {
  'common.mjs': `export const NO_KEY = 'no key';
export const connectionOf = () => ({base: 'http://pc.test', key: 'k'});
export const sessionOf = () => 'me';
export const holderOf = id => 'host1/' + id;
`,
  'http.mjs': `import {readFileSync} from 'node:fs';
const routes = JSON.parse(readFileSync(process.env.ROUTES, 'utf8'));
export const request = async (conn, route) =>
  route in routes
    ? {status: 200, text: typeof routes[route] === 'string' ? routes[route] : JSON.stringify(routes[route])}
    : {status: 404, text: route};
`,
  'queue.mjs': `export const listAll = async api => JSON.parse((await api('/items')).text);
`,
  'digest.mjs': `export const readyIn = (items, plans) =>
  items
    .filter(i => i.section === 'backlog' && i.blocked_by.length === 0 && !i.takenBy)
    .map(({title}) => title)
    .sort((a, b) => plans.join().indexOf(a) - plans.join().indexOf(b));
`,
  'lease.mjs': `export const itemResource = (project, path) => 'item:' + project + '/' + path;
`,
  'pool.mjs': `export const pool = jobs => Promise.all(jobs.map(job => job()));
`
};
for (const [name, text] of Object.entries(MODULES)) writeFileSync(path.join(lib, name), text);

const run = routes => {
  const file = path.join(work, 'routes.json');
  writeFileSync(file, JSON.stringify(routes));
  return spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    env: {...process.env, PROGRAM_CLERK_PLUGIN_ROOT: plugin, ROUTES: file}
  });
};

const today = new Date().toLocaleDateString('sv-SE');
const soon = shiftDay(today, 3);
const at = new Date().toISOString();
const sections = (filter, offset = 0) =>
  `/sections?status=active&sort=filePath&order=asc&limit=100&offset=${offset}&${filter}`;
const PLANS = 'filePrefix=projects/&pathWords=plans&fields=filePath';
const ITEMS = 'type=queue-item&fields=filePath,body';

const item = (project, title, fields = {}) => ({
  project,
  title,
  section: 'backlog',
  blocked_by: [],
  path: `projects/${project}/queue/${title}.md`,
  ...fields
});
const project = (name, fields = {}) => ({
  project: name,
  counts: {inbox: 0, active: 0, backlog: 0, watching: 0},
  waits: null,
  working: [],
  ...fields
});

const items = [
  item('alpha', 'Second'),
  item('alpha', 'First'),
  item('alpha', 'Taken'),
  item('alpha', 'Watched', {section: 'watching'}),
  item('alpha', 'Pinned', {section: 'watching'}),
  item('busy', 'Held item', {section: 'watching'}),
  item('bare', 'Only')
];
const text = {
  Watched: `The trigger has fired: 2.0 is out. The check is due ${soon}.`,
  'Held item': 'Waits for: a Koa release.',
  Pinned: 'Waits for: a Deno release.'
};
const notes = items.map(({path: filePath, title}) => ({filePath, body: text[title] ?? 'Text.'}));
const ROUTES = {
  '/projects': {
    items: [
      project('alpha', {
        counts: {inbox: 0, active: 0, backlog: 3, watching: 1},
        working: [{holder: 'host1/me', since: at}]
      }),
      project('mail', {
        waits: {reports: 0, handoffs: 1, threads: 0, items: 0, since: '2026-12-20'}
      }),
      project('busy', {working: [{holder: 'host1/other', since: at}]}),
      project('bare', {counts: {inbox: 0, active: 0, backlog: 1, watching: 0}}),
      project('done')
    ]
  },
  '/items': items,
  '/leases?prefix=item:': {
    items: [{resource: 'item:alpha/projects/alpha/queue/Taken.md', holder: 'host1/other'}]
  },
  '/fleet/status?runs=0': {
    baselines: [
      {
        project: 'alpha',
        github: {
          ghUser: 'me',
          collectedAt: at,
          items: {
            7: {
              isPr: true,
              state: 'open',
              author: 'ann',
              title: 'Fix it',
              updatedAt: at,
              lastComment: null,
              htmlUrl: 'https://github.com/a/b/pull/7'
            }
          }
        },
        packages: {packages: [{name: 'alpha-pkg', npm: {week: {downloads: 1500}}}]}
      },
      {project: 'done', github: {collectedAt: '2020-01-01T12:00:00Z', items: {}}, packages: null}
    ]
  },
  '/notes/projects/blog/schedule/': {files: ['calendar-from-x.md', 'calendar-old.md']},
  '/notes/projects/blog/schedule/calendar-from-x.md': `| ${soon} | a | A post | \`p\` | Draft |`,
  [sections(PLANS)]: {
    total: 3,
    items: [
      {filePath: 'projects/alpha/plans/order/_about.md'},
      {filePath: 'projects/alpha/plans/order/one.md'},
      {filePath: 'projects/alpha/plans/archive/2026/old.md'}
    ]
  },
  '/notes/projects/alpha/plans/order.md': 'First, then Second.',
  [sections(ITEMS)]: {total: 101, items: notes.slice(0, 3)},
  [sections(ITEMS, 100)]: {total: 101, items: notes.slice(3)},
  '/projects/alpha/overview': {
    sessions: [{at, title: 'What was done', next: '- Do more', open: '- One thing\n- Another'}]
  },
  '/projects/mail/overview': {sessions: []},
  '/projects/busy/overview': {sessions: []},
  '/projects/bare/overview': {sessions: []}
};

test('the digest holds what a ranking needs, over every page of the notes', () => {
  const {status, stdout, stderr} = run(ROUTES);
  assert.equal(status, 0, stderr);
  const lines = stdout.split(/\r?\n/);
  const has = line => assert.ok(lines.includes(line), `${line}\n---\n${stdout}`);

  assert.match(stdout, /^4 projects with open work; a live session holds 1\./m);
  assert.match(stdout, /more than 7 days ago for 1 of 2 repositories/);
  assert.match(stdout, /^- busy: host1\/other, since 20/m);
  has(`- ${soon}: the blog's calendar, "A post": Draft`);
  has(`- ${soon}: alpha (watching), "Watched": The check is due ${soon}.`);
  has('- alpha (watching), "Watched": The trigger has fired: 2.0 is out.');
  assert.match(stdout, /^- alpha PR #7 by ann, .*"Fix it" https:\/\/github\.com\/a\/b\/pull\/7$/m);

  has('- alpha, "Pinned": Waits for: a Deno release.');
  assert.doesNotMatch(stdout, /Koa/);

  has('### alpha (this session)');
  has('alpha-pkg 1.5K downloads a week; backlog 3, 2 ready; watching 1');
  has('- Plan: projects/alpha/plans/order');
  has('- Ready first: "First"; "Second"');
  has('  - Next: Do more');
  has('  - Open: Another');
  has('### mail');
  has('- Waits: 1 handoff, the longest since 2026-12-20');
  has('- bare: backlog 1, 1 ready; watching 0; first "Only"');
  assert.doesNotMatch(stdout, /### busy|- done|was not read/);
});

test('an item whose text was not read is said', () => {
  const {stdout} = run({...ROUTES, [sections(ITEMS, 100)]: {total: 101, items: notes.slice(4)}});
  assert.match(stdout, /^The text of 1 open item was not read/m);
});

test('a read that fails stops the digest and names the route', () => {
  const {'/projects/bare/overview': _, ...routes} = ROUTES;
  const {status, stdout, stderr} = run(routes);
  assert.equal(status, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /GET \/projects\/bare\/overview: 404/);
});
