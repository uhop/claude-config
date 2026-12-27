// A registry for the tests: real npm talks to it, so its own rules decide what installs.

import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {text} from 'node:stream/consumers';
import {createGunzip} from 'node:zlib';

const DAY = 864e5;
export const OURS = 'ours@example.com';

/**
 * Serves `packages`, {name: {by?, latest?, versions: {version: {days, dependencies?,
 * peerDependencies?}}}}, and
 * `advisories`, {name: {range, severity?}}. Answers {project, env, close}.
 */
export const standInRegistry = async (t, {packages, advisories = {}}) => {
  const home = mkdtempSync(path.join(tmpdir(), 'registry-'));
  const tarballs = new Map();
  for (const [name, {versions}] of Object.entries(packages))
    for (const [version, {dependencies = {}, peerDependencies}] of Object.entries(versions)) {
      const dir = path.join(home, name, version);
      mkdirSync(path.join(dir, 'package'), {recursive: true});
      const manifest = {name, version, main: 'index.js', dependencies, peerDependencies};
      writeFileSync(path.join(dir, 'package/package.json'), JSON.stringify(manifest));
      writeFileSync(path.join(dir, 'package/index.js'), '');
      tarballs.set(
        `/${name}/${version}.tgz`,
        execFileSync('tar', ['czf', '-', '-C', dir, 'package'])
      );
    }
  const packument = (name, base) => {
    const {versions, by = 'other@example.com', latest} = packages[name];
    const names = Object.keys(versions);
    const at = version => new Date(Date.now() - versions[version].days * DAY).toISOString();
    return {
      name,
      maintainers: [{name: by.split('@')[0], email: by}],
      'dist-tags': {latest: latest ?? names.at(-1)},
      time: Object.fromEntries([
        ['created', at(names[0])],
        ['modified', at(names.at(-1))],
        ...names.map(version => [version, at(version)])
      ]),
      versions: Object.fromEntries(
        names.map(version => {
          const file = `/${name}/${version}.tgz`;
          const integrity =
            'sha512-' + createHash('sha512').update(tarballs.get(file)).digest('base64');
          const {dependencies = {}, peerDependencies} = versions[version];
          const dist = {tarball: base + file, integrity};
          return [
            version,
            {
              name,
              version,
              dependencies,
              peerDependencies,
              dist,
              maintainers: [{name: by, email: by}]
            }
          ];
        })
      )
    };
  };
  const server = createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, {'content-type': 'application/json'});
      res.end(JSON.stringify(body));
    };
    const at = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (tarballs.has(at)) {
      res.end(tarballs.get(at));
      return;
    }
    if (at.endsWith('/advisories/bulk')) {
      const zipped = req.headers['content-encoding'] === 'gzip';
      const asked = JSON.parse(await text(zipped ? req.pipe(createGunzip()) : req));
      send(
        200,
        Object.fromEntries(
          Object.entries(advisories)
            .filter(([name]) => asked[name])
            .map(([name, {range, severity = 'high'}], id) => [
              name,
              [
                {
                  id,
                  url: 'https://example.com',
                  title: 'a defect',
                  severity,
                  vulnerable_versions: range
                }
              ]
            ])
        )
      );
      return;
    }
    const name = at.slice(1);
    if (packages[name]) send(200, packument(name, `http://${req.headers.host}`));
    else send(404, {error: 'not found'});
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const close = () => new Promise(done => server.close(done)) && server.closeAllConnections();
  t.after(() => {
    close();
    rmSync(home, {recursive: true, force: true});
  });
  const env = {
    ...process.env,
    npm_config_registry: `http://127.0.0.1:${server.address().port}/`,
    npm_config_cache: path.join(home, '.cache'),
    npm_config_userconfig: path.join(home, '.npmrc'),
    npm_config_fetch_retries: '0',
    npm_config_update_notifier: 'false',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'user.email',
    GIT_CONFIG_VALUE_0: OURS
  };
  /** A project folder: {dir, read(file), lock()}. */
  const project = manifest => {
    const dir = mkdtempSync(path.join(home, 'project-'));
    const save = (file, value) => writeFileSync(path.join(dir, file), value);
    const read = file => readFileSync(path.join(dir, file), 'utf8');
    save('package.json', JSON.stringify({name: 'project', version: '1.0.0', ...manifest}, null, 2));
    const lock = () =>
      Object.fromEntries(
        Object.entries(JSON.parse(read('package-lock.json')).packages)
          .filter(([key]) => key)
          .map(([key, {version}]) => [key.replace('node_modules/', ''), version])
      );
    return {dir, read, save, lock};
  };
  return {project, env, close};
};
