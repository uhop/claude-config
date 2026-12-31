#!/usr/bin/env node
// Runs every check of this repository side by side, and prints what failed and a line for each group:
// Prettier; the script tests here, and again without git's global settings; the hook tests here; and
// both kinds of tests again as CI runs them, each in a clean environment and a home of its own.
//
//   checks.mjs [--jobs N]     N processes at once, by default three quarters of the processors
//
// Exits 1 when a check failed, 2 when none could start, and 3 when another session holds this
// machine for a timed run.

import process from 'node:process';
import {execFileSync, spawn} from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync
} from 'node:fs';
import {availableParallelism, hostname, tmpdir} from 'node:os';
import {delimiter, dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {isOk, pcConnection, statusOf} from './skills/pc-notes/pc-connection.mjs';
import {pluginModule} from './skills/pc-notes/program-clerk-plugin.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const TAIL_CHARS = 64 * 1024;
const TAIL_LINES = 40;

/** Runs one job, `{command, args, env}`; answers its exit status and the end of its output. */
const runJob = ({command, args, env = process.env}) =>
  new Promise(resolve => {
    let output = '';
    const keep = chunk => (output = (output + chunk).slice(-TAIL_CHARS));
    const child = spawn(command, args, {cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe']});
    child.stdout.setEncoding('utf8').on('data', keep);
    child.stderr.setEncoding('utf8').on('data', keep);
    child.on('error', err => resolve({status: -1, output: err.message}));
    child.on('close', (code, signal) => resolve({status: code ?? signal, output}));
  });

/** Runs the jobs, at most `width` at once, and hands each to `done` with its result as it ends. */
export const runJobs = async (jobs, width, done, run = runJob) => {
  const waiting = jobs.values();
  const work = async () => {
    for (const job of waiting) done(job, await run(job));
  };
  await Promise.all(Array.from({length: Math.min(width, jobs.length)}, work));
};

/** The lease, of those on a machine, by which another session than `holder` times a run there. */
export const timedByOther = (leases, holder) =>
  leases.find(l => l.holder !== holder && (l.attestation ?? '').startsWith('timed:')) ?? null;

const machineLease = async () => {
  const {conn, problem} = await pcConnection();
  if (!conn) throw new Error(problem);
  const [{request}, {holderOf, sessionOf}] = await Promise.all([
    pluginModule('lib/http.mjs'),
    pluginModule('lib/common.mjs')
  ]);
  const route = `/leases?resource=host:${hostname().split('.')[0]}`;
  const answer = await request(conn, route);
  if (!isOk(answer)) throw new Error(`GET ${route}: ${statusOf(answer)}`);
  const id = sessionOf();
  return timedByOther(JSON.parse(answer.text).items, id ? holderOf(id) : null);
};

const tscOnPath = () =>
  process.env.PATH.split(delimiter)
    .map(dir => join(dir, 'tsc'))
    .find(existsSync);

/** Homes as `.github/workflows/tests.yml` sets one up: the installer's links, git's, and tsc. */
const cleanHomes = work => {
  const env = home => ({
    HOME: home,
    TMPDIR: join(home, 'temp'),
    PATH: `${join(home, 'bin')}:${dirname(process.execPath)}:/usr/bin:/bin`
  });
  const model = join(work, 'model');
  mkdirSync(model);
  const inModel = (command, ...args) =>
    execFileSync(command, args, {cwd: ROOT, env: {...env(model), TMPDIR: work}, stdio: 'pipe'});
  inModel('node', 'install.mjs', '--apply');
  inModel('git', 'config', '--global', 'user.name', 'ci');
  inModel('git', 'config', '--global', 'user.email', 'ci@example.invalid');
  const tsc = tscOnPath();
  if (tsc) {
    mkdirSync(join(model, 'bin'));
    symlinkSync(tsc, join(model, 'bin/tsc'));
  }
  let n = 0;
  return () => {
    const home = join(work, `home-${++n}`);
    cpSync(model, home, {recursive: true, verbatimSymlinks: true});
    // The temporary folder is behind a symlink on macOS, and in CI.
    mkdirSync(join(home, 'temp-real'));
    symlinkSync(join(home, 'temp-real'), join(home, 'temp'));
    return env(home);
  };
};

const jobsIn = work => {
  const listed = pattern =>
    execFileSync(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard', '--deduplicate', '--', pattern],
      {cwd: ROOT, encoding: 'utf8'}
    )
      .split(/\r?\n/)
      .filter(Boolean);
  const hooks = listed('hooks/test/*.test.sh');
  const scripts = listed('*.test.mjs');
  const nextHome = cleanHomes(work);
  const hook = (group, env) => file => ({group, name: file, command: 'bash', args: [file], env});
  const script = (group, env) => file => ({
    group,
    name: file,
    command: process.execPath,
    args: ['--test', file],
    env
  });
  return [
    ...hooks.map(hook('hook tests')),
    ...hooks.map(file => hook('hook tests as in CI', nextHome())(file)),
    {group: 'formatting', name: 'prettier', command: 'npx', args: ['prettier', '--check', '.']},
    ...scripts.map(script('script tests')),
    ...scripts.map(
      script("script tests without git's global settings", {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null'
      })
    ),
    ...scripts.map(file => script('script tests as in CI', nextHome())(file))
  ];
};

const main = async () => {
  const {values} = parseArgs({options: {jobs: {type: 'string'}}});
  const width = Number(values.jobs ?? Math.max(2, Math.floor(availableParallelism() * 0.75)));
  if (!Number.isInteger(width) || width < 1)
    throw new RangeError(`--jobs takes a whole number from 1, got: ${values.jobs}`);

  let held = null;
  try {
    held = await machineLease();
  } catch (err) {
    console.log(`The lease of this machine was not read, so the checks run: ${err.message}`);
  }
  if (held) {
    console.error(
      `${held.holder} holds this machine for a timed run, until ${new Date(held.expiresAt).toLocaleTimeString()} at the latest: ${held.attestation}`
    );
    return 3;
  }

  const started = performance.now();
  const work = mkdtempSync(join(realpathSync(tmpdir()), 'checks-'));
  process.on('exit', () => rmSync(work, {recursive: true, force: true}));
  const jobs = jobsIn(work);
  const groups = new Map(jobs.map(({group}) => [group, {planned: 0, passed: 0, failed: 0}]));
  for (const {group} of jobs) ++groups.get(group).planned;
  await runJobs(jobs, width, ({group, name}, {status, output}) => {
    const count = groups.get(group);
    if (status === 0) {
      ++count.passed;
      return;
    }
    ++count.failed;
    const lines = output.trimEnd().split(/\r?\n/).slice(-TAIL_LINES);
    console.log([`FAILED: ${name}, ${group}, exit ${status}`, ...lines, ''].join('\n'));
  });
  for (const [group, {planned, passed, failed}] of groups)
    console.log(`${group}: ${passed} of ${planned} passed${failed ? `, ${failed} FAILED` : ''}`);
  console.log(`${Math.round((performance.now() - started) / 1000)} s, ${width} at once`);
  return [...groups.values()].every(({planned, passed}) => passed === planned) ? 0 : 1;
};

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
  }
}
