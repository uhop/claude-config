#!/usr/bin/env node

// reorg-batch — mechanical layer for /pc-reorg (2026-10-27, from the reorganization of
// apodict's learnings, on Eugene's rulings that no note grows without bound and that "a big
// size should trigger a reorg"). The judgment stays with the agent: classifying each unit is the
// triage agents' work, and the plan (which lessons go in which subject piece, merges, summaries)
// is the main session's.
//
//   reorg-batch measure [--prefix=projects/] [--json]
//   reorg-batch prepare <path> [--out-dir=DIR] [--shard-kb=110] [--full] [--repo=DIR]
//   reorg-batch merge --dir=DIR
//   reorg-batch build --dir=DIR --plan=FILE
//   reorg-batch write --dir=DIR --plan=FILE [--holder=H] [--dry-run]
//   reorg-batch rebase --dir=DIR
//
// `prepare` reads a flat rolling note (note mode: it becomes a folder of subject pieces) or a piece
// of such a folder (piece mode: it is superseded in place by its live bullets), writes the shards,
// the triage brief, and a snapshot of the notes a session reads, and prints the cost estimate.
// `write` claims the note, supersedes it, writes the pieces, confirms the folder summary (note
// mode), verifies the composed view, and releases the claim.
//
// Exit 0 ok · 1 HTTP or partial failure · 2 usage · 3 input rejected before any write.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync
} from 'node:fs';
import {homedir, hostname, tmpdir} from 'node:os';
import {basename, dirname, isAbsolute, join} from 'node:path';
import {spawnSync} from 'node:child_process';
import process from 'node:process';
import {isOk, noAnswer, pcConnection} from '../pc-notes/pc-connection.mjs';
import {pluginModule, pluginScript} from '../pc-notes/program-clerk-plugin.mjs';
import {
  CLASSES,
  aboutBody,
  buildPieces,
  byDate,
  estimateOf,
  frontmatterOf,
  mergeResults,
  oversized,
  placeOf,
  shardRows,
  shardText,
  splitFrontmatter,
  splitNote,
  splitPiece,
  tailRows
} from './reorg-lib.mjs';

if (!import.meta.main)
  throw new Error(
    'reorg-batch.mjs is a CLI entry point, not a module — run it, do not import it (importing executes it). To check it loads, use `node --check`.'
  );

const PIECE_KB = 20; // the folder bound the 2026-10-27 reorganization wrote into _about.md
const SHARD_KB = 110;
const ATOMIZED = 'Atomized from `';

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const usage = `Usage:
  reorg-batch measure [--prefix=projects/] [--json]
  reorg-batch prepare <path> [--out-dir=DIR] [--shard-kb=${SHARD_KB}] [--full] [--repo=DIR]
  reorg-batch merge --dir=DIR
  reorg-batch build --dir=DIR --plan=FILE
  reorg-batch write --dir=DIR --plan=FILE [--holder=H] [--dry-run]
  reorg-batch rebase --dir=DIR`;

const [command, ...rest] = process.argv.slice(2);
if (!['measure', 'prepare', 'merge', 'build', 'write', 'rebase'].includes(command))
  fail(command === '--help' || command === '-h' ? 0 : 2, usage);

const FLAGS = {
  measure: ['--prefix', '--json'],
  prepare: ['--out-dir', '--shard-kb', '--full', '--repo'],
  merge: ['--dir'],
  build: ['--dir', '--plan'],
  write: ['--dir', '--plan', '--holder', '--dry-run'],
  rebase: ['--dir']
};
const opts = {};
const positional = [];
for (const arg of rest) {
  if (!arg.startsWith('--')) {
    positional.push(arg);
    continue;
  }
  const eq = arg.indexOf('=');
  const flag = eq < 0 ? arg : arg.slice(0, eq);
  if (!FLAGS[command].includes(flag)) fail(2, `unknown option for ${command}: ${flag}\n${usage}`);
  opts[flag.slice(2)] = eq < 0 ? true : arg.slice(eq + 1);
}

const {conn, problem} = await pcConnection();
if (problem) fail(2, problem);
const plugin = await pluginModule('lib/http.mjs');

const encodePath = path => path.split('/').map(encodeURIComponent).join('/');

/** One HTTP exchange; never throws on a status, so a caller can read a 404 as an answer. */
const request = async (method, apiPath, body, headers = {}) => {
  const answer = await plugin.request(conn, apiPath, {method, body, headers});
  if (!answer) throw new Error(`${method} ${apiPath}: ${noAnswer(method)}`);
  let json = null;
  try {
    json = JSON.parse(answer.text);
  } catch {}
  const ok = isOk(answer);
  return {status: answer.status, ok, headers: answer.headers, text: answer.text, json};
};

const api = async (method, apiPath, body, headers = {}) => {
  const answer = await request(method, apiPath, body, headers);
  if (!answer.ok)
    throw new Error(`${method} ${apiPath}: ${answer.json?.error ?? answer.status}`, {
      cause: {status: answer.status, code: answer.json?.code ?? 'http_error', details: answer.json}
    });
  return answer.json ?? answer.text;
};

const pool = async (jobs, width = 6) => {
  const results = new Array(jobs.length);
  let next = 0;
  const run = async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({length: Math.min(width, jobs.length)}, run));
  return results;
};

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const kb = bytes => Math.round(bytes / 1024);
// projects/<name>/<note>.md, or projects/<name>/<note>/<piece>.md
const modeOf = path => (path.split('/').length > 3 ? 'piece' : 'note');
const inDir = (dir, file) => (isAbsolute(file) ? file : join(dir, file));

/** Every record under a prefix with the fields asked, paged by what each page returned. */
const listRecords = async (prefix, fields) => {
  const records = [];
  for (let offset = 0; ;) {
    const query = new URLSearchParams({limit: '100', offset: String(offset), fields});
    if (prefix) query.set('filePrefix', prefix);
    const page = await api('GET', `/sections?${query}`);
    if (!page.items.length) break;
    records.push(...page.items);
    offset += page.items.length;
  }
  return records;
};

// lint's list, the one the dashboard and the sweep show (vault-storage 3k), with the price of curating
const measure = async () => {
  const lint = await api('GET', '/system/lint');
  const prefix = opts.prefix ?? 'projects/';
  const samples = (lint.checks?.sizeBound?.samples ?? []).filter(n =>
    n.filePath.startsWith(prefix)
  );
  const over = await pool(
    samples.map(n => async () => {
      // lint weighs a piece's largest section in its remedy, and a whole note's not at all
      const whole =
        n.remedy === 'split' &&
        oversized(splitNote(await api('GET', `/notes/${encodePath(n.filePath)}`)).rows, n.bound);
      return {
        path: n.filePath,
        role: n.role,
        kb: kb(n.bytes),
        boundKb: kb(n.bound),
        remedy: n.remedy,
        ...(whole && {largestSection: {heading: whole.head, kb: kb(whole.bytes)}}),
        ...(n.role === 'lessons' && {tokens: estimateOf(modeOf(n.filePath), n.bytes).tokens})
      };
    })
  );
  if (opts.json) {
    console.log(JSON.stringify({over}, null, 1));
    return;
  }
  console.log(`${over.length} note${over.length === 1 ? '' : 's'} past the size bound`);
  for (const o of over) {
    const price = o.tokens ? `; curating: ~${(o.tokens / 1e6).toFixed(1)}M tokens` : '';
    const whole = o.largestSection
      ? `, then by hand: "${o.largestSection.heading}" is ${o.largestSection.kb} KB by itself, and a split leaves a section whole`
      : '';
    console.log(
      `${String(o.kb).padStart(6)} KB past ${String(o.boundKb).padStart(3)}  ${o.role.padEnd(7)}  ${o.path}\n         ${o.remedy}${whole}${price}`
    );
  }
};

/** The notes a session reads, mirrored under ref/ for the triage agents to grep. */
const snapshot = async (dir, project, exclude) => {
  const paths = [];
  const walk = async folder => {
    const {files} = await api('GET', `/notes/${encodePath(folder)}/`);
    for (const name of files) {
      if (name.endsWith('/')) {
        if (name !== 'archive/') await walk(`${folder}/${name.slice(0, -1)}`);
      } else if (name.endsWith('.md')) paths.push(`${folder}/${name}`);
    }
  };
  await walk('topics');
  await walk(`projects/${project}`);
  paths.push('projects/agent-workflow/feedback.md');
  const wanted = paths.filter(p => !exclude(p));
  const written = await pool(
    wanted.map(p => async () => {
      const answer = await request('GET', `/notes/${encodePath(p)}`);
      if (!answer.ok) return false;
      mkdirSync(dirname(join(dir, 'ref', p)), {recursive: true});
      writeFileSync(join(dir, 'ref', p), answer.text);
      return true;
    })
  );
  return {planned: wanted.length, written: written.filter(Boolean).length};
};

const prepare = async () => {
  const path = positional[0];
  if (!path || !path.endsWith('.md')) fail(2, `prepare needs a note path ending in .md\n${usage}`);
  const project = /^projects\/([^/]+)\//.exec(path)?.[1];
  if (!project) fail(2, `${path} is not a project note (projects/<name>/…)`);
  const note = await request('GET', `/notes/${encodePath(path)}`);
  if (!note.ok) fail(1, `GET ${path}: ${note.status}`);
  if (note.headers.get('x-program-clerk-composed') === 'true')
    fail(
      3,
      `${path} is a folder already: run prepare on the piece past its bound, not on the composed view`
    );
  const about = await request('GET', `/notes/${encodePath(dirname(path))}/_about.md`);
  const mode =
    about.ok && splitFrontmatter(about.text).body.trimStart().startsWith(ATOMIZED)
      ? 'piece'
      : 'note';
  const split = mode === 'piece' ? splitPiece(note.text) : splitNote(note.text);
  const dir = opts['out-dir'] ?? mkdtempSync(join(tmpdir(), 'pc-reorg-'));
  mkdirSync(join(dir, 'shards'), {recursive: true});
  mkdirSync(join(dir, 'out'), {recursive: true});
  const pass = opts.full ? 'full' : 'light';
  const shards = shardRows(split.rows, Number(opts['shard-kb'] ?? SHARD_KB) * 1024).map(
    (rows, i) => ({
      name: `${pass}-${i + 1}`,
      rows
    })
  );
  const unit = mode === 'piece' ? 'BULLET' : 'SECTION';
  for (const shard of shards)
    writeFileSync(join(dir, 'shards', `${shard.name}.md`), shardText(shard.rows, unit));
  const bytes = split.rows.reduce((sum, r) => sum + r.bytes, 0);
  const repo = opts.repo ?? join(homedir(), 'Open', project);
  // The note as planned, which `write` fences its supersede on (3e, vault-storage D546).
  const units = {
    path,
    project,
    mode,
    pass,
    repo,
    place: mode === 'piece' ? placeOf(split.frontmatter) : {},
    rows: split.rows,
    etag: note.headers.get('etag'),
    text: note.text
  };
  writeFileSync(join(dir, 'units.json'), JSON.stringify(units));
  const ref = await snapshot(dir, project, p => p === path);
  const fill = {
    NOTE: path,
    PROJECT: project,
    REPO: repo,
    REF: join(dir, 'ref'),
    MODE: mode,
    UNIT: unit.toLowerCase(),
    SIZE_KB: String(kb(bytes)),
    COUNT: String(split.rows.length)
  };
  const template = readFileSync(new URL('./brief.md', import.meta.url), 'utf8');
  writeFileSync(
    join(dir, 'brief.md'),
    template.replace(/\{\{(\w+)\}\}/g, (m, k) => fill[k] ?? m)
  );
  console.log(
    JSON.stringify(
      {
        dir,
        path,
        mode,
        pass,
        units: split.rows.length,
        kb: kb(bytes),
        ref,
        shards: shards.map(s => ({
          name: s.name,
          units: s.rows.length,
          kb: kb(s.rows.reduce((sum, r) => sum + r.bytes, 0)),
          range: `${s.rows[0].n}–${s.rows.at(-1).n}`,
          out: join(dir, 'out', `${s.name}.json`)
        })),
        estimate: estimateOf(mode, bytes)
      },
      null,
      1
    )
  );
};

const merge = () => {
  const dir = opts.dir ?? fail(2, usage);
  const names = readdirSync(join(dir, 'shards'))
    .filter(f => f.endsWith('.md'))
    .map(f => f.slice(0, -3))
    .sort();
  const absent = names.filter(n => !existsSync(join(dir, 'out', `${n}.json`)));
  if (absent.length) fail(3, `no result yet for: ${absent.join(', ')}`);
  let merged;
  try {
    merged = mergeResults(
      names.map(name => ({name, result: readJson(join(dir, 'out', `${name}.json`))}))
    );
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    fail(3, err.message);
  }
  writeFileSync(join(dir, 'keep-all.json'), JSON.stringify(merged, null, 1));
  const bySubject = Map.groupBy(merged.keep, k => k.subject);
  const lines = [];
  for (const [subject, items] of [...bySubject].sort((a, b) => b[1].length - a[1].length)) {
    lines.push(`\n##### ${subject} (${items.length})`);
    for (const k of items.toSorted(byDate)) {
      const ev =
        k.class === 'D' ? '' : ` || ${(k.evidence ?? '').replace(/\s+/g, ' ').slice(0, 160)}`;
      lines.push(`[${k.id}] §${k.n} ${k.date} ${k.class}: ${k.text}${ev}`);
    }
  }
  writeFileSync(join(dir, 'keep-read.txt'), lines.join('\n') + '\n');
  const total = CLASSES.reduce((sum, c) => sum + merged.bytes[c], 0) || 1;
  console.log(`shards ${names.length}, units ${merged.sections}, bullets ${merged.bullets}`);
  for (const c of CLASSES)
    console.log(
      `  ${c.padEnd(7)} ${String(merged.counts[c]).padStart(5)} bullets  ${((100 * merged.bytes[c]) / total).toFixed(1).padStart(5)}%`
    );
  const keptBytes = merged.keep.reduce((sum, k) => sum + Buffer.byteLength(k.text), 0);
  console.log(
    `keep ${merged.keep.length} items, ${kb(keptBytes)} KB of text; read ${join(dir, 'keep-read.txt')}`
  );
  for (const [subject, items] of bySubject) console.log(`  ${subject}: ${items.length}`);
  console.log(`defects reported: ${merged.defects.length}`);
  for (const {shard, defect} of merged.defects) console.log(`  [${shard}] ${defect}`);
};

const loadPlan = async units => {
  const plan = readJson(opts.plan ?? fail(2, usage));
  const problems = [];
  const folder = folderOf(units);
  const held = new Set((await listRecords(`${folder}/`, 'filePath')).map(r => r.filePath));
  held.delete(units.path);
  const names = new Set();
  for (const piece of plan.pieces ?? []) {
    for (const key of ['name', 'title', 'tags', 'summary', 'keyConcepts', 'items'])
      if (!(key in piece)) problems.push(`piece ${piece.name ?? '?'} lacks \`${key}\``);
    if (!/^[a-z0-9-]+$/.test(piece.name ?? ''))
      problems.push(`piece name ${piece.name} is not kebab-case`);
    if (names.has(piece.name)) problems.push(`two pieces are named ${piece.name}`);
    names.add(piece.name);
    if (held.has(`${folder}/${piece.name}.md`))
      problems.push(
        `${folder}/${piece.name}.md is in the folder already, and the write would replace it: name the piece otherwise, and move a lesson there by hand after the write`
      );
    if ((piece.summary ?? '').length >= 3000)
      problems.push(`piece ${piece.name}'s summary is 3,000 characters or more`);
  }
  if (!plan.pieces?.length) problems.push('the plan names no pieces');
  if (problems.length) fail(3, `plan rejected:\n${problems.join('\n')}`);
  return plan;
};

const folderOf = ({mode, path}) => (mode === 'piece' ? dirname(path) : path.slice(0, -3));

const piecesOf = (dir, plan, units) => {
  const merged = readJson(join(dir, 'keep-all.json'));
  const folder = folderOf(units);
  const {place} = units;
  const sources = units.mode === 'piece' ? Object.fromEntries(units.rows.map(r => [r.n, r])) : null;
  let built;
  try {
    built = buildPieces(merged.keep, plan, {sources, place});
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    fail(3, err.message);
  }
  return built.map(b => ({
    ...b,
    path: `${folder}/${b.name}.md`,
    frontmatter: frontmatterOf(
      plan.pieces.find(p => p.name === b.name),
      {folder, place}
    )
  }));
};

/** Note mode's `_about.md` body, checked before anything is written. */
const aboutOf = (dir, plan, units) => {
  const about = plan.about ?? fail(3, 'note mode needs `about` in the plan');
  const text = readFileSync(inDir(dir, about.bodyFile), 'utf8');
  if (!text.trimStart().startsWith(ATOMIZED))
    fail(
      3,
      `the _about.md body must open with "${ATOMIZED}" so the server reads the folder as a note's pieces`
    );
  if (text.includes('> Supersedes'))
    fail(3, 'the _about.md body must not carry a Supersedes footer: the server appends it');
  return aboutBody(text, folderOf(units));
};

/** The pieces as files, which a write cut short is finished from by hand. */
const savePieces = (dir, pieces) => {
  mkdirSync(join(dir, 'pieces'), {recursive: true});
  for (const p of pieces) {
    writeFileSync(join(dir, 'pieces', `${p.name}.md`), p.body);
    writeFileSync(join(dir, 'pieces', `${p.name}.fm.json`), JSON.stringify(p.frontmatter, null, 1));
  }
};

const build = async () => {
  const dir = opts.dir ?? fail(2, usage);
  const units = readJson(join(dir, 'units.json'));
  const plan = await loadPlan(units);
  const pieces = piecesOf(dir, plan, units);
  savePieces(dir, pieces);
  if (units.mode === 'note')
    writeFileSync(join(dir, 'pieces', '_about.md'), aboutOf(dir, plan, units));
  for (const p of pieces) {
    const flag = p.bytes > PIECE_KB * 1024 ? `  over ${PIECE_KB} KB: split it` : '';
    console.log(`${p.path}  ${p.items} items  ${(p.bytes / 1024).toFixed(1)} KB${flag}`);
  }
  console.log(
    `${pieces.length} pieces, ${pieces.reduce((s, p) => s + p.items, 0)} lessons, ${kb(pieces.reduce((s, p) => s + p.bytes, 0))} KB; read ${join(dir, 'pieces')} before write`
  );
};

/** Confirms the folder's summary against the composed note, through the plugin's enrich refresh. */
const confirmFolderSummary = (dir, aboutPath, agent, holder) => {
  let enrich;
  try {
    enrich = pluginScript('sweep/enrich.mjs');
  } catch (err) {
    return err.message;
  }
  writeFileSync(join(dir, 'about.txt'), `${aboutPath}\n`);
  const ws = join(dir, 'about-ws.json');
  const run = args => spawnSync(process.execPath, [enrich, ...args], {encoding: 'utf8'});
  const prepared = run([
    'prepare',
    '--refresh',
    `--records=${join(dir, 'about.txt')}`,
    `--holder=${holder}-about`,
    `--out=${ws}`
  ]);
  if (prepared.status !== 0) return `prepare exited ${prepared.status}: ${prepared.stderr.trim()}`;
  // Written again, never summaryHolds: the plugin takes that only after an agent read every page.
  const {summary, key_concepts, complexity} = agent;
  writeFileSync(
    join(dir, 'about-enr.json'),
    JSON.stringify({[aboutPath]: {summary, key_concepts, complexity}})
  );
  const applied = run([
    'apply',
    `--worksheet=${ws}`,
    `--enrichments=${join(dir, 'about-enr.json')}`
  ]);
  return applied.status === 0 ? null : `apply exited ${applied.status}: ${applied.stderr.trim()}`;
};

const verify = async (folder, expected) => {
  const composed = await request('GET', `/notes/${encodePath(folder)}.md`);
  const listing = await listRecords(`${folder}/`, 'filePath,agentSummary');
  const direct = listing.filter(r => !r.filePath.slice(folder.length + 1).includes('/'));
  const resolved = await request('GET', `/resolve?${new URLSearchParams({wikilink: folder})}`);
  const lint = await api('GET', '/system/lint');
  return {
    composed: composed.headers.get('x-program-clerk-composed') === 'true',
    composedKb: kb(Buffer.byteLength(composed.text)),
    records: direct.length,
    expected,
    withoutSummary: direct.filter(r => !r.agentSummary).map(r => r.filePath),
    resolvesTo: resolved.json?.filePath ?? null,
    lint: {ok: lint.ok, totalIssues: lint.totalIssues}
  };
};

const write = async () => {
  const dir = opts.dir ?? fail(2, usage);
  const units = readJson(join(dir, 'units.json'));
  const plan = await loadPlan(units);
  const pieces = piecesOf(dir, plan, units);
  const holder = opts.holder ?? `${hostname().split('.')[0]}/pc-reorg`;
  const folder = folderOf(units);
  let successor;
  if (units.mode === 'note') {
    const {about} = plan;
    const body = aboutOf(dir, plan, units);
    successor = {
      path: `${folder}/_about.md`,
      frontmatter: {
        title: about.title,
        type: 'meta',
        status: 'active',
        tags: about.tags,
        related: about.related ?? [],
        agent: {
          summary: about.summary,
          key_concepts: about.keyConcepts,
          tags_suggested: [],
          related_proposed: [],
          edge_classifications: {},
          complexity: 'hub',
          derived_from_hash: 'auto'
        }
      },
      body
    };
  } else {
    const same = pieces.find(p => p.path === units.path);
    if (!same)
      fail(
        3,
        `piece mode needs a plan piece named ${basename(units.path, '.md')}, which takes the old path`
      );
    successor = same;
  }
  const rest = pieces.filter(p => p !== successor);
  console.log(
    `${units.mode} mode: supersede ${units.path} by ${successor.path}, then write ${rest.length} pieces under ${folder}/`
  );
  if (opts['dry-run']) {
    for (const p of rest)
      console.log(`  would write ${p.path} (${(p.bytes / 1024).toFixed(1)} KB)`);
    return;
  }
  const items = units.mode === 'note' ? [units.path, `${folder}/`] : [units.path];
  const claim = await api('POST', '/leases/claim', {
    holder,
    resources: items.map(item => `note:${item}`),
    ttlSeconds: 3600
  });
  const release = () => api('POST', '/leases/release', {holder, claimToken: claim.claimToken});
  if (claim.held.length) {
    if (claim.claimToken) await release();
    fail(3, `another pass holds: ${claim.held.map(h => `${h.resource} (${h.holder})`).join(', ')}`);
  }
  let written = 0;
  let archived = null;
  try {
    const superseded = await api(
      'POST',
      '/notes/supersede',
      {
        oldPath: units.path,
        newPath: successor.path,
        frontmatter: successor.frontmatter,
        body: successor.body,
        claimToken: claim.claimToken,
        strictTags: true
      },
      units.etag ? {'If-Match': units.etag} : {}
    );
    archived = superseded.old.path;
    console.log(`archived ${units.path} at ${archived}; ${superseded.new.path} written`);
    // only the answer says which slot the old note took; the successor's link is the server's footer
    for (const p of rest) p.frontmatter.related.push(`[[${archived.slice(0, -'.md'.length)}]]`);
    savePieces(dir, rest);
    for (const p of rest) {
      await api('PUT', `/notes/${encodePath(p.path)}`, {
        frontmatter: p.frontmatter,
        body: p.body,
        strictTags: true
      });
      written++;
      console.log(`  wrote ${p.path}`);
    }
  } catch (err) {
    await release();
    const next = archived
      ? `the old note is archived at ${archived}, so never re-run write (its path is gone): put each missing piece from ${join(dir, 'pieces')} with pc-put.mjs <path> --fm <name>.fm.json --body <name>.md, then confirm the folder summary and verify`
      : err.cause?.status === 412
        ? `nothing was superseded: ${units.path} changed since prepare, so run rebase --dir=${dir} for what was added`
        : 'nothing was superseded, so fix the cause and run write again';
    fail(
      1,
      `${err.message}\nwritten ${written} of ${rest.length} pieces; the claim is released; ${next}`
    );
  }
  console.log(`written ${written} of ${rest.length} pieces planned`);
  if (units.mode === 'note') {
    const problem = confirmFolderSummary(dir, successor.path, successor.frontmatter.agent, holder);
    console.log(
      problem
        ? `folder summary not confirmed (${problem}); the sweep's folder stage refreshes it`
        : 'folder summary confirmed against the composed note'
    );
  } else
    console.log(
      "folder summary left to the sweep's folder stage, since the pieces under it changed"
    );
  await release();
  const expected = units.mode === 'note' ? pieces.length + 1 : null;
  console.log(JSON.stringify(await verify(folder, expected), null, 1));
};

/**
 * After write's supersede was refused because the note changed since prepare (3e, vault-storage
 * D546): the units appended since go into a shard of their own for the same triage, and the note
 * as read now becomes the one write fences on.
 */
const rebase = async () => {
  const dir = opts.dir ?? fail(2, usage);
  const units = readJson(join(dir, 'units.json'));
  if (!units.etag || typeof units.text !== 'string')
    fail(
      3,
      `${join(dir, 'units.json')} carries no tag, from a prepare before the fence: run prepare again`
    );
  const note = await request('GET', `/notes/${encodePath(units.path)}`);
  if (!note.ok) fail(1, `GET ${units.path}: ${note.status}`);
  const etag = note.headers.get('etag');
  if (etag === units.etag) {
    console.log(`${units.path} is as prepare read it: run write again`);
    return;
  }
  let rows;
  try {
    rows = tailRows(units.mode, units.text, note.text, Math.max(0, ...units.rows.map(r => r.n)));
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    fail(3, `${units.path}: ${err.message}; run prepare again`);
  }
  const name = `tail-${readdirSync(join(dir, 'shards')).filter(f => /^tail-\d+\.md$/.test(f)).length + 1}`;
  if (rows.length)
    writeFileSync(
      join(dir, 'shards', `${name}.md`),
      shardText(rows, units.mode === 'piece' ? 'BULLET' : 'SECTION')
    );
  writeFileSync(
    join(dir, 'units.json'),
    JSON.stringify({...units, rows: [...units.rows, ...rows], etag, text: note.text})
  );
  console.log(
    JSON.stringify(
      {
        path: units.path,
        appended: rows.length,
        ...(rows.length
          ? {
              shard: {
                name,
                units: rows.length,
                range: `${rows[0].n}–${rows.at(-1).n}`,
                out: join(dir, 'out', `${name}.json`)
              },
              next: 'triage the shard with brief.md into its out file, merge, place its kept items in the plan, then build and write'
            }
          : {next: 'nothing but whitespace was added: write again'})
      },
      null,
      1
    )
  );
};

const commands = {measure, prepare, merge, build, write, rebase};
try {
  await commands[command]();
} catch (err) {
  fail(1, err.cause ? `${err.message} (${JSON.stringify(err.cause)})` : err.message);
}
