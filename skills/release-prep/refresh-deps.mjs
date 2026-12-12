#!/usr/bin/env node

// Usage: refresh-deps.mjs [project-dir]
//
// Raises every dependency range to the version the release digest asks for, reinstalls from nothing
// under the same wait, and audits. Prints one JSON object; exits 1 with `error`, and the package files
// as they were, when npm cannot do it.

import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {ageFlags, floorOf, isNewer, isOurs, staleDeps} from '../release-check/stale-deps.mjs';

const root = path.resolve(process.argv[2] ?? '.');
const at = name => path.join(root, name);
const load = name => (existsSync(at(name)) ? readFileSync(at(name), 'utf8') : null);
const save = (name, text) =>
  text === null ? rmSync(at(name), {force: true}) : writeFileSync(at(name), text);

const run = (command, args) => {
  const {status, stdout, stderr, error} = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });
  return {
    ok: status === 0,
    out: (stdout ?? '').trim(),
    err: (stderr || error?.message || '').trim()
  };
};

const manifest = load('package.json');
if (manifest === null) {
  console.error(`no package.json in ${root}`);
  process.exit(2);
}
const pkg = JSON.parse(manifest);
const lockfile = load('package-lock.json');

const versionsOf = text =>
  new Map(
    Object.entries(JSON.parse(text ?? '{}').packages ?? {})
      .filter(([place, {version}]) => place && version)
      .map(([place, {version}]) => [place, version])
  );
const nameOf = place => place.replace(/^.*node_modules\//, '');

// npm audit's counts and the packages it names; null when the registry gives no answer.
const audit = () => {
  try {
    const {metadata, vulnerabilities} = JSON.parse(run('npm', ['audit', '--json']).out);
    const {critical, high, moderate, low, total} = metadata.vulnerabilities;
    return {counts: {critical, high, moderate, low, total}, names: Object.keys(vulnerabilities)};
  } catch {
    return null;
  }
};

const raise = items => {
  let text = manifest;
  const changed = [],
    left = [];
  for (const {name, declared, latest} of items) {
    const floor = floorOf(declared);
    if (!floor) left.push({name, range: declared, latest});
    if (!floor || !isNewer(latest, floor)) continue;
    const entry = `${JSON.stringify(name)}: ${JSON.stringify(declared)}`;
    for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      if (pkg[section]?.[name] !== declared) continue;
      const place = text.indexOf(entry, text.indexOf(`"${section}"`));
      if (place < 0) throw new Error(`${name}: its range is not written as ${entry}`);
      const range = JSON.stringify(declared.replace(floor, latest));
      text =
        text.slice(0, place) +
        `${JSON.stringify(name)}: ${range}` +
        text.slice(place + entry.length);
      const major = latest.split('.')[0] !== floor.split('.')[0];
      changed.push({name, section, from: floor, to: latest, major});
    }
  }
  return {text, changed, left};
};

// Installs from nothing, and answers the packages let through since the manifest itself asks for a
// version that young: an earlier refresh took it as a security fix, or a person did.
const declared = {...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies};
const install = exempt => {
  const free = new Set(exempt),
    young = [];
  for (;;) {
    rmSync(at('node_modules'), {recursive: true, force: true});
    rmSync(at('package-lock.json'), {force: true});
    const {ok, err} = run('npm', ['install', '--no-fund', '--no-audit', ...ageFlags([...free])]);
    if (ok) return young;
    // One of our own packages that another brings in is known only when npm asks for it.
    const name = /No matching version found for (@?[^@\s]+)@.* with a date before/.exec(err)?.[1];
    if (!name || free.has(name)) throw new Error(err.slice(0, 2000));
    if (!isOurs(run, name)) {
      if (!(name in declared)) throw new Error(err.slice(0, 2000));
      young.push(name);
    }
    free.add(name);
  }
};

const attempt = exempt => {
  save('package.json', manifest);
  let stale = staleDeps({root, pkg, run, exempt});
  if (stale.missing) {
    install(exempt);
    stale = staleDeps({root, pkg, run, exempt});
  }
  if (stale.error) throw new Error(stale.error);
  const {text, changed, left} = raise(stale.items);
  save('package.json', text);
  const young = install([...exempt, ...stale.ours]);
  const lock = load('package-lock.json');
  return {text, lock, changed, left, held: stale.held, young, audit: audit()};
};

const before = lockfile === null ? null : audit();
let result;
try {
  result = attempt([]);
  const security = [];
  if (result.audit?.names.length) {
    let second;
    try {
      second = attempt(result.audit.names);
    } catch {
      // the first attempt stands, and its audit names what is left
    }
    if (second?.audit && second.audit.counts.total < result.audit.counts.total) {
      const then = versionsOf(result.lock);
      for (const [place, to] of versionsOf(second.lock)) {
        const from = then.get(place);
        if (from && from !== to) security.push({name: nameOf(place), from, to});
      }
      result = second;
    } else {
      save('package.json', result.text);
      save('package-lock.json', result.lock);
      const {ok, err} = run('npm', ['ci', '--no-fund', '--no-audit']);
      if (!ok) throw new Error(err.slice(0, 2000));
    }
  }
  const then = versionsOf(lockfile),
    now = versionsOf(result.lock);
  const backwards = [...now]
    .filter(([place, to]) => then.has(place) && isNewer(then.get(place), to))
    .map(([place, to]) => ({name: nameOf(place), from: then.get(place), to}));
  const {changed, left, held, young} = result;
  const audits = {before: before?.counts ?? null, after: result.audit?.counts ?? null};
  console.log(
    JSON.stringify({changed, left, held, young, security, backwards, audit: audits}, null, 2)
  );
} catch (error) {
  save('package.json', manifest);
  save('package-lock.json', lockfile);
  console.log(
    JSON.stringify({error: error.message, next: 'npm ci puts the old tree back'}, null, 2)
  );
  process.exitCode = 1;
}
