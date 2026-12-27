#!/usr/bin/env node

// The constructive gate in one call: the gate, its answers, and the lines that need a reader.
// With --file, a run that leaves nothing to read is recorded, its corpus note filed, and its
// run-check handed to apodict.
// APODICTUM_PINNED: the test seam, an engine folder in place of the pinned copy.

import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import process from 'node:process';
import {fileURLToPath} from 'node:url';
import {pluginScript} from '../pc-notes/program-clerk-plugin.mjs';

if (!import.meta.main) throw new Error('check.mjs is a CLI entry point, not a module: run it');

const USAGE = `Usage, from the root of the repository whose change is checked:
  check.mjs [gate arguments]
  check.mjs --file SLUG --reading FILE [--hand FILE]... [--as-read [--ring NAME]] [gate arguments]

--file SLUG      files the run: the corpus note, named by the day, the repository, and SLUG, and the
                 run-check handoff. The same SLUG on the same day replaces the note.
--reading FILE   what you read past the gate, or that you found nothing; - reads it from stdin
--hand FILE      requests asked by hand, filed with the gate's
--as-read        files a run that left something to read, once you have read it
--ring NAME      your ListAgents name, for the answer to such a run
Everything else goes to the gate (gate.js --help).

Exit codes: 0 done · 1 a step failed · 2 usage · 3 the run is no pass, or is not filed yet`;

const engine = process.env.APODICTUM_PINNED || join(homedir(), '.cache/apodict/pinned/current');
const UPDATE =
  'git -C ~/Open/apodict pull --ff-only && node ~/Open/apodict/service/snapshot.js --harvester';
const pcPut = fileURLToPath(new URL('../pc-notes/pc-put.mjs', import.meta.url));

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const VALUED = new Set(['--file', '--reading', '--ring', '--hand']);
const own = {},
  hand = [],
  gateArgs = [];
let asRead = false;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; ++i) {
  const arg = args[i];
  if (arg === '--help' || arg === '-h') {
    console.log(USAGE);
    process.exit(0);
  }
  if (arg === '--as-read') asRead = true;
  else if (VALUED.has(arg)) {
    const value = args[++i] ?? fail(2, `${arg} needs a value\n${USAGE}`);
    if (arg === '--hand') hand.push(value);
    else own[arg.slice(2)] = value;
  } else gateArgs.push(arg);
}
if (!own.file !== !own.reading) fail(2, `--file and --reading go together\n${USAGE}`);
if (!own.file && (asRead || own.ring || hand.length))
  fail(2, `only a filed run takes --as-read, --ring, or --hand\n${USAGE}`);
if (own.file && !/^[a-z\d]+(?:-[a-z\d]+)*$/.test(own.file))
  fail(2, `--file ${own.file}: lowercase words joined by hyphens`);
if (!existsSync(join(engine, 'bin/gate.js')))
  fail(1, `no pinned copy of apodict at ${engine}: publish it with ${UPDATE}`);

const service = process.env.APODICTUM_API_URL ? ['--url', process.env.APODICTUM_API_URL] : [];
let work;
process.on('exit', () => work && rmSync(work, {recursive: true, force: true}));

const run = (script, list, passes = [0]) => {
  const {status, stdout, stderr, error} = spawnSync(process.execPath, [script, ...list], {
    encoding: 'utf8',
    maxBuffer: 1 << 28
  });
  if (error) throw error;
  if (!passes.includes(status)) fail(status === 2 ? 2 : 1, (stderr + stdout).trim());
  return {status, stdout, stderr};
};
const bin = (name, list, passes) => run(join(engine, 'bin', name), list, passes);

const reading = own.reading && readFileSync(own.reading === '-' ? 0 : own.reading, 'utf8');
work = mkdtempSync(join(tmpdir(), 'apodictum-check-'));
const at = name => join(work, name);
const batch = at('batch.json');

const gate = bin('gate.js', [...gateArgs, '--out', batch], [0, 3]);
const summary = bin('query.js', ['--summary', '--brief', ...service, batch], [0, 2, 3]);
if (summary.status === 2) {
  if (!bin('query.js', ['--help']).stdout.includes('--brief'))
    fail(
      1,
      `the pinned copy of apodict at ${engine} is older than this script: update it with ${UPDATE}`
    );
  fail(2, (summary.stderr + summary.stdout).trim());
}
process.stderr.write(summary.stderr);
process.stdout.write(summary.stdout);
const listing = gate.stderr.trimEnd().split(/\r?\n/);
console.log(gate.status ? listing.join('\n') : listing.at(-1));
process.exitCode = gate.status || summary.status;

const file = () => {
  if (!hand.length && !JSON.parse(readFileSync(batch, 'utf8')).length)
    return 'nothing was asked, so nothing is filed';
  const {repo} = JSON.parse(readFileSync(at('batch.sites.json'), 'utf8')).run;
  if (repo === 'apodict') fail(2, 'apodict keeps its own records: bin/ledger.js record there');
  const store = at(`${repo}.json`);
  const day = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString();
  const note = `projects/apodict/corpus/${day.slice(0, 10)}-${repo}-${own.file}.md`;
  writeFileSync(at('reading.md'), reading);
  bin('ledger.js', ['record', ...service, '--store', store, batch, ...hand]);
  const draft = (...more) =>
    bin(
      'corpus-note.js',
      [
        batch,
        ...hand.flatMap(path => ['--hand', path]),
        ...['--store', store, '--slug', own.file.replaceAll('-', ' '), '--path', note],
        ...['--reading', at('reading.md'), '--fm', at('fm.json'), '--note', at('note.md')],
        ...['--handoff', at('handoff.md'), ...more]
      ],
      [0, 3]
    );
  const clean = draft('--if-clean').status === 0;
  if (!clean) {
    if (!asRead) {
      process.exitCode = 3;
      return 'not filed: read the lines above, then run this again with --as-read';
    }
    draft(...(own.ring ? ['--ring', own.ring] : []));
  }
  const send = pluginScript('handoff.mjs');
  run(pcPut, [note, '--fm', at('fm.json'), '--body', at('note.md')]);
  const sent = run(
    send,
    [
      'send',
      join(homedir(), 'Open/apodict'),
      ...['--kind', 'run-check', '--body-file', at('handoff.md'), '--json'],
      ...['--file', hand.length ? at('handoff.batch.json') : batch]
    ],
    [0, 1]
  );
  if (sent.status && !sent.stderr.includes('handoffResolved')) fail(1, sent.stderr.trim());
  // the plugin through 0.10.0 fails on questions that apodict has taken
  const {id, status, next} = sent.status ? {status: 'done'} : JSON.parse(sent.stdout);
  if (status === 'done') return `filed: ${note}\napodict has recorded these questions already`;
  if (next) return `filed: ${note}\nrun-check ${id} is ${status}: ${next}`;
  return `filed: ${note}\nrun-check ${id}${clean ? '' : ', to ring apodict with'}`;
};
if (own.file) console.log(file());
