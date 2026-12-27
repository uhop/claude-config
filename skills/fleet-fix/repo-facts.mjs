#!/usr/bin/env node

// repo-facts — mechanical fact collector for /fleet-fix. Emits FACTS, never verdicts: the fleet standard
// lives in Program Clerk (topics/fleet-conventions-bundle), read fresh
// each audit, and judgment of compliance stays with the agent — a status
// field here would be slice content hardcoded into the skill, which its
// design forbids. Any checklist item this sheet doesn't cover still gets
// probed by hand; the sheet is an accelerator, not the checklist.
//
//   repo-facts.mjs [project-dir]            # full fact sheet (JSON)
//   repo-facts.mjs [project-dir] --context  # just the project-context block
//                                           # (shared detector for wiki-organize,
//                                           # document-wiki-page, ai-docs-update)
//
// Exit 0: facts are facts, and a repository with no package.json has fewer of them.
// Read-only; no network.

import {execFileSync} from 'node:child_process';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {fileURLToPath} from 'node:url';

if (!import.meta.main)
  throw new Error(
    'repo-facts.mjs is a CLI entry point, not a module — run it, do not import it (importing executes it). To check it loads, use `node --check`.'
  );

const args = process.argv.slice(2);
const contextOnly = args.includes('--context');
const root = path.resolve(args.find(a => !a.startsWith('--')) ?? '.');
const hasPackage = existsSync(path.join(root, 'package.json'));
const pkg = hasPackage ? JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) : {};

const run = (cmd, argv) => {
  try {
    return execFileSync(cmd, argv, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
  } catch {
    return null;
  }
};
const exists = rel => existsSync(path.join(root, rel));
const read = rel => (exists(rel) ? readFileSync(path.join(root, rel), 'utf8') : null);
const list = rel => (exists(rel) ? readdirSync(path.join(root, rel)) : []);

// A clone that never ran `git submodule update --init` holds an empty folder, which
// would read as a project with an empty wiki.
const isInitialized = rel =>
  !(run('git', ['submodule', 'status', '--', rel]) ?? '').startsWith('-') && list(rel).length > 0;
const submodules = [
  ...(read('.gitmodules') ?? '').matchAll(/path\s*=\s*(.+)\n\s*url\s*=\s*(.+)/g)
].map(m => ({path: m[1].trim(), url: m[2].trim(), initialized: isInitialized(m[1].trim())}));

// --- context (the shared detector) -------------------------------------------
const {repository} = pkg;
const rawRepoUrl =
  (typeof repository === 'string' ? repository : repository?.url) ||
  run('git', ['remote', 'get-url', 'origin']) ||
  null;
const ownerRepo =
  rawRepoUrl
    ?.replace(/^git\+/, '')
    .replace(/\.git$/, '')
    .match(/(?:github\.com[/:])([^/]+\/[^/]+?)$/)?.[1] ?? null;
const defaultBranch =
  run('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])?.replace(/^origin\//, '') ??
  run('git', ['symbolic-ref', '--short', 'HEAD']);
const WIKI_DIRS = ['wiki', 'external_wiki'];
const wikiDir =
  WIKI_DIRS.find(exists) ?? WIKI_DIRS.find(d => submodules.some(s => s.path === d)) ?? null;
const wikiInitialized =
  wikiDir === null ? null : (submodules.find(s => s.path === wikiDir)?.initialized ?? true);

const context = {
  name: pkg.name ?? null,
  version: pkg.version ?? null,
  ownerRepo: ownerRepo,
  repoUrlRaw: rawRepoUrl,
  defaultBranch: defaultBranch ?? null,
  wikiDir: wikiDir,
  wikiInitialized: wikiInitialized,
  license: pkg.license ?? null,
  private: pkg.private ?? false
};
if (contextOnly) {
  console.log(JSON.stringify(context, null, 2));
  process.exit(0);
}

const facts = {generatedAt: new Date().toISOString(), root, context};

// --- convention-relevant file inventory ---------------------------------------
const INVENTORY = [
  'AGENTS.md',
  'CLAUDE.md',
  'ARCHITECTURE.md',
  'llms.txt',
  'llms-full.txt',
  'README.md',
  'LICENSE',
  'CONTRIBUTING.md',
  '.editorconfig',
  '.prettierrc',
  '.prettierignore',
  '.gitmodules',
  'tsconfig.check.json',
  'tsconfig.json',
  '.github/FUNDING.yml',
  '.github/copilot-instructions.md',
  '.github/dependabot.yml',
  '.claude/settings.local.json'
];
facts.files = {
  present: INVENTORY.filter(exists),
  absent: INVENTORY.filter(f => !exists(f)),
  prettierrcVariants: list('.').filter(f => f.startsWith('.prettierrc'))
};

// --- retired artifacts (probe every item) --------------------------------------
{
  const found = [
    '.windsurfrules',
    '.cursorrules',
    '.clinerules',
    '.github/COPILOT-INSTRUCTIONS.md',
    '.windsurf'
  ].filter(exists);
  const globalSkills = new Set(
    list(path.relative(root, path.join(homedir(), '.claude', 'skills'))).length
      ? readdirSync(path.join(homedir(), '.claude', 'skills'))
      : []
  );
  for (const file of list('.claude/commands'))
    if (file.endsWith('.md') && globalSkills.has(file.replace(/\.md$/, '')))
      found.push(`.claude/commands/${file} (copy of promoted global skill)`);
  facts.retiredArtifactsFound = found;
}

// --- package.json surfaces ----------------------------------------------------
if (!hasPackage) facts.pkg = {present: false};
else {
  const bins = typeof pkg.bin === 'string' ? {[pkg.name]: pkg.bin} : (pkg.bin ?? {});
  facts.pkg = {
    present: true,
    files: pkg.files ?? null,
    exports: pkg.exports ?? null,
    scripts: Object.keys(pkg.scripts ?? {}),
    descriptionPresent: !!pkg.description,
    keywordsCount: pkg.keywords?.length ?? 0,
    fundingPresent: !!pkg.funding,
    llmsFields: ['llms', 'llmsFull'].filter(f => f in pkg),
    engines: pkg.engines ?? null,
    dependencies: Object.keys(pkg.dependencies ?? {}),
    devDependenciesCount: Object.keys(pkg.devDependencies ?? {}).length,
    binTargets: Object.values(bins).map(target => ({
      target,
      gitMode: run('git', ['ls-files', '-s', target])?.split(' ')[0] ?? null
    }))
  };
}

// --- src sidecar pairing --------------------------------------------------------
{
  const srcDir = path.join(root, 'src');
  if (!existsSync(srcDir)) facts.sidecars = {srcDir: false};
  else {
    const files = [];
    (function walk(dir) {
      for (const entry of readdirSync(dir, {withFileTypes: true})) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(p);
        else files.push(path.relative(root, p));
      }
    })(srcDir);
    const js = files.filter(f => f.endsWith('.js'));
    const dts = new Set(files.filter(f => f.endsWith('.d.ts')));
    const missingSidecar = js.filter(f => !dts.has(f.replace(/\.js$/, '.d.ts')));
    const missingDirective = js.filter(
      f =>
        dts.has(f.replace(/\.js$/, '.d.ts')) &&
        !readFileSync(path.join(root, f), 'utf8')
          .split('\n', 3)
          .join('\n')
          .includes('@ts-self-types=')
    );
    const jsdocInJs = js.filter(f => /\/\*\*/.test(readFileSync(path.join(root, f), 'utf8')));
    facts.sidecars = {
      srcDir: true,
      jsFiles: js.length,
      dtsFiles: dts.size,
      missingSidecar: missingSidecar,
      missingDirective: missingDirective,
      jsWithJsdocBlocks: jsdocInJs
    };
  }
}

// --- git: tags, submodules ------------------------------------------------------
facts.git = {
  recentTags:
    run('git', [
      'for-each-ref',
      '--sort=-creatordate',
      '--count=5',
      '--format=%(refname:short)',
      'refs/tags'
    ])
      ?.split(/\r?\n/)
      .filter(Boolean) ?? [],
  submodules
};

// --- CI workflows ---------------------------------------------------------------
facts.workflows = list('.github/workflows')
  .filter(f => /\.ya?ml$/.test(f))
  .map(file => {
    const text = read(`.github/workflows/${file}`) ?? '';
    return {
      file,
      hasWorkflowLevelPermissions: /^permissions:/m.test(text),
      jobLevelPermissions: (text.match(/^\s+permissions:/gm) ?? []).length,
      nodeVersions: text.match(/node-version[^\n[]*(\[[^\]]*\])/)?.[1] ?? null,
      pullRequestBranches: text.match(/pull_request:\s*\n\s*branches:\s*(\[[^\]]*\])/)?.[1] ?? null
    };
  });

// --- dependabot (regex-level facts over the YAML) --------------------------------
{
  const text = read('.github/dependabot.yml');
  facts.dependabot =
    text === null
      ? {present: false}
      : {
          present: true,
          ecosystems: [...text.matchAll(/package-ecosystem:\s*["']?([\w-]+)/g)].map(m => m[1]),
          hasWildcardGroups:
            /patterns:\s*\n?\s*-?\s*["']\*["']|patterns:\s*\[\s*["']\*["']\s*\]/.test(text),
          versioningStrategy: text.match(/versioning-strategy:\s*["']?([\w-]+)/)?.[1] ?? null,
          schedules: [...text.matchAll(/interval:\s*["']?(\w+)/g)].map(m => m[1])
        };
}

// --- README surfaces --------------------------------------------------------------
{
  const text = read('README.md') ?? '';
  facts.readme = {
    h1HasShield:
      /^#\s.*(\[!\[|\!\[)/m.test(text.split(/\r?\n/).slice(0, 5).join('\n')) ||
      /^\[!\[.*badge/m.test(text),
    npmShieldReferenced: /img\.shields\.io\/npm\/v\//.test(text),
    hasReleaseSection: /^#{1,3}\s.*release/im.test(text),
    linksWiki: ownerRepo ? text.includes(`${ownerRepo}/wiki`) : /\/wiki\b/.test(text)
  };
}

const WIKI_INDEX = fileURLToPath(new URL('../wiki-index/wiki-index.sh', import.meta.url));

// Null when the index could not be checked, as with no builder in npm's cache.
const isIndexCurrent = () => {
  try {
    execFileSync(WIKI_INDEX, ['--check', wikiDir], {
      cwd: root,
      stdio: 'ignore',
      env: {...process.env, npm_config_offline: 'true'}
    });
    return true;
  } catch (err) {
    return err.status === 3 ? false : null;
  }
};

// --- wiki surfaces -----------------------------------------------------------------
if (wikiDir === null) facts.wiki = {dir: null};
else if (!wikiInitialized) facts.wiki = {dir: wikiDir, initialized: false};
else {
  const home = read(`${wikiDir}/Home.md`) ?? '';
  facts.wiki = {
    dir: wikiDir,
    initialized: true,
    homePresent: home !== '',
    homeTitle: home.match(/^#\s+(.+)$/m)?.[1] ?? null,
    homeHasSearchSection: /^#{1,2}\s+Search\b/m.test(home),
    homeHasDocumentationSection: /^#{1,2}\s+Documentation\b/m.test(home),
    homeCiShield: /actions\/workflows\/.*badge\.svg/.test(home),
    homeNpmShield: /img\.shields\.io\/npm\/v\//.test(home),
    sidebarPresent: exists(`${wikiDir}/_Sidebar.md`),
    searchIndexPresent: exists(`${wikiDir}/search-index.json`),
    releaseNotesPresent: exists(`${wikiDir}/Release-notes.md`),
    pageCount: list(wikiDir).filter(f => f.endsWith('.md')).length
  };
  if (facts.wiki.searchIndexPresent) facts.wiki.searchIndexCurrent = isIndexCurrent();
}

// --- LICENSE file ------------------------------------------------------------------
{
  const text = read('LICENSE');
  facts.licenseFile =
    text === null
      ? {present: false}
      : {
          present: true,
          firstLine: text.split(/\r?\n/)[0].trim(),
          copyrightLine:
            text
              .split(/\r?\n/)
              .find(l => /copyright/i.test(l))
              ?.trim() ?? null,
          lineCount: text.split(/\r?\n/).length
        };
}

console.log(JSON.stringify(facts, null, 2));
