#!/usr/bin/env node

// Usage: run-gates.mjs [project-dir] [gate...] [--silence=SECONDS]
//
// Runs the project's gates one at a time and reads each exit code. Prints one JSON object, and exits 1
// when a gate failed, ran no test, or printed nothing for the silence, 300 seconds by default.

import {spawn} from 'node:child_process';
import {appendFileSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {gatesOf} from '../release-check/gates.mjs';

const args = process.argv.slice(2);
const [dir = '.', ...asked] = args.filter(arg => !arg.startsWith('--'));
const silence = Number(args.find(arg => arg.startsWith('--silence='))?.split('=')[1] ?? 300);
const root = path.resolve(dir);
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

// The last count each runner of the fleet prints: tape-six's, node's, and the one deep6 and yopl share.
const COUNTS = [
  /\btests: ([\d,]+), asserts/g,
  /^(?:#|ℹ) tests (\d+)/gm,
  /Finished ([\d,]+) tests/g
];
const countOf = text => {
  for (const pattern of COUNTS) {
    const last = [...text.matchAll(pattern)].at(-1);
    if (last) return Number(last[1].replaceAll(',', ''));
  }
  return undefined;
};

const runGate = (script, log) =>
  new Promise(done => {
    // A group of its own, so that stopping a gate stops what it started.
    const child = spawn('npm', ['run', script], {
      cwd: root,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let timer,
      silent = false;
    const heard = data => {
      appendFileSync(log, data);
      clearTimeout(timer);
      timer = setTimeout(() => {
        silent = true;
        process.kill(-child.pid, 'SIGKILL');
      }, silence * 1000);
    };
    heard('');
    for (const stream of [child.stdout, child.stderr]) stream.on('data', heard);
    child.on('close', status => {
      clearTimeout(timer);
      done(silent ? `silent for ${silence} s` : status);
    });
  });

const logs = mkdtempSync(path.join(tmpdir(), 'run-gates-'));
const gates = [],
  failed = [],
  uncounted = [];
for (const script of asked.length ? asked : gatesOf(pkg)) {
  const started = Date.now();
  const log = path.join(logs, `${script.replaceAll(':', '-')}.log`);
  const code = await runGate(script, log);
  const gate = {script, code, seconds: Math.round((Date.now() - started) / 1000)};
  gates.push(gate);
  if (script.startsWith('test')) {
    gate.tests = countOf(readFileSync(log, 'utf8').replace(/\x1b\[[0-9;]*m/g, ''));
    if (gate.tests === undefined) uncounted.push(script);
  }
  if (code === 0 && gate.tests !== 0) continue;
  failed.push(script);
  gate.log = log;
}
if (!failed.length) rmSync(logs, {recursive: true});
console.log(JSON.stringify({gates, failed, uncounted}, null, 2));
process.exitCode = failed.length ? 1 : 0;
