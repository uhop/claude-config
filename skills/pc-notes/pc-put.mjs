#!/usr/bin/env node

// pc-put — assemble-and-PUT for vault-storage documents, replacing the
// hand-rolled jq/python payload blocks that kept failing (agent-workflow
// queue, filed 2026-07-10). Three modes:
//   pc-put PATH --fm FM.json --body BODY.md      # full JSON write (create/replace)
//   pc-put PATH --append FRAGMENT.md             # round-trip body append, FM verbatim
//   pc-put PATH --replace OLD NEW [...]          # asserted round-trip body edits
// Round-trip modes try the server's atomic POST /notes/edit first
// (2026-07-24): the RMW happens server-side in one request — no GET, no
// If-Match dance, same assert semantics. A pre-edit server answers 405
// (the path matches the {path} wildcard under other methods), which falls
// back to the classic GET → edit → If-Match PUT round-trip. Multi-pair
// --replace invocations stay on the round-trip so they remain
// all-or-nothing (the server op is one replace per call). A concurrent
// write on the fallback surfaces as 412 (exit 2), and a composed folder
// view (weak ETag / X-Program-Clerk-Composed — no on-disk file) is refused on
// both paths instead of materializing a shadowing flat file. Replace
// asserts exactly one occurrence unless --all (missing or ambiguous →
// exit 3, nothing written). Null/empty documents are refused on every
// mode — removal is DELETE.

import {readFileSync} from 'node:fs';
import process from 'node:process';
import {pluginModule} from './program-clerk-plugin.mjs';
import {isOk, noAnswer, pcConnection} from './pc-connection.mjs';

if (!import.meta.main)
  throw new Error(
    'pc-put.mjs is a CLI entry point, not a module — run it, do not import it (importing executes it). To check it loads, use `node --check`.'
  );

const usage = `Usage:
  pc-put PATH --fm FM.json --body BODY.md [--if-match ETAG] [--dry-run]
  pc-put PATH --append FRAGMENT.md [--dry-run]
  pc-put PATH [--replace OLD NEW]... [--replace-file OLD.txt NEW.txt]... [--all] [--dry-run]

Exit codes: 0 ok · 1 usage/HTTP error · 2 If-Match conflict (412) · 3 failed replace assert`;

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const {conn, problem} = await pcConnection();
if (problem) fail(1, problem);
const {request} = await pluginModule('lib/http.mjs');

const answered = (method, target, answer) =>
  answer ?? fail(1, `${method} ${target}: ${noAnswer(method)}`);

const args = process.argv.slice(2);
let path = null,
  fmFile = null,
  bodyFile = null,
  appendFile = null,
  ifMatch = null,
  all = false,
  dryRun = false;
const replaces = [];

for (let i = 0; i < args.length; ++i) {
  const arg = args[i];
  const value = () => args[++i] ?? fail(1, `${arg} needs a value\n${usage}`);
  switch (arg) {
    case '--fm':
      fmFile = value();
      break;
    case '--body':
      bodyFile = value();
      break;
    case '--append':
      appendFile = value();
      break;
    case '--replace':
      replaces.push({old: value(), new: value()});
      break;
    case '--replace-file':
      replaces.push({old: readFileSync(value(), 'utf8'), new: readFileSync(value(), 'utf8')});
      break;
    case '--if-match':
      // Empty is a read that failed: sent on, it would leave the write unguarded.
      ifMatch = value() || fail(1, '--if-match is empty: read the ETag again');
      break;
    case '--all':
      all = true;
      break;
    case '--dry-run':
      dryRun = true;
      break;
    case '--help':
    case '-h':
      console.log(usage);
      process.exit(0);
    default:
      if (arg.startsWith('--')) fail(1, `unknown option: ${arg}\n${usage}`);
      if (path) fail(1, `unexpected argument: ${arg}\n${usage}`);
      path = arg;
  }
}

if (!path) fail(1, usage);
const modes = [fmFile || bodyFile, appendFile, replaces.length].filter(Boolean).length;
if (modes !== 1) fail(1, `exactly one mode required (json write | --append | --replace)\n${usage}`);
if (!fmFile !== !bodyFile) fail(1, 'the JSON write mode needs both --fm and --body');

const route = `/notes/${path}`;

const jsonOf = text => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

// The status line carries these; anything else the server answers (unknownTags, unresolvedEdges,
// unenriched) is printed as one line of JSON, so the caller sees it.
const SAID = new Set(['path', 'etag', 'replaced']);
const printExtras = json => {
  if (!json || typeof json !== 'object') return;
  const extras = Object.fromEntries(Object.entries(json).filter(([key]) => !SAID.has(key)));
  if (Object.keys(extras).length) console.log(JSON.stringify(extras));
};

const put = async (contentType, payload, etag) => {
  if (dryRun) {
    console.log(`DRY RUN — would PUT ${path} (${contentType}${etag ? `, If-Match ${etag}` : ''})`);
    console.log(
      payload.length > 2000 ? payload.slice(0, 2000) + `\n… [${payload.length} bytes]` : payload
    );
    return;
  }
  const response = answered(
    'PUT',
    path,
    await request(conn, route, {
      method: 'PUT',
      body: payload,
      contentType,
      headers: etag ? {'If-Match': etag} : {}
    })
  );
  if (response.status === 412) {
    // Surface the server's own diagnostic — a 412 is not always a concurrent
    // write (e.g. a composed-view target), and masking the message sent the
    // 2026-07-14 blog session chasing a phantom concurrency bug.
    let detail = 'the document changed since it was read; re-run to retry on the fresh copy';
    try {
      const err = JSON.parse(response.text);
      if (err.error) detail = err.error;
      if (err.details?.currentEtag) detail += ` (current etag "${err.details.currentEtag}")`;
    } catch {}
    fail(2, `412 precondition failed — ${detail}`);
  }
  if (!isOk(response)) fail(1, `${response.status} — ${response.text.slice(0, 500)}`);
  console.log(`${response.status} ${path} etag=${response.headers.get('etag') ?? ''}`);
  printExtras(jsonOf(response.text));
};

// One op against POST /notes/edit. Returns true when the server handled it
// (or dry-run printed it); false only on 405 — a pre-edit server, where the
// caller falls back to the GET → edit → If-Match PUT round-trip.
const editOp = async op => {
  if (dryRun) {
    console.log(`DRY RUN — would POST /notes/edit ${JSON.stringify({path, ...op}).slice(0, 2000)}`);
    return true;
  }
  const response = answered(
    'POST',
    '/notes/edit',
    await request(conn, '/notes/edit', {method: 'POST', body: {path, ...op}})
  );
  if (response.status === 405) return false;
  const {text} = response;
  const json = jsonOf(text);
  if (response.status === 409 && json?.code === 'replaceAssertFailed')
    fail(3, `replace assert failed — ${json.error}`);
  if (!isOk(response)) fail(1, `${response.status} — ${text.slice(0, 500)}`);
  const replaced = json?.replaced !== undefined ? ` replaced=${json.replaced}` : '';
  console.log(`${response.status} ${path} etag=${json?.etag ?? ''}${replaced}`);
  printExtras(json);
  return true;
};

const getDoc = async () => {
  const response = answered('GET', path, await request(conn, route));
  if (!isOk(response)) fail(1, `GET ${path}: ${response.status}`);
  const {text} = response,
    etag = response.headers.get('etag');
  const composed =
    response.headers.get('x-program-clerk-composed') ?? response.headers.get('x-vault-composed');
  if (composed === 'true' || etag?.startsWith('W/')) {
    fail(
      1,
      `GET ${path}: composed view of the atomized folder ${path.replace(/\.md$/, '')}/ — no single file exists, and a round-trip write would create a shadowing flat file. Edit the folder's pieces instead.`
    );
  }
  if (!etag) fail(1, `GET ${path}: no ETag on the read — refusing an unguarded round-trip write`);
  if (!text.startsWith('---\n'))
    fail(1, `GET ${path}: no frontmatter block — refusing a round-trip edit`);
  const end = text.indexOf('\n---\n', 4);
  if (end < 0) fail(1, `GET ${path}: unterminated frontmatter block`);
  return {head: text.slice(0, end + 5), body: text.slice(end + 5), etag};
};

// Null-wipe guard (2026-06-18: a serialized JS null replaced the 59 KB
// stream-chain decisions note): a null/empty document is never a write —
// removal is DELETE.
const assertDoc = (frontmatter, body) => {
  if (frontmatter !== undefined) {
    if (frontmatter === null || typeof frontmatter !== 'object' || Array.isArray(frontmatter))
      fail(1, 'refusing write: frontmatter must be a JSON object');
    const nulls = Object.keys(frontmatter).filter(key => frontmatter[key] === null);
    if (nulls.length)
      fail(
        1,
        `refusing write: null frontmatter value for ${nulls.join(', ')} — omit the key instead`
      );
  }
  const stripped = body.trim();
  if (!stripped || stripped === 'null')
    fail(
      1,
      `refusing write: body is ${stripped ? 'the literal string "null"' : 'empty'} — to remove a document use DELETE (pc-curl /notes/${path} -X DELETE)`
    );
};

if (fmFile) {
  const frontmatter = JSON.parse(readFileSync(fmFile, 'utf8')),
    body = readFileSync(bodyFile, 'utf8');
  assertDoc(frontmatter, body);
  await put('application/json', JSON.stringify({frontmatter, body}), ifMatch);
} else if (appendFile) {
  const fragment = readFileSync(appendFile, 'utf8');
  if (!(await editOp({op: 'append', text: fragment}))) {
    const {head, body, etag} = await getDoc(),
      merged = body.replace(/\s*$/, '\n') + fragment;
    assertDoc(undefined, merged);
    await put('text/markdown', head + merged, etag);
  }
} else {
  const single =
    replaces.length === 1 &&
    (await editOp({
      op: 'replace',
      from: replaces[0].old,
      to: replaces[0].new,
      ...(all ? {all: true} : {})
    }));
  if (!single) {
    const {head, body, etag} = await getDoc();
    let edited = body;
    for (const {old, new: replacement} of replaces) {
      const count = edited.split(old).length - 1;
      if (count === 0) fail(3, `replace assert failed — not found:\n${old.slice(0, 200)}`);
      if (count > 1 && !all)
        fail(3, `replace assert failed — ${count} occurrences (use --all):\n${old.slice(0, 200)}`);
      // function replacer: a string replacement would interpret $-patterns ($`, $$, $&)
      edited = all ? edited.split(old).join(replacement) : edited.replace(old, () => replacement);
    }
    assertDoc(undefined, edited);
    await put('text/markdown', head + edited, etag);
  }
}
