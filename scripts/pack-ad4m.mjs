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
 * Output: release-ad4m/<name>-<version>.tgz per package. The @hwc/* and
 * @holo-host/lair cross-dependencies inside each packed package.json
 * point at the sibling tarballs of the same release, so a consumer
 * package.json can pin all three by URL:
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

const tarballUrls = {};
for (const pkg of PKGS) {
  const src = JSON.parse(readFileSync(join(ROOT, pkg.dir, 'package.json'), 'utf8'));
  tarballUrls[pkg.name] = tarballUrl(pkg.name, VERSION);
}

for (const pkg of PKGS) {
  const pkgDir = join(ROOT, pkg.dir);
  const src = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const stage = join(OUT, 'pkg', pkg.name);

  await esbuild.build({
    entryPoints: pkg.entries.map((e) => join(pkgDir, e)),
    outdir: join(stage, 'dist-ad4m'),
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    packages: 'external',
  });

  const deps = { ...(src.dependencies || {}) };
  for (const name of Object.keys(deps)) {
    if (SIBLINGS.has(name)) deps[name] = tarballUrls[name];
  }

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
    files: ['dist-ad4m'],
    dependencies: deps,
  };
  mkdirSync(stage, { recursive: true });
  writeFileSync(join(stage, 'package.json'), JSON.stringify(outJson, null, 2) + '\n');

  execSync(`npm pack --pack-destination ${JSON.stringify(OUT)}`, { cwd: stage, stdio: 'inherit' });
}

console.log('\nPacked for release tag', TAG);
for (const [name, url] of Object.entries(tarballUrls)) {
  console.log(`  "${name}": "${url}",`);
}
