// check.mjs with the real engine and pc-put.mjs, a stand-in Program Clerk server, and a stand-in
// plugin. The engine is private, so where it is not published only the arguments are tested.
// Run: node --test check.test.mjs

import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import process from 'node:process';
import {after, test} from 'node:test';
import {fileURLToPath} from 'node:url';

const SCRIPT = fileURLToPath(new URL('./check.mjs', import.meta.url));
const engine = process.env.APODICTUM_PINNED || join(homedir(), '.cache/apodict/pinned/current');
const skip = existsSync(join(engine, 'bin/gate.js')) ? false : 'no engine on this machine';

const work = mkdtempSync(join(tmpdir(), 'check-'));
after(() => rmSync(work, {recursive: true, force: true}));
const lib = join(work, 'plugin/scripts/lib');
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
const send = async ({argv, env, exit, readFileSync, fetch}) => {
  const value = flag => argv[argv.indexOf(flag) + 1];
  const [command, target] = argv.slice(2);
  await fetch(env.PROGRAM_CLERK_URL + '/handoffs', {
    method: 'POST',
    body: JSON.stringify({
      ...{command, target, kind: value('--kind'), json: argv.includes('--json')},
      body: readFileSync(value('--body-file'), 'utf8'),
      artifact: readFileSync(value('--file'), 'utf8')
    })
  });
  if (env.REFUSED) {
    console.error(`h-1 is filed without its patch: the upload was refused: ${env.REFUSED}`);
    exit(1);
  }
  console.log(env.ANSWER ?? JSON.stringify({id: 'h-1', status: 'created'}));
};
writeFileSync(
  join(work, 'plugin/scripts/handoff.mjs'),
  `import {readFileSync} from 'node:fs';\nawait (${send})({argv: process.argv, env: process.env, exit: process.exit, readFileSync, fetch});\n`
);

const CLEAN = 'export const f = (a, b, g) => {\n  if (a && b) g();\n};\n';
const FINDING = 'export const f = (a, b, g) => {\n  if (a && b && a) g();\n};\n';
const NOTHING = 'export const f = a => a + 1;\n';
let made = 0;
const checkout = (files, name = `repo-${++made}`) => {
  const dir = join(work, name);
  mkdirSync(dir);
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], {stdio: 'pipe'});
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'zero');
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  return dir;
};

/** Runs check.mjs in `cwd` against its own server; resolves {code, stdout, stderr, notes, handoffs}. */
const run = async (cwd, args, {input = '', status = 200, own = {}} = {}) => {
  const notes = [],
    handoffs = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      if (req.url === '/handoffs') handoffs.push(JSON.parse(body));
      else notes.push({method: req.method, url: req.url, ...JSON.parse(body)});
      res
        .writeHead(status, {'content-type': 'application/json', etag: '"e1"'})
        .end(JSON.stringify(status === 200 ? {etag: '"e1"'} : {error: 'refused'}));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const {APODICTUM_API_URL: _, APODICTUM_URL: __, ...env} = {...process.env, ...own};
  const result = await new Promise(resolve => {
    const child = execFile(
      process.execPath,
      [SCRIPT, ...args],
      {
        cwd,
        env: {
          ...env,
          PROGRAM_CLERK_PLUGIN_ROOT: join(work, 'plugin'),
          PROGRAM_CLERK_URL: `http://127.0.0.1:${server.address().port}`,
          PROGRAM_CLERK_KEY: 'k'
        }
      },
      (err, stdout, stderr) => resolve({code: err ? err.code : 0, stdout, stderr})
    );
    child.stdin.end(input);
  });
  await new Promise(resolve => server.close(resolve));
  return {...result, notes, handoffs};
};
const FILED = ['--file', 'a-guard', '--reading', '-'];
const READ = {input: 'Past the gate: nothing it missed.\n'};

test('arguments that do not go together are refused before anything runs', async () => {
  const cases = [
    [['--file', 'a-guard'], /--file and --reading/],
    [['--reading', '-'], /--file and --reading/],
    [['--as-read'], /only a filed run/],
    [['--ring', 'me'], /only a filed run/],
    [['--hand', 'x.json'], /only a filed run/],
    [['--file'], /--file needs a value/],
    [['--file', '../x', '--reading', '-'], /lowercase words/]
  ];
  for (const [args, said] of cases) {
    const {code, stderr, notes, handoffs} = await run(work, args);
    assert.equal(code, 2, args.join(' '));
    assert.match(stderr, said);
    assert.equal(notes.length + handoffs.length, 0);
  }
});

test('a missing engine is named with the command that publishes it', async () => {
  const {code, stderr} = await run(work, [], {own: {APODICTUM_PINNED: join(work, 'none')}});
  assert.equal(code, 1);
  assert.match(stderr, /no pinned copy .*snapshot\.js --harvester/);
});

const standInEngine = query => {
  const engine = join(work, `engine-${++made}`),
    bin = join(engine, 'bin');
  mkdirSync(bin, {recursive: true});
  const gate = ({argv, writeFileSync}) => {
    writeFileSync(argv[argv.indexOf('--out') + 1], '[]');
    console.error('read 0 of 0 files given');
  };
  writeFileSync(
    join(bin, 'gate.js'),
    `import {writeFileSync} from 'node:fs';\n(${gate})({argv: process.argv, writeFileSync});\n`
  );
  writeFileSync(join(bin, 'query.js'), `(${query})(process);\n`);
  writeFileSync(join(engine, 'package.json'), '{"type": "module"}\n');
  return {own: {APODICTUM_PINNED: engine}};
};

test('an engine older than the script is named so, with the command that updates it', async () => {
  const older = standInEngine(({argv, exit}) => {
    const help = argv.includes('--help');
    console.log(help ? '--summary' : 'expected at most one argument');
    exit(help ? 0 : 2);
  });
  const {code, stderr} = await run(work, [], older);
  assert.equal(code, 1);
  assert.match(stderr, /older than this script: .*pull --ff-only && .*snapshot\.js --harvester/);
});

test("another refusal of the engine's keeps its own words", async () => {
  const refusing = standInEngine(({argv, exit}) => {
    const help = argv.includes('--help');
    console.log(help ? '--summary --brief' : 'the service needs an API key');
    exit(help ? 0 : 2);
  });
  const {code, stderr} = await run(work, [], refusing);
  assert.equal(code, 2);
  assert.match(stderr, /^the service needs an API key$/m);
});

test('what the engine warns of reaches the reader', async () => {
  const warning = standInEngine(() => console.error('SERVICE MISMATCH'));
  const {code, stdout, stderr} = await run(work, [], warning);
  assert.equal(code, 0, stderr);
  assert.match(stderr, /SERVICE MISMATCH/);
  assert.match(stdout, /read 0 of 0 files given/);
});

test('a check files nothing, and prints what needs a reader alone', {skip}, async () => {
  const clean = await run(checkout({'a.js': CLEAN}), []);
  assert.equal(clean.code, 0, clean.stderr);
  assert.match(clean.stdout, /^findings: fine 1;.*\nread 1 of 1 files given\n$/);
  const found = await run(checkout({'a.js': FINDING}), []);
  assert.equal(found.code, 0, found.stderr);
  assert.match(found.stdout, /^0: .*a\.js:2 .* — clarify/);
  assert.equal([clean, found].flatMap(r => [...r.notes, ...r.handoffs]).length, 0);
});

test('a clean run is filed whole in one call, and rings nobody', {skip}, async () => {
  const dir = checkout({'a.js': CLEAN}, 'widget');
  const {code, stdout, stderr, notes, handoffs} = await run(
    dir,
    [...FILED, '--as-read', '--ring', 'me-1'],
    READ
  );
  assert.equal(code, 0, stderr);
  assert.equal(notes.length, 1);
  const [note] = notes;
  const path = /^filed: (projects\/apodict\/corpus\/\d{4}-\d\d-\d\d-widget-a-guard\.md)$/m.exec(
    stdout
  )?.[1];
  assert.ok(path, stdout);
  assert.equal(note.url, `/notes/${path}`);
  assert.match(JSON.stringify(note), /Past the gate: nothing it missed\./);
  assert.match(JSON.stringify(note), /widget: the constructive gate at [\da-f]+, a guard/);
  assert.doesNotMatch(JSON.stringify(note), /The agent writes this/);
  const [{artifact, body, ...sent}] = handoffs;
  assert.deepEqual(sent, {
    command: 'send',
    target: join(homedir(), 'Open/apodict'),
    kind: 'run-check',
    json: true
  });
  assert.ok(body.includes(createHash('sha256').update(artifact).digest('hex')), body);
  assert.ok(body.includes(`Corpus note: ${path}.`), body);
  assert.doesNotMatch(body, /Ring back/);
  assert.match(stdout, /^run-check h-1$/m);
});

test('a run with something to read is filed only once it was read, and rings', {skip}, async () => {
  const dir = checkout({'a.js': FINDING});
  const held = await run(dir, FILED, READ);
  assert.equal(held.code, 3);
  assert.match(held.stdout, /— clarify[\s\S]*not filed: .*--as-read/);
  assert.equal(held.notes.length + held.handoffs.length, 0);
  const {code, stdout, notes, handoffs} = await run(
    dir,
    [...FILED, '--as-read', '--ring', 'me-1'],
    READ
  );
  assert.equal(code, 0);
  assert.equal(notes.length, 1);
  assert.match(handoffs[0].body, /Ring back: me-1/);
  assert.match(stdout, /run-check h-1, to ring apodict with/);
});

test(
  'code the gate did not read is listed, and the run is no pass even when filed',
  {skip},
  async () => {
    const dir = checkout({'a.js': CLEAN, 't.rb': 'puts 1\n'});
    const held = await run(dir, FILED, READ);
    assert.equal(held.code, 3);
    assert.match(held.stdout, /t\.rb: not read/);
    assert.equal(held.handoffs.length, 0);
    const filed = await run(dir, [...FILED, '--as-read'], READ);
    assert.equal(filed.code, 3);
    assert.equal(filed.handoffs.length, 1);
  }
);

test(
  "requests asked by hand are read before they are filed, in one artifact with the gate's",
  {skip},
  async () => {
    const dir = checkout({'a.js': CLEAN});
    const asked = join(work, 'hand.json');
    writeFileSync(asked, JSON.stringify([{op: 'tautology', expr: ['or', 'p', ['not', 'p']]}]));
    const held = await run(dir, [...FILED, '--hand', asked], READ);
    assert.equal(held.code, 3);
    assert.equal(held.handoffs.length, 0);
    const {code, stderr, handoffs} = await run(dir, [...FILED, '--hand', asked, '--as-read'], READ);
    assert.equal(code, 0, stderr);
    const [{artifact, body}] = handoffs;
    assert.deepEqual(
      JSON.parse(artifact).map(({op}) => op),
      ['simplify', 'tautology']
    );
    assert.ok(body.includes(createHash('sha256').update(artifact).digest('hex')), body);
  }
);

test('requests asked by hand are filed where the gate asked nothing', {skip}, async () => {
  const dir = checkout({'a.js': NOTHING});
  const asked = join(work, 'hand-alone.json');
  writeFileSync(asked, JSON.stringify([{op: 'tautology', expr: ['or', 'p', ['not', 'p']]}]));
  const {code, stderr, notes, handoffs} = await run(
    dir,
    [...FILED, '--hand', asked, '--as-read'],
    READ
  );
  assert.equal(code, 0, stderr);
  assert.equal(notes.length, 1);
  assert.equal(JSON.parse(handoffs[0].artifact).length, 1);
});

test('a run that asked nothing files nothing', {skip}, async () => {
  const {code, stdout, notes, handoffs} = await run(checkout({'a.js': NOTHING}), FILED, READ);
  assert.equal(code, 0);
  assert.match(stdout, /nothing was asked, so nothing is filed/);
  assert.equal(notes.length + handoffs.length, 0);
});

test(
  'an empty reading, a gate flag that does not exist, and apodict itself are refused',
  {skip},
  async () => {
    const dir = checkout({'a.js': CLEAN});
    const empty = await run(dir, FILED, {input: ' \n'});
    assert.equal(empty.code, 2, empty.stdout);
    const unknown = await run(dir, ['--nope']);
    assert.equal(unknown.code, 2);
    assert.match(unknown.stderr, /--nope/);
    const home = await run(checkout({'a.js': CLEAN}, 'apodict'), FILED, READ);
    assert.equal(home.code, 2);
    assert.match(home.stderr, /keeps its own records/);
    assert.equal([empty, unknown, home].flatMap(r => [...r.notes, ...r.handoffs]).length, 0);
  }
);

test(
  'questions apodict has recorded are said to be, and another refusal is an error',
  {skip},
  async () => {
    const dir = checkout({'a.js': CLEAN});
    const again = await run(dir, FILED, {
      ...READ,
      own: {REFUSED: 'HTTP 409 handoffResolved: h-1 is done'}
    });
    assert.equal(again.code, 0, again.stderr);
    assert.equal(again.notes.length, 1);
    assert.match(again.stdout, /recorded these questions already/);
    const refused = await run(dir, FILED, {...READ, own: {REFUSED: 'HTTP 413 artifactTooLarge'}});
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /artifactTooLarge/);
  }
);

test("questions filed again get their handoff's own status, and no ring", {skip}, async () => {
  const dir = checkout({'a.js': FINDING});
  const args = [...FILED, '--as-read', '--ring', 'me-1'];
  const answered = answer =>
    run(dir, args, {...READ, own: {ANSWER: JSON.stringify({id: 'h-1', ...answer})}});
  const taken = await answered({
    status: 'done',
    result: {summary: 'recorded'},
    next: 'send no more'
  });
  assert.equal(taken.code, 0, taken.stderr);
  assert.match(taken.stdout, /recorded these questions already/);
  assert.doesNotMatch(taken.stdout, /to ring/);
  for (const status of ['rejected', 'returned']) {
    const {code, stdout} = await answered({status, next: 'read why'});
    assert.equal(code, 0);
    assert.match(stdout, new RegExp(`^run-check h-1 is ${status}: read why$`, 'm'));
  }
  const open = await answered({status: 'existing'});
  assert.match(open.stdout, /^run-check h-1, to ring apodict with$/m);
});

test('a note the server refuses stops the run before its handoff', {skip}, async () => {
  const {code, stderr, handoffs} = await run(checkout({'a.js': CLEAN}), FILED, {
    ...READ,
    status: 422
  });
  assert.equal(code, 1);
  assert.match(stderr, /422/);
  assert.equal(handoffs.length, 0);
});
