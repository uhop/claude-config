// clarify-queue.mjs against a stand-in server: whose items `list` shows, the person `file` names,
// and whose items `archive` takes. A stand-in plugin keeps the connection off this machine's key file.

import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const SCRIPT = fileURLToPath(new URL('./clarify-queue.mjs', import.meta.url));
const PLUGIN = mkdtempSync(join(tmpdir(), 'clarify-queue-plugin-'));
after(() => rmSync(PLUGIN, {recursive: true, force: true}));
mkdirSync(join(PLUGIN, 'scripts', 'lib'), {recursive: true});
writeFileSync(
  join(PLUGIN, 'scripts', 'lib', 'common.mjs'),
  'export const NO_KEY = "no key";\n' +
    'export const connectionOf = env => ({base: env.PROGRAM_CLERK_URL, key: env.PROGRAM_CLERK_KEY});\n'
);
copyFileSync(
  fileURLToPath(new URL('../pc-notes/stand-in-http.mjs', import.meta.url)),
  join(PLUGIN, 'scripts', 'lib', 'http.mjs')
);
const QUEUE = '/notes/projects/agent-workflow/clarify-queue.md';
const ARCHIVE = '/notes/projects/agent-workflow/clarify-queue-archive.md';

const block = (id, person) => `### ${id}

- **Created:** 2026-12-01 (reflect, host1 1200)
${person ? `- **Person:** ${person}\n` : ''}- **Source:** project \`x\`, session \`y\`, ts 1
- **Question:** What did ${id} mean?
- **Context:** A turn.
- **Candidates:**
  1. **One.** A reading.
  2. **Two.** Another.
`;
const queueOf = (...blocks) => `# Queue\n\n## Pending\n\n${blocks.join('\n')}`;
const THREE = queueOf(
  block('Q-2026-12-01-001', 'Ann'),
  block('Q-2026-12-01-002', 'Bob'),
  block('Q-2026-12-01-003')
);

const withServer = async (me, files, run) => {
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url === '/keys/me') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(me));
      return;
    }
    if (req.method === 'PUT') {
      files[req.url] = body;
      res.end('{}');
      return;
    }
    if (!(req.url in files)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.setHeader('ETag', '"1"');
    res.end(files[req.url]);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = {
    ...process.env,
    PROGRAM_CLERK_URL: `http://127.0.0.1:${server.address().port}`,
    PROGRAM_CLERK_KEY: 'test',
    PROGRAM_CLERK_PLUGIN_ROOT: PLUGIN
  };
  const cli = (...args) =>
    new Promise(resolve =>
      execFile(process.execPath, [SCRIPT, ...args], {env}, (error, stdout, stderr) =>
        resolve({code: error?.code ?? 0, stdout, stderr})
      )
    );
  try {
    await run(cli, files);
  } finally {
    server.close();
  }
};
const idsOf = r => JSON.parse(r.stdout).items.map(i => i.id.slice(-3));

const FILE = [
  'file',
  '--question=What was meant?',
  '--context=A turn.',
  '--candidates=**One.** A reading.\n**Two.** Another.',
  '--source=project `x`, session `y`, ts 1'
];

test("list shows the caller's items and the ones with no person, and counts the rest", () =>
  withServer({name: 'Ann'}, {[QUEUE]: THREE}, async cli => {
    const r = await cli('list');
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(idsOf(r), ['001', '003']);
    const {pending, others} = JSON.parse(r.stdout);
    assert.equal(pending, 2);
    assert.deepEqual(others, {Bob: 1});
  }));

test("list --from shows one teammate's items alone", () =>
  withServer({name: 'Ann'}, {[QUEUE]: THREE}, async cli => {
    assert.deepEqual(idsOf(await cli('list', '--from=Bob')), ['002']);
    assert.equal((await cli('list', '--from')).code, 2);
  }));

test('a key that names nobody sees every item', () =>
  withServer(null, {[QUEUE]: THREE}, async cli => {
    assert.deepEqual(idsOf(await cli('list')), ['001', '002', '003']);
  }));

test('file names the caller, in an item built from options and in a whole body', () =>
  withServer({name: 'Ann'}, {[QUEUE]: queueOf(block('Q-2026-12-01-002', 'Bob'))}, async cli => {
    const built = await cli(...FILE, '--dry-run');
    assert.equal(built.code, 0, built.stderr);
    assert.match(built.stdout, /^- \*\*Created:\*\* .+\n- \*\*Person:\*\* Ann\n- \*\*Source:\*\*/m);
    const whole = block('x').replace(/^### x\n\n/, '');
    const body = await cli('file', `--body=${whole}`, '--dry-run');
    assert.match(body.stdout, /^- \*\*Person:\*\* Ann$/m);
    const named = await cli(
      'file',
      `--body=${whole.replace('- **Source', '- **Person:** Bob\n- **Source')}`,
      '--dry-run'
    );
    assert.deepEqual(named.stdout.match(/^- \*\*Person:\*\* .+$/gm), ['- **Person:** Bob']);
  }));

test('file leaves the person out when the key names nobody', () =>
  withServer(null, {[QUEUE]: THREE}, async cli => {
    const r = await cli(...FILE, '--dry-run');
    assert.equal(r.code, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /Person/);
  }));

test("archive takes the caller's item, and a teammate's only with --from", () =>
  withServer({name: 'Ann'}, {[QUEUE]: THREE, [ARCHIVE]: '## Resolved\n'}, async (cli, files) => {
    const refused = await cli('archive', 'Q-2026-12-01-002', '--resolution=done');
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /Bob/);
    assert.equal(files[QUEUE], THREE);
    const own = await cli('archive', 'Q-2026-12-01-001', '--resolution=done');
    assert.equal(own.code, 0, own.stderr);
    const other = await cli('archive', 'Q-2026-12-01-002', '--from=Bob', '--resolution=done');
    assert.equal(other.code, 0, other.stderr);
    assert.match(files[ARCHIVE], /Q-2026-12-01-001[\s\S]*Q-2026-12-01-002/);
    assert.doesNotMatch(files[QUEUE], /Q-2026-12-01-00[12]/);
  }));
