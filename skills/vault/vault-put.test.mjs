// vault-put.mjs against a stand-in server: a round-trip write never goes out without If-Match,
// and what a write's answer says beyond its ETag reaches the caller.

import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, test} from 'node:test';
import {fileURLToPath} from 'node:url';

const SCRIPT = fileURLToPath(new URL('./vault-put.mjs', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'vault-put-'));
after(() => rmSync(work, {recursive: true, force: true}));
const lib = join(work, 'plugin', 'scripts', 'lib');
mkdirSync(lib, {recursive: true});
writeFileSync(
  join(lib, 'common.mjs'),
  'export const NO_KEY = "no key";\n' +
    'export const connectionOf = env => ({base: env.PROGRAM_CLERK_URL, key: env.PROGRAM_CLERK_KEY});\n'
);
copyFileSync(fileURLToPath(new URL('./stand-in-http.mjs', import.meta.url)), join(lib, 'http.mjs'));
const fragment = join(work, 'fragment.md');
writeFileSync(fragment, 'more\n');

/** Runs vault-put against a server whose handler answers each request; resolves {code, stdout, stderr, seen}. */
const run = async (args, handler) => {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      seen.push({method: req.method, url: req.url, ifMatch: req.headers['if-match'] ?? null});
      handler(req, res, body);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = {
    ...process.env,
    PROGRAM_CLERK_PLUGIN_ROOT: join(work, 'plugin'),
    PROGRAM_CLERK_URL: `http://127.0.0.1:${server.address().port}`,
    PROGRAM_CLERK_KEY: 'k'
  };
  const result = await new Promise(resolve =>
    execFile(process.execPath, [SCRIPT, ...args], {env}, (err, stdout, stderr) =>
      resolve({code: err ? err.code : 0, stdout, stderr})
    )
  );
  await new Promise(resolve => server.close(resolve));
  return {...result, seen};
};

const json = (res, status, value, headers = {}) =>
  res
    .writeHead(status, {'content-type': 'application/json', ...headers})
    .end(JSON.stringify(value));

test('a round-trip read with no ETag refuses the write', async () => {
  const {code, stderr, seen} = await run(['notes/x.md', '--append', fragment], (req, res) => {
    if (req.method === 'POST') json(res, 405, {error: 'no edit route'});
    else res.writeHead(200, {'content-type': 'text/markdown'}).end('---\ntitle: x\n---\nbody\n');
  });
  assert.equal(code, 1, stderr);
  assert.match(stderr, /no ETag/);
  assert.ok(!seen.some(r => r.method === 'PUT'), JSON.stringify(seen));
});

test('a round-trip write carries the ETag its read returned', async () => {
  const {code, stderr, seen} = await run(['notes/x.md', '--append', fragment], (req, res) => {
    if (req.method === 'POST') json(res, 405, {error: 'no edit route'});
    else if (req.method === 'GET')
      res
        .writeHead(200, {'content-type': 'text/markdown', etag: '"e1"'})
        .end('---\ntitle: x\n---\nbody\n');
    else json(res, 200, {path: 'notes/x.md', etag: '"e2"'}, {etag: '"e2"'});
  });
  assert.equal(code, 0, stderr);
  assert.equal(seen.find(r => r.method === 'PUT')?.ifMatch, '"e1"');
});

test('what a write answers beyond its ETag is printed', async () => {
  const fm = join(work, 'fm.json');
  const body = join(work, 'body.md');
  writeFileSync(fm, JSON.stringify({title: 'x', type: 'research'}));
  writeFileSync(body, 'text\n');
  const put = await run(['notes/x.md', '--fm', fm, '--body', body], (_, res) =>
    json(
      res,
      200,
      {path: 'notes/x.md', etag: '"e2"', unknownTags: [{tag: 'zz'}], unenriched: true},
      {etag: '"e2"'}
    )
  );
  assert.equal(put.code, 0, put.stderr);
  assert.match(put.stdout, /"unknownTags":\[\{"tag":"zz"\}\]/);
  assert.match(put.stdout, /"unenriched":true/);

  const edit = await run(['notes/x.md', '--append', fragment], (_, res) =>
    json(res, 200, {path: 'notes/x.md', etag: '"e3"', unresolvedEdges: [{target: 'y'}]})
  );
  assert.equal(edit.code, 0, edit.stderr);
  assert.match(edit.stdout, /"unresolvedEdges":\[\{"target":"y"\}\]/);
});
