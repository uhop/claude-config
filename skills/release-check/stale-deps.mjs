// Which dependencies a sweep raises, and to what: the newest version at least MIN_AGE_DAYS old, and the
// newest of all for one of our own packages. release-digest.mjs reports it and release-prep's
// refresh-deps.mjs writes it, so one is clean after the other.

import {readFileSync} from 'node:fs';
import path from 'node:path';

export const MIN_AGE_DAYS = 3;

/** npm's flags for the wait; a package named in `exempt` does not wait. */
export const ageFlags = exempt => [
  `--min-release-age=${MIN_AGE_DAYS}`,
  ...exempt.map(name => `--min-release-age-exclude=${name}`)
];

// Only the range forms a sweep writes. Anything else, such as a URL, a tag, or a disjunction, is
// unknown: a guess would report a stale floor as fresh.
export const floorOf = range => /^[\^~]?(\d+\.\d+\.\d+)$/.exec(String(range ?? '').trim())?.[1];

/** Whether version a is above version b, by its three numbers. */
export const isNewer = (a, b) => {
  const [x, y] = [a, b].map(version => version.split(/[.+-]/).map(Number));
  const i = [0, 1, 2].find(k => x[k] !== y[k]);
  return i !== undefined && x[i] > y[i];
};

/** Whether npm lists this checkout's git email among the package's maintainers. */
export const isOurs = (run, name) => {
  const email = run('git', ['config', 'user.email']).out;
  return !!email && run('npm', ['view', name, 'maintainers', '--json']).out.includes(`<${email}>`);
};

/**
 * {items, held, ours}, or {error}, with `missing` when packages are not installed. An item is a dependency to raise: `installedBehind` when the tree
 * lags, `declaredFloorBehind` when only its range does, which npm outdated never reports. `held` are
 * newer versions still too young, and `ours` our own packages among the items. `run(command, args)`
 * answers {out, err}; `exempt` names packages that do not wait.
 */
export const staleDeps = ({root, pkg, run, exempt = []}) => {
  const outdated = flags => {
    const {out, err} = run('npm', ['outdated', '--json', ...flags]);
    try {
      const list = JSON.parse(out || '{}');
      if (list.error?.code) return {error: list.error.summary || list.error.code};
      return {list: new Map(Object.entries(list).map(([name, info]) => [name, [info].flat()[0]]))};
    } catch {
      return {error: err?.slice(0, 300) || 'unparseable npm outdated output'};
    }
  };
  const installed = name => {
    try {
      return JSON.parse(readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8'))
        .version;
    } catch {
      return undefined;
    }
  };

  // npm outdated leaves out a development dependency that is not installed, which would read as fresh.
  const missing = Object.keys({...pkg.dependencies, ...pkg.devDependencies}).filter(
    name => !installed(name)
  );
  if (missing.length)
    return {error: `not installed, so not checked: ${missing.join(', ')}`, missing};

  const newest = outdated([]);
  const aged = newest.error ? newest : outdated(ageFlags(exempt));
  if (aged.error) return {error: aged.error};

  const declared = {...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies};
  const held = [],
    ours = [],
    items = [];
  for (const [name, range] of Object.entries(declared)) {
    const current = installed(name),
      floor = floorOf(range),
      known = current ?? floor;
    let {latest, wanted} = aged.list.get(name) ?? {latest: known, wanted: known};
    const top = newest.list.get(name);
    if (top && latest && isNewer(top.latest, latest)) {
      if (isOurs(run, name)) {
        ours.push(name);
        ({latest, wanted} = top);
      } else held.push({name, latest: top.latest});
    }
    if (!latest) continue;
    const behind = !current || isNewer(latest, current);
    if (!behind && (!floor || !isNewer(latest, floor))) continue;
    items.push({
      name,
      declared: range,
      current,
      wanted,
      latest,
      dev: name in (pkg.devDependencies ?? {}),
      major:
        latest.split('.')[0] !== (behind && current ? current : (floor ?? latest)).split('.')[0],
      reason: behind ? 'installedBehind' : 'declaredFloorBehind'
    });
  }
  return {items, held, ours};
};
