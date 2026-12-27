// Run: node --test skills/release-prep/refresh-deps.test.mjs

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {OURS, standInRegistry} from './stand-in-registry.mjs';

const script = name => new URL(name, import.meta.url).pathname;
const node = (file, args, options) =>
  new Promise(done =>
    execFile(process.execPath, [file, ...args], options, (error, out, err) =>
      done({code: error?.code ?? 0, out, err})
    )
  );
const refresh = async ({env}, {dir}) => {
  const {code, out, err} = await node(script('refresh-deps.mjs'), [dir], {env});
  return {code, err, ...JSON.parse(out || '{}')};
};
const depsOf = async ({env}, {dir}) => {
  const {out} = await node(script('../release-check/release-digest.mjs'), [dir], {env});
  return JSON.parse(out).checks.depsOutdated;
};
const install = ({env}, {dir}) =>
  new Promise((done, fail) =>
    execFile('npm', ['install', '--min-release-age=60', '--no-audit'], {cwd: dir, env}, error =>
      error ? fail(error) : done()
    )
  );
const manifest = project => JSON.parse(project.read('package.json'));
const PACKAGES = {
  old: {versions: {'1.0.0': {days: 90}, '1.2.0': {days: 40}, '2.0.0': {days: 10}}},
  young: {versions: {'1.0.0': {days: 90}, '1.1.0': {days: 5}, '1.2.0': {days: 1}}},
  ours: {by: OURS, versions: {'1.0.0': {days: 90}, '1.1.0': {days: 0}}}
};

test('every range goes to the newest version old enough, majors included', async t => {
  const registry = await standInRegistry(t, {packages: PACKAGES});
  const project = registry.project({
    dependencies: {old: '^1.0.0'},
    devDependencies: {young: '~1.0.0'}
  });
  const result = await refresh(registry, project);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(manifest(project).dependencies, {old: '^2.0.0'});
  assert.deepEqual(manifest(project).devDependencies, {young: '~1.1.0'});
  assert.deepEqual(project.lock(), {old: '2.0.0', young: '1.1.0'});
  assert.deepEqual(result.held, [{name: 'young', latest: '1.2.0'}]);
  assert.deepEqual(
    result.changed.map(({name, from, to, major}) => [name, from, to, major]),
    [
      ['old', '1.0.0', '2.0.0', true],
      ['young', '1.0.0', '1.1.0', false]
    ]
  );
});

test('one of our own packages does not wait', async t => {
  const registry = await standInRegistry(t, {packages: PACKAGES});
  const project = registry.project({dependencies: {ours: '^1.0.0'}});
  const result = await refresh(registry, project);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(project.lock(), {ours: '1.1.0'});
  assert.deepEqual(result.held, []);
});

test('nor does one of ours that another of ours brings in', async t => {
  const registry = await standInRegistry(t, {
    packages: {
      core: {by: OURS, versions: {'1.0.0': {days: 90}, '1.1.0': {days: 0}}},
      kit: {
        by: OURS,
        versions: {'1.0.0': {days: 90}, '1.1.0': {days: 0, dependencies: {core: '^1.1.0'}}}
      }
    }
  });
  const project = registry.project({dependencies: {kit: '^1.0.0'}});
  const result = await refresh(registry, project);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(project.lock(), {core: '1.1.0', kit: '1.1.0'});
});

test('a package another brings in waits too', async t => {
  const registry = await standInRegistry(t, {
    packages: {...PACKAGES, top: {versions: {'1.0.0': {days: 30, dependencies: {young: '^1.0.0'}}}}}
  });
  const project = registry.project({dependencies: {top: '^1.0.0'}});
  await refresh(registry, project);
  assert.deepEqual(project.lock(), {top: '1.0.0', young: '1.1.0'});
});

test('a security fix does not wait, whether the package is direct or brought in', async t => {
  const advisories = {young: {range: '<1.2.0'}};
  const direct = await standInRegistry(t, {packages: PACKAGES, advisories});
  const one = direct.project({dependencies: {young: '^1.0.0', old: '^1.0.0'}});
  const result = await refresh(direct, one);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(one.lock(), {old: '2.0.0', young: '1.2.0'});
  assert.deepEqual(manifest(one).dependencies, {young: '^1.2.0', old: '^2.0.0'});
  assert.deepEqual(result.security, [{name: 'young', from: '1.1.0', to: '1.2.0'}]);
  assert.equal(result.audit.after.total, 0);

  const brought = await standInRegistry(t, {
    packages: {
      ...PACKAGES,
      top: {versions: {'1.0.0': {days: 30, dependencies: {young: '^1.0.0'}}}}
    },
    advisories
  });
  const two = brought.project({dependencies: {top: '^1.0.0'}});
  await refresh(brought, two);
  assert.deepEqual(two.lock(), {top: '1.0.0', young: '1.2.0'});
});

test('a defect no version fixes leaves the old-enough versions in place', async t => {
  const registry = await standInRegistry(t, {
    packages: PACKAGES,
    advisories: {young: {range: '*'}}
  });
  const project = registry.project({dependencies: {young: '^1.0.0'}});
  const result = await refresh(registry, project);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(project.lock(), {young: '1.1.0'});
  assert.deepEqual(manifest(project).dependencies, {young: '^1.1.0'});
  assert.deepEqual(result.security, []);
  assert.equal(result.audit.after.total, 1);
  assert.equal(JSON.parse(project.read('node_modules/young/package.json')).version, '1.1.0');
});

test('a fix that cannot install leaves the first result in place', async t => {
  const registry = await standInRegistry(t, {
    packages: {
      young: {
        versions: {
          '1.1.0': {days: 5},
          '1.2.0': {days: 1, dependencies: {absent: '^1.0.0'}}
        }
      }
    },
    advisories: {young: {range: '<1.2.0'}}
  });
  const project = registry.project({dependencies: {young: '^1.1.0'}});
  const result = await refresh(registry, project);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(project.lock(), {young: '1.1.0'});
  assert.equal(result.audit.after.total, 1);
});

test('a `latest` tag that points below the range is no downgrade', async t => {
  const registry = await standInRegistry(t, {
    packages: {routed: {latest: '1.0.0', versions: {'1.0.0': {days: 9}, '2.0.0': {days: 90}}}}
  });
  const project = registry.project({dependencies: {routed: '^2.0.0'}});
  const result = await refresh(registry, project);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(manifest(project).dependencies, {routed: '^2.0.0'});
  assert.deepEqual(result.changed, []);
  assert.equal((await depsOf(registry, project)).status, 'ok');
});

test('a range it does not write is named, and the rest goes on', async t => {
  const registry = await standInRegistry(t, {packages: PACKAGES});
  const project = registry.project({dependencies: {old: '>=1 <2', young: '^1.0.0'}});
  const result = await refresh(registry, project);
  assert.deepEqual(manifest(project).dependencies, {old: '>=1 <2', young: '^1.1.0'});
  assert.deepEqual(result.left, [{name: 'old', range: '>=1 <2', latest: '2.0.0'}]);
});

test('a young version the manifest already asks for stands, and is named', async t => {
  const registry = await standInRegistry(t, {packages: PACKAGES});
  const project = registry.project({dependencies: {young: '^1.2.0', old: '^1.0.0'}});
  const result = await refresh(registry, project);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(manifest(project).dependencies, {young: '^1.2.0', old: '^2.0.0'});
  assert.deepEqual(project.lock(), {young: '1.2.0', old: '2.0.0'});
  assert.deepEqual(result.young, ['young']);
});

test('a young version only another package asks for stops it, with the files as they were', async t => {
  const registry = await standInRegistry(t, {
    packages: {...PACKAGES, top: {versions: {'1.0.0': {days: 30, dependencies: {young: '^1.2.0'}}}}}
  });
  const project = registry.project({dependencies: {top: '^1.0.0', old: '^1.0.0'}});
  const before = project.read('package.json');
  const result = await refresh(registry, project);
  assert.equal(result.code, 1);
  assert.match(result.error, /young@\^1\.2\.0/);
  assert.equal(project.read('package.json'), before);
  assert.ok(!existsSync(path.join(project.dir, 'package-lock.json')));
});

test('a registry that does not answer stops it, with the files as they were', async t => {
  const registry = await standInRegistry(t, {packages: PACKAGES});
  const project = registry.project({dependencies: {old: '^1.0.0'}});
  const before = project.read('package.json');
  registry.close();
  const result = await refresh(registry, project);
  assert.equal(result.code, 1);
  assert.ok(result.error);
  assert.equal(project.read('package.json'), before);
  assert.equal((await depsOf(registry, project)).status, 'error');
});

test('a registry that goes away reads as an error, never as fresh', async t => {
  const registry = await standInRegistry(t, {packages: PACKAGES});
  const project = registry.project({dependencies: {old: '^1.0.0'}});
  await install(registry, project);
  registry.close();
  assert.equal((await depsOf(registry, project)).status, 'error');
  assert.ok((await refresh(registry, project)).error);
});

test('an update that cannot install puts back the manifest and the lockfile', async t => {
  const registry = await standInRegistry(t, {
    packages: {
      ...PACKAGES,
      kit: {
        versions: {'1.0.0': {days: 90}, '2.0.0': {days: 10, dependencies: {young: '^1.2.0'}}}
      }
    }
  });
  const project = registry.project({dependencies: {kit: '^1.0.0'}});
  await install(registry, project);
  const before = ['package.json', 'package-lock.json'].map(project.read);
  const result = await refresh(registry, project);
  assert.equal(result.code, 1);
  assert.match(result.error, /young@\^1\.2\.0/);
  assert.deepEqual(['package.json', 'package-lock.json'].map(project.read), before);
});

test('a range already at the version is no change, though the tree lags', async t => {
  const registry = await standInRegistry(t, {packages: PACKAGES});
  const project = registry.project({dependencies: {old: '^1.0.0'}});
  await install(registry, project);
  project.save('package.json', project.read('package.json').replace('^1.0.0', '^2.0.0'));
  const result = await refresh(registry, project);
  assert.deepEqual(result.changed, []);
  assert.deepEqual(project.lock(), {old: '2.0.0'});
});

test('the digest asks for what the refresh does, and is clean after it', async t => {
  const registry = await standInRegistry(t, {packages: PACKAGES});
  const project = registry.project({
    dependencies: {old: '^1.0.0', young: '^1.0.0', ours: '^1.0.0'}
  });
  await install(registry, project);
  const before = await depsOf(registry, project);
  assert.equal(before.status, 'action');
  assert.deepEqual(
    before.items.map(({name, latest}) => [name, latest]),
    [
      ['old', '2.0.0'],
      ['young', '1.1.0'],
      ['ours', '1.1.0']
    ]
  );
  await refresh(registry, project);
  const after = await depsOf(registry, project);
  assert.equal(after.status, 'ok');
  assert.deepEqual(after.held, [{name: 'young', latest: '1.2.0'}]);
});

const peerOnOld = (range, days) => ({days, peerDependencies: {old: range}});

test("a version an installed package's peer range refuses is held, and the rest goes on", async t => {
  const registry = await standInRegistry(t, {
    packages: {...PACKAGES, kit: {versions: {'1.0.0': peerOnOld('^1.0.0', 90)}}}
  });
  const project = registry.project({
    dependencies: {old: '^1.0.0', young: '^1.0.0'},
    devDependencies: {kit: '^1.0.0'}
  });
  const refused = {
    name: 'old',
    latest: '2.0.0',
    refusedBy: [{name: 'kit', version: '1.0.0', range: '^1.0.0'}]
  };
  await install(registry, project);
  const asked = await depsOf(registry, project);
  assert.deepEqual(
    asked.items.map(({name, latest, major}) => [name, latest, major]),
    [
      ['old', '1.2.0', false],
      ['young', '1.1.0', false]
    ]
  );
  const result = await refresh(registry, project);
  assert.equal(result.code, 0, result.error);
  assert.deepEqual(manifest(project).dependencies, {old: '^1.2.0', young: '^1.1.0'});
  assert.deepEqual(project.lock(), {kit: '1.0.0', old: '1.2.0', young: '1.1.0'});
  assert.deepEqual(result.held, [{name: 'young', latest: '1.2.0'}, refused]);
  const after = await depsOf(registry, project);
  assert.equal(after.status, 'ok');
  assert.deepEqual(after.held, [{name: 'young', latest: '1.2.0'}, refused]);
});

test('a version goes in with the release of the refusing package that accepts it', async t => {
  const registry = await standInRegistry(t, {
    packages: {
      ...PACKAGES,
      kit: {
        versions: {'1.0.0': peerOnOld('^1.0.0', 90), '1.1.0': peerOnOld('^1.0.0 || ^2.0.0', 20)}
      }
    }
  });
  const project = registry.project({dependencies: {old: '^1.0.0', kit: '^1.0.0'}});
  const result = await refresh(registry, project);
  assert.equal(result.code, 0, result.error);
  assert.deepEqual(project.lock(), {kit: '1.1.0', old: '2.0.0'});
  assert.deepEqual(result.held, []);
});

test('a refusing package whose range the refresh does not write is read where it stays', async t => {
  const registry = await standInRegistry(t, {
    packages: {
      ...PACKAGES,
      kit: {versions: {'1.0.0': peerOnOld('^1.0.0', 90), '1.1.0': peerOnOld('^2.0.0', 20)}}
    }
  });
  const project = registry.project({dependencies: {old: '^1.0.0', kit: '>=1.0.0 <1.1.0'}});
  const result = await refresh(registry, project);
  assert.equal(result.code, 0, result.error);
  assert.deepEqual(project.lock(), {kit: '1.0.0', old: '1.2.0'});
  assert.deepEqual(result.left, [{name: 'kit', range: '>=1.0.0 <1.1.0', latest: '1.1.0'}]);
});

test('the newest version every range accepts goes in, once it is old enough', async t => {
  const registry = await standInRegistry(t, {
    packages: {
      old: {
        versions: {
          '1.0.0': {days: 90},
          '1.1.0': {days: 60},
          '1.2.0': {days: 40},
          '1.2.1': {days: 1},
          '1.3.0': {days: 30},
          '2.0.0': {days: 10}
        }
      },
      kit: {versions: {'1.0.0': peerOnOld('^1.0.0', 90)}},
      rig: {versions: {'1.0.0': peerOnOld('<1.3.0', 90)}}
    }
  });
  const project = registry.project({dependencies: {old: '^1.0.0', kit: '^1.0.0', rig: '^1.0.0'}});
  const result = await refresh(registry, project);
  assert.equal(result.code, 0, result.error);
  assert.equal(project.lock().old, '1.2.0');
  assert.deepEqual(
    result.held.map(({name, latest, refusedBy}) => [name, latest, refusedBy.map(r => r.name)]),
    [['old', '2.0.0', ['kit', 'rig']]]
  );
});

test('the digest names what is not installed, since npm would pass it', async t => {
  const registry = await standInRegistry(t, {packages: PACKAGES});
  const project = registry.project({devDependencies: {young: '^1.0.0'}});
  const {status, message} = await depsOf(registry, project);
  assert.equal(status, 'error');
  assert.match(message, /not installed.*young/);
});

test('a floor behind an installed version is raised to one old enough', async t => {
  const registry = await standInRegistry(t, {packages: PACKAGES});
  const project = registry.project({dependencies: {old: '^1.0.0'}});
  await refresh(registry, project);
  project.save('package.json', project.read('package.json').replace('^2.0.0', '^1.2.0 || ^2.0.0'));
  assert.equal((await depsOf(registry, project)).status, 'ok', 'a form nobody writes is left');
  const lagging = registry.project({devDependencies: {young: '^1.0.0'}});
  await refresh(registry, lagging);
  lagging.save('package.json', lagging.read('package.json').replace('^1.1.0', '^1.0.0'));
  const [item] = (await depsOf(registry, lagging)).items;
  assert.deepEqual(
    [item.name, item.latest, item.reason],
    ['young', '1.1.0', 'declaredFloorBehind']
  );
});
