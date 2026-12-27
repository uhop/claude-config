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

const viewed = (run, spec, field) => {
  try {
    return JSON.parse(run('npm', ['view', spec, field, '--json']).out || '{}');
  } catch {
    return {error: {}};
  }
};

// Undefined when the registry gives no answer: npm's own install then decides.
const versionsIn = (run, name, range) => {
  const found = viewed(run, `${name}@${range}`, 'version');
  if (!found.error) return [found].flat();
  return found.error.code === 'E404' ? [] : undefined;
};

/**
 * {items, held, ours}, or {error}, with `missing` when packages are not installed. An item is a
 * dependency to raise: `installedBehind` when the tree lags, `declaredFloorBehind` when only its
 * range does, which npm outdated never reports. `held` are newer versions still too young, or, with
 * `refusedBy`, outside the peer range of a package this project declares; the item then goes to the
 * newest version every such range accepts. `ours` are our own packages among the items.
 * `run(command, args)` answers {out, err}; `exempt` names packages that do not wait.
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
  const manifestOf = name => {
    try {
      return JSON.parse(
        readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8')
      );
    } catch {
      return undefined;
    }
  };
  const installed = name => manifestOf(name)?.version;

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
    ours = [];
  let items = [];
  const itemOf = (name, latest, wanted) => {
    const current = installed(name),
      floor = floorOf(declared[name]);
    const behind = !current || isNewer(latest, current);
    if (!behind && (!floor || !isNewer(latest, floor))) return null;
    return {
      name,
      declared: declared[name],
      current,
      wanted,
      latest,
      dev: name in (pkg.devDependencies ?? {}),
      major:
        latest.split('.')[0] !== (behind && current ? current : (floor ?? latest)).split('.')[0],
      reason: behind ? 'installedBehind' : 'declaredFloorBehind'
    };
  };
  for (const [name, range] of Object.entries(declared)) {
    const known = installed(name) ?? floorOf(range);
    let {latest, wanted} = aged.list.get(name) ?? {latest: known, wanted: known};
    const top = newest.list.get(name);
    if (top && latest && isNewer(top.latest, latest)) {
      if (isOurs(run, name)) {
        ours.push(name);
        ({latest, wanted} = top);
      } else held.push({name, latest: top.latest});
    }
    const item = latest && itemOf(name, latest, wanted);
    if (item) items.push(item);
  }

  // A range the sweep does not write keeps its package within it.
  const target = new Map(
    items.map(({name, latest, wanted}) => [name, floorOf(declared[name]) ? latest : wanted])
  );
  const peerRange = (by, name) => {
    const now = manifestOf(by);
    if (!now?.peerDependencies?.[name]) return undefined;
    const to = target.get(by) ?? now.version;
    if (to === now.version) return now.peerDependencies[name];
    return viewed(run, `${by}@${to}`, 'peerDependencies')[name];
  };
  const isOldEnough = (name, version, times) =>
    exempt.includes(name) ||
    ours.includes(name) ||
    Date.parse(times[version]) <= Date.now() - MIN_AGE_DAYS * 864e5;
  items = items.flatMap(item => {
    const {name, latest, wanted} = item;
    const refusals = Object.keys(declared).flatMap(by => {
      const range = by === name ? undefined : peerRange(by, name);
      const accepted = range && versionsIn(run, name, range);
      if (!accepted || accepted.includes(latest)) return [];
      return [{by: {name: by, version: target.get(by) ?? installed(by), range}, accepted}];
    });
    if (!refusals.length) return [item];
    held.push({name, latest, refusedBy: refusals.map(({by}) => by)});
    const times = viewed(run, name, 'time');
    const newest = refusals[0].accepted
      .filter(version => refusals.every(({accepted}) => accepted.includes(version)))
      .filter(version => isOldEnough(name, version, times))
      .reduce((best, version) => (best && !isNewer(version, best) ? best : version), undefined);
    return (newest && itemOf(name, newest, wanted)) || [];
  });
  return {items, held, ours};
};
