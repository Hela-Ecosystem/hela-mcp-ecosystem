#!/usr/bin/env node
/**
 * Release consistency check.
 *
 * A version bump has to land in seven places. The 1.10.0 release proved the
 * failure mode: package.json moved to 1.10.0, generate-docs rewrote README and
 * current-versions.md, and `--snapshot v1.10.0` resolved to nothing because the
 * snapshot pair was forgotten. Docs then advertised a snapshot that did not exist.
 *
 * This asserts the surfaces agree, and names every mismatch in one pass.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadInventory, resolveServerDir } from './inventory.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const json = relative => JSON.parse(read(relative));

const version = json('package.json').version;
const problems = [];
const expect = (label, actual) => {
  if (actual !== version) problems.push(`${label} is ${actual}, expected ${version}`);
};

// 1. README advertises the current snapshot
const readme = /Current source snapshot: \*\*v([\d.]+)\*\*/.exec(read('README.md'));
if (!readme) problems.push('README.md has no "Current source snapshot" line');
else expect('README.md snapshot', readme[1]);

// 2. latest-stable points at it
expect('config/snapshots/latest-stable.json', json('config/snapshots/latest-stable.json').snapshot_version);

// 3. the pinned snapshot exists and agrees
const snapshotPath = `config/snapshots/v${version}.json`;
if (!fs.existsSync(path.join(root, snapshotPath))) {
  problems.push(`${snapshotPath} is missing, so --snapshot v${version} resolves to nothing`);
} else {
  expect(snapshotPath, json(snapshotPath).snapshot_version);
}

// 4. the changelog leads with it
const changelog = /^## \[([\d.]+)\]/m.exec(read('CHANGELOG.md'));
if (!changelog) problems.push('CHANGELOG.md has no version heading');
else expect('CHANGELOG.md latest entry', changelog[1]);

// 5. release notes lead with it
if (fs.existsSync(path.join(root, 'RELEASE_NOTES.md'))) {
  const notes = /^## v([\d.]+)/m.exec(read('RELEASE_NOTES.md'));
  if (!notes) problems.push('RELEASE_NOTES.md has no version heading');
  else expect('RELEASE_NOTES.md latest entry', notes[1]);
}

// 6. generated version prose agrees
const currentVersions = /Ecosystem \*\*([\d.]+)\*\*/.exec(read('docs/current-versions.md'));
if (!currentVersions) problems.push('docs/current-versions.md has no ecosystem version');
else expect('docs/current-versions.md', currentVersions[1]);

// 7. inventory metadata carries the same ecosystem version (it supplies the standalone Docker tag)
const inventoryVersion = json('config/inventory.json').version;
expect('config/inventory.json version', inventoryVersion);

// 8. the library shell footers are regenerated
const shell = read('docs/site/index.html');
if (!shell.includes(`v${version}`)) problems.push(`docs/site/index.html does not show v${version}; run npm run docs:generate`);

// 9. cell checkouts, when present, agree with the inventory: package/lockfile versions,
//    changelog heading and order, no stale [Unreleased] block, and generated README/TOOLS.
//    CI checks out only this repository, so the block is skipped when cells are absent.
const inventory = loadInventory(root);
const cellDirs = [];
for (const [id, spec] of Object.entries(inventory.inventory)) {
  if (spec.kind === 'runtime') continue;
  let dir = null;
  try { dir = resolveServerDir(spec, root); } catch { dir = null; }
  if (!dir || !fs.existsSync(path.join(dir, 'package.json'))) { cellDirs.length = 0; break; }
  cellDirs.push({ id, spec, dir });
}
let cellsChecked = false;
if (cellDirs.length) {
  cellsChecked = true;
  for (const { id, spec, dir } of cellDirs) {
    const repository = [dir, path.dirname(dir)].find(candidate => fs.existsSync(path.join(candidate, 'README.md'))) ?? dir;
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    if (pkg.version !== spec.version) problems.push(`${id}: package.json version ${pkg.version}, inventory says ${spec.version}`);
    const lockPath = path.join(dir, 'package-lock.json');
    if (!fs.existsSync(lockPath)) problems.push(`${id}: package-lock.json is missing`);
    else {
      const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      if (lock.version !== pkg.version) problems.push(`${id}: package-lock.json version ${lock.version}, package.json says ${pkg.version}`);
      if (lock.packages?.['']?.version !== pkg.version) problems.push(`${id}: package-lock.json root package version ${lock.packages?.['']?.version}, package.json says ${pkg.version}`);
    }
    const changelogPath = path.join(repository, 'CHANGELOG.md');
    if (!fs.existsSync(changelogPath)) problems.push(`${id}: CHANGELOG.md is missing in ${path.relative(root, repository)}`);
    else {
      const text = fs.readFileSync(changelogPath, 'utf8');
      if (/^## \[Unreleased\]/m.test(text)) problems.push(`${id}: CHANGELOG.md has a stale [Unreleased] block`);
      const headings = [...text.matchAll(/^## \[([^\]]+)\]/gm)].map(match => match[1]);
      const numeric = headings.filter(heading => /^\d+\.\d+\.\d+$/.test(heading));
      if (numeric[0] !== pkg.version) problems.push(`${id}: CHANGELOG.md leads with ${numeric[0] ?? 'no version heading'}, package.json says ${pkg.version}`);
      for (let i = 1; i < numeric.length; i += 1) {
        const [a, b] = [numeric[i - 1].split('.').map(Number), numeric[i].split('.').map(Number)];
        if (a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && a[2] <= b[2])))) {
          problems.push(`${id}: CHANGELOG.md section ${numeric[i]} appears after older ${numeric[i - 1]}`);
          break;
        }
      }
    }
  }
  // Generated per-cell docs: README version banner and docs/TOOLS.md from the catalog.
  const generated = spawnSync(process.execPath, [path.join(root, 'scripts/generate-docs.mjs'), '--check', '--servers'], { cwd: root, encoding: 'utf8' });
  if (generated.status !== 0) {
    const detail = `${generated.stderr ?? ''}${generated.stdout ?? ''}`.trim().split('\n').filter(Boolean).slice(-2).join(' ');
    problems.push(`generated cell documentation is stale: ${detail || 'run npm run docs:generate -- --servers'}`);
  }
}

if (problems.length) {
  console.error(`Release consistency: ${problems.length} mismatch(es) for v${version}`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log(`Release consistency: v${version} agrees across package, README, snapshot pair, changelog, release notes and generated docs${cellsChecked ? ', plus cell lockfiles, changelogs and generated cell docs' : ''}.`);
