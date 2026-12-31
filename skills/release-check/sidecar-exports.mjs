// The names each module exports against the names its .d.ts sidecar declares. tsc reads both, so no
// module of the project runs. It reads the modules in a copy without the sidecars, since it takes a
// sidecar in a module's place wherever it finds one.

import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const TSC = 'node_modules/.bin/tsc';
const PROBE = 'probe.mts';

const TSCONFIG = {
  compilerOptions: {
    module: 'nodenext',
    allowJs: true,
    // An import that does not resolve is reported only with these two.
    checkJs: true,
    noImplicitAny: true,
    skipLibCheck: true,
    noErrorTruncation: true,
    noEmit: true
  },
  files: [PROBE]
};

// tsc compares nothing once a file fails to parse. This line is an error whenever it does compare.
const COMPARED = 'export const compared: never = 1;';

const probeOf = (root, modules) => [
  {text: COMPARED},
  ...modules.flatMap((file, i) => [
    {file, text: `import * as js${i} from ${JSON.stringify('./' + file)};`},
    {file, text: `import * as dts${i} from ${JSON.stringify(path.join(root, file))};`},
    {
      file,
      side: 'undeclared',
      text: `export const u${i}: never = null! as Exclude<keyof typeof js${i}, keyof typeof dts${i}>;`
    },
    {
      file,
      side: 'unexported',
      text: `export const x${i}: never = null! as Exclude<keyof typeof dts${i}, keyof typeof js${i}>;`
    }
  ])
];

const errorsIn = out =>
  [...out.matchAll(/^(\S.*?)\((\d+),\d+\): error TS(\d+): (.*)$/gm)].map(
    ([, file, line, code, text]) => ({file, line: Number(line), code, text})
  );

const namesIn = text =>
  [...text.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(([name]) => JSON.parse(name)).sort();

const UNRESOLVED = new Set(['2307', '7016']);

/**
 * {undeclared, unexported, unread}, or {error} when nothing was compared. The first two hold
 * {file, names}: exports the sidecar lacks, and declared names the module lacks. `unread` holds
 * {file, reason} where names may be missing from the comparison, so it is no pass.
 * `modules` are paths from `root`; `run(command, args, options)` answers {out, err}.
 */
export const sidecarExports = ({root, modules, run}) => {
  const tsc = path.join(root, TSC);
  if (!existsSync(tsc))
    return {error: `no ${TSC}: run npm ci, or add typescript to devDependencies`};
  const work = realpathSync(mkdtempSync(path.join(tmpdir(), 'sidecar-exports-')));
  try {
    cpSync(path.join(root, 'src'), path.join(work, 'src'), {
      recursive: true,
      filter: file => !/\.d\.[cm]?ts$/.test(file)
    });
    copyFileSync(path.join(root, 'package.json'), path.join(work, 'package.json'));
    symlinkSync(path.join(root, 'node_modules'), path.join(work, 'node_modules'));
    writeFileSync(path.join(work, 'tsconfig.json'), JSON.stringify(TSCONFIG));
    const probe = probeOf(root, modules);
    writeFileSync(path.join(work, PROBE), probe.map(({text}) => text + '\n').join(''));

    const {out, err} = run(tsc, ['--project', '.', '--pretty', 'false'], {cwd: work});
    const errors = errorsIn(out);
    if (!errors.some(({file, line}) => file === PROBE && line === 1))
      return {error: `tsc compared nothing: ${(out || err || 'no output').slice(0, 300)}`};

    const found = {undeclared: [], unexported: [], unread: []};
    for (const {file, line, code, text} of errors) {
      if (file === PROBE) {
        if (line === 1) continue;
        const {file: module, side} = probe[line - 1];
        const names = side ? namesIn(text) : [];
        if (names.length) found[side].push({file: module, names});
        else found.unread.push({file: module, reason: text});
      } else if (UNRESOLVED.has(code)) {
        const source = readFileSync(path.join(work, file), 'utf8').split(/\r?\n/)[line - 1];
        if (/^\s*export\s*\*\s*from\b/.test(source))
          found.unread.push({file, reason: `does not resolve: ${source.trim()}`});
      }
    }
    return found;
  } finally {
    rmSync(work, {recursive: true, force: true});
  }
};
