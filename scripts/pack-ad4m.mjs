#!/usr/bin/env node
/**
 * Packs @hwc/shared, @holo-host/lair and @hwc/core as flat ESM bundles
 * for AD4M's web executor.
 *
 * The workspace's normal `tsc` dist keeps the sources' extensionless
 * import specifiers, which plain Node ESM cannot resolve; the web
 * executor runs the conductor in Node (tests) and in a bundled browser
 * worker, so each package ships here as an esbuild bundle
 * (dist-ad4m/*.js) with every bare specifier left external.
 *
 * Usage: node scripts/pack-ad4m.mjs [tag]
 *   tag defaults to `ad4m-hwc-<short sha of HEAD>`.
 *
 * Output: release-ad4m/<name>-<version>.tgz per package. Each tarball
 * is self-contained: @hwc/* and @holo-host/lair cross-dependencies are
 * packed inside it as bundleDependencies, so consumers only ever see
 * remote specs in their own package.json (npm's `allow-remote=root`
 * covers them; a plain registry dep edge to the unpublished names would
 * fail).
 *
 *   "@hwc/core": "https://github.com/coasys/holo-web-conductor/releases/download/<tag>/hwc-core-<version>.tgz"
 */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as esbuild from 'esbuild';

const ROOT = new URL('..', import.meta.url).pathname;
const sha = execSync('git rev-parse --short=8 HEAD', { cwd: ROOT }).toString().trim();
const TAG = process.argv[2] || `ad4m-hwc-${sha}`;
const VERSION = `0.2.0-ad4m.${sha}`;
const RELEASE_BASE = `https://github.com/coasys/holo-web-conductor/releases/download/${TAG}`;

const tgzName = (name, version) =>
  `${name.replace(/^@/, '').replace(/\//g, '-')}-${version}.tgz`;
const tarballUrl = (name, version) => `${RELEASE_BASE}/${tgzName(name, version)}`;

const PKGS = [
  { dir: 'packages/shared', name: '@hwc/shared', entries: ['src/index.ts'] },
  { dir: 'packages/lair', name: '@holo-host/lair', entries: ['src/index.ts'] },
  { dir: 'packages/core', name: '@hwc/core', entries: ['src/index.ts', 'src/ad4m.ts'] },
];

const SIBLINGS = new Set(PKGS.map((p) => p.name));
const OUT = join(ROOT, 'release-ad4m');
rmSync(OUT, { recursive: true, force: true });

// Build each package's stage dir: generated package.json + bundled dist.
// Stages are created for every package first so a later package can nest
// its hwc siblings' stages under its own node_modules (bundleDependencies).
const stages = {};
for (const pkg of PKGS) {
  const pkgDir = join(ROOT, pkg.dir);
  const src = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const stage = join(OUT, 'pkg', pkg.name);
  stages[pkg.name] = stage;

  await esbuild.build({
    entryPoints: pkg.entries.map((e) => join(pkgDir, e)),
    outdir: join(stage, 'dist-ad4m'),
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    packages: 'external',
  });

  // hwc siblings keep their "*" spec — the bundled copy satisfies it, so
  // npm never resolves the unpublished name against the registry.
  const bundled = Object.keys(src.dependencies || {}).filter((d) => SIBLINGS.has(d));
  const deps = { ...(src.dependencies || {}) };

  const exportsMap = {
    '.': './dist-ad4m/index.js',
    './package.json': './package.json',
  };
  if (pkg.entries.includes('src/ad4m.ts')) {
    exportsMap['./ad4m'] = './dist-ad4m/ad4m.js';
  }

  const outJson = {
    name: src.name,
    version: VERSION,
    description: src.description,
    license: src.license,
    type: 'module',
    main: './dist-ad4m/index.js',
    exports: exportsMap,
    files: ['dist-ad4m', 'node_modules'],
    dependencies: deps,
    bundleDependencies: bundled,
  };
  mkdirSync(stage, { recursive: true });
  writeFileSync(join(stage, 'package.json'), JSON.stringify(outJson, null, 2) + '\n');
}

// Nest each package's hwc siblings inside its own stage so the tarball is
// self-contained.
for (const pkg of PKGS) {
  const stage = stages[pkg.name];
  const src = JSON.parse(readFileSync(join(ROOT, pkg.dir, 'package.json'), 'utf8'));
  for (const name of Object.keys(src.dependencies || {}).filter((d) => SIBLINGS.has(d))) {
    const dest = join(stage, 'node_modules', name);
    mkdirSync(join(dest, '..'), { recursive: true });
    execSync(`cp -r ${JSON.stringify(stages[name])} ${JSON.stringify(dest)}`);
  }
}

for (const pkg of PKGS) {
  execSync(`npm pack --pack-destination ${JSON.stringify(OUT)}`, { cwd: stages[pkg.name], stdio: 'inherit' });
}

const tarballUrls = {};
for (const pkg of PKGS) tarballUrls[pkg.name] = tarballUrl(pkg.name, VERSION);

console.log('\nPacked for release tag', TAG);
for (const [name, url] of Object.entries(tarballUrls)) {
  console.log(`  "${name}": "${url}",`);
}
