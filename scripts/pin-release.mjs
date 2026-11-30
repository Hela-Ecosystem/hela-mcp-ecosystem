#!/usr/bin/env node
/**
 * Release pin tool.
 *
 * A release pins each cell (and the runtime) to a commit. That pin lives in two places that must agree,
 * `config/snapshots/latest-stable.json` (copied byte for byte to `config/snapshots/v<version>.json`) and
 * `config/inventory.json`, and the version has to move in package.json, package-lock.json, CHANGELOG.md and
 * RELEASE_NOTES.md as well. Editing those by hand is how a release ends up advertising a snapshot that does
 * not exist (see check-release-consistency.mjs).
 *
 *   node scripts/pin-release.mjs status
 *       Compare every pin with the tip of the cell's branch, and the snapshot with the inventory. Read only.
 *
 *   node scripts/pin-release.mjs pin <cell>=<commit>[@<serverVersion>] ... [--bump patch|minor|major]
 *                                    [--note "what changed"] [--write] [--no-verify] [--no-docs]
 *       Plan the next release with those pins. Prints the plan and writes nothing unless --write is given.
 *       Each commit is fetched from the cell's repository to prove it exists and to read its package version,
 *       unless --no-verify. After writing it runs generate-docs.mjs and check-release-consistency.mjs.
 *
 * The tool never picks a commit for you: a pin is a reviewed decision, so it is always named explicitly.
 * The `verification` block of the snapshot is copied from the previous release; update it by hand when the
 * test counts changed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHA = /^[0-9a-f]{40}$/;
const text = object => JSON.stringify(object, null, 2) + '\n';

export function bumpVersion(version, kind = 'patch') {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`Cannot bump version ${JSON.stringify(version)}`);
  const [major, minor, patch] = match.slice(1).map(Number);
  if (kind === 'major') return `${major + 1}.0.0`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  if (kind === 'patch') return `${major}.${minor}.${patch + 1}`;
  throw new Error(`--bump must be patch, minor or major, got ${JSON.stringify(kind)}`);
}

function readJson(root, relative) {
  return JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
}

/** Resolve a user-given cell name ("runtime", "hela-runtime") to the key used in the snapshot. */
function resolveCell(servers, name) {
  const key = servers[name] ? name : `hela-${name}`;
  if (!servers[key]) throw new Error(`Unknown cell ${JSON.stringify(name)}; known: ${Object.keys(servers).join(', ')}`);
  return key;
}

/**
 * Pure planning step: reads the repository files and returns the new text of every file that changes.
 * Nothing is written and nothing touches the network.
 */
export function planPin({ root = defaultRoot, pins, bump = 'patch', note = '', now = new Date() }) {
  if (!pins?.length) throw new Error('Name at least one pin, for example hela-runtime=<40-character commit>@1.5.1');
  const pkg = readJson(root, 'package.json');
  const lock = readJson(root, 'package-lock.json');
  const snapshot = readJson(root, 'config/snapshots/latest-stable.json');
  const inventory = readJson(root, 'config/inventory.json');
  const previous = pkg.version;
  const version = bumpVersion(previous, bump);
  const snapshotPath = `config/snapshots/v${version}.json`;
  if (fs.existsSync(path.join(root, snapshotPath))) throw new Error(`${snapshotPath} already exists`);

  const lines = [];
  for (const pin of pins) {
    if (!SHA.test(pin.commit)) throw new Error(`${pin.cell}: commit must be a full 40-character lowercase hex SHA, got ${JSON.stringify(pin.commit)}`);
    const key = resolveCell(snapshot.servers, pin.cell);
    const entry = snapshot.servers[key];
    const before = `${entry.serverVersion}@${entry.commit.slice(0, 7)}`;
    if (entry.commit === pin.commit) throw new Error(`${key} is already pinned to ${pin.commit.slice(0, 7)}`);
    const item = inventory.inventory[key];
    if (!item) throw new Error(`${key} is in the snapshot but not in config/inventory.json`);
    entry.commit = pin.commit;
    item.revision = pin.commit;
    if (pin.serverVersion) {
      entry.serverVersion = pin.serverVersion;
      item.version = pin.serverVersion;
    }
    lines.push({ text: `${key} ${entry.serverVersion} (${pin.commit.slice(0, 7)})`, change: `${key}: ${before} -> ${entry.serverVersion}@${pin.commit.slice(0, 7)}` });
  }

  snapshot.snapshot_version = version;
  snapshot.created_at = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  if (note) snapshot.description = note;
  pkg.version = version;
  lock.version = version;
  if (lock.packages?.['']) lock.packages[''].version = version;

  const date = now.toISOString().slice(0, 10);
  const pinList = lines.map(line => line.text).join('; ');
  const changelogEntry = `## [${version}] - ${date}\n\n### Changed\n${note ? `- ${note}\n` : ''}- Pins: ${pinList}.\n\n`;
  const title = (note.split(/(?<=\.)\s/)[0] || 'pin update').replace(/\.$/, '').slice(0, 70);
  const notesEntry = `## v${version} — ${title}\n\n${note || `Pins ${pinList}.`}\n\n`;
  const insertBefore = (file, pattern, entry) => {
    const original = fs.readFileSync(path.join(root, file), 'utf8');
    const at = original.search(pattern);
    if (at < 0) throw new Error(`${file} has no heading matching ${pattern}`);
    return original.slice(0, at) + entry + original.slice(at);
  };

  const files = new Map([
    ['package.json', text(pkg)],
    ['package-lock.json', text(lock)],
    ['config/inventory.json', text(inventory)],
    ['config/snapshots/latest-stable.json', text(snapshot)],
    [snapshotPath, text(snapshot)],
    ['CHANGELOG.md', insertBefore('CHANGELOG.md', /^## \[/m, changelogEntry)],
    ['RELEASE_NOTES.md', insertBefore('RELEASE_NOTES.md', /^## v/m, notesEntry)],
  ]);
  return { version, previous, files, changes: lines.map(line => line.change) };
}

/** Fetch one commit into a throwaway repository: proves it exists and reads the cell's package version. */
export function verifyCommit(repo, commit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hela-pin-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
  try {
    git('init', '-q', '--bare');
    git('fetch', '-q', '--depth=1', repo, commit);
    let serverVersion;
    try { serverVersion = JSON.parse(git('show', 'FETCH_HEAD:package.json')).version; } catch { /* a cell without package.json keeps its recorded version */ }
    return { serverVersion };
  } catch (error) {
    throw new Error(`commit ${commit.slice(0, 7)} was not found in ${repo}: ${String(error.stderr || error.message).trim().split('\n').pop()}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const lsRemoteTip = (repo, branch) => execFileSync('git', ['ls-remote', repo, `refs/heads/${branch}`], { encoding: 'utf8', timeout: 30000 }).split(/\s/)[0];

export function status({ root = defaultRoot, tip = lsRemoteTip } = {}) {
  const snapshot = readJson(root, 'config/snapshots/latest-stable.json');
  const inventory = readJson(root, 'config/inventory.json').inventory;
  const rows = [];
  for (const [key, entry] of Object.entries(snapshot.servers)) {
    const item = inventory[key];
    const problems = [];
    if (!item) problems.push('missing from inventory');
    else {
      if (item.revision !== entry.commit) problems.push(`inventory pins ${String(item.revision).slice(0, 7)}`);
      if (item.version !== entry.serverVersion) problems.push(`inventory version ${item.version}`);
    }
    let branchTip = '';
    try { branchTip = tip(entry.repo, entry.branch); } catch { problems.push('could not reach the repository'); }
    if (branchTip && branchTip !== entry.commit) problems.push(`behind ${entry.branch} (tip ${branchTip.slice(0, 7)})`);
    rows.push({ key, pinned: entry.commit.slice(0, 7), version: entry.serverVersion, state: problems.join('; ') || 'up to date', ok: !problems.length });
  }
  return { snapshot: snapshot.snapshot_version, rows };
}

function parse(argv) {
  const out = { pins: [], flags: new Set(), values: {} };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (['--bump', '--note'].includes(arg)) out.values[arg.slice(2)] = argv[++i];
    else if (arg.startsWith('--')) out.flags.add(arg);
    else {
      const match = /^([\w-]+)=([0-9a-fA-F]+)(?:@([\w.+-]+))?$/.exec(arg);
      if (!match) throw new Error(`Cannot read ${JSON.stringify(arg)}; expected <cell>=<commit>[@<serverVersion>]`);
      out.pins.push({ cell: match[1], commit: match[2].toLowerCase(), serverVersion: match[3] });
    }
  }
  return out;
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'status') {
    const { snapshot, rows } = status();
    console.log(`latest-stable is v${snapshot}`);
    for (const row of rows) console.log(`${row.ok ? 'ok  ' : 'WARN'} ${row.key.padEnd(15)} ${row.version.padEnd(8)} ${row.pinned}  ${row.state}`);
    process.exit(rows.every(row => row.ok) ? 0 : 1);
  }
  if (command !== 'pin') {
    console.error('usage: pin-release.mjs status | pin <cell>=<commit>[@<version>] ... [--bump patch|minor|major] [--note "..."] [--write] [--no-verify] [--no-docs]');
    process.exit(2);
  }
  const { pins, flags, values } = parse(rest);
  const snapshot = readJson(defaultRoot, 'config/snapshots/latest-stable.json');
  if (!flags.has('--no-verify')) {
    for (const pin of pins) {
      const key = resolveCell(snapshot.servers, pin.cell);
      const found = verifyCommit(snapshot.servers[key].repo, pin.commit);
      if (found.serverVersion && !pin.serverVersion) pin.serverVersion = found.serverVersion;
      else if (found.serverVersion && found.serverVersion !== pin.serverVersion) throw new Error(`${key}: you said ${pin.serverVersion} but package.json at that commit says ${found.serverVersion}`);
    }
  }
  const plan = planPin({ pins, bump: values.bump, note: values.note ?? '' });
  console.log(`Next release: v${plan.version} (from v${plan.previous})`);
  for (const change of plan.changes) console.log(`  pin ${change}`);
  for (const file of plan.files.keys()) console.log(`  ${flags.has('--write') ? 'write' : 'would write'} ${file}`);
  if (!flags.has('--write')) { console.log('Dry run. Re-run with --write to apply.'); return; }
  for (const [file, content] of plan.files) fs.writeFileSync(path.join(defaultRoot, file), content);
  if (!flags.has('--no-docs')) {
    execFileSync('node', ['scripts/generate-docs.mjs'], { cwd: defaultRoot, stdio: 'inherit' });
    execFileSync('node', ['scripts/check-release-consistency.mjs'], { cwd: defaultRoot, stdio: 'inherit' });
  }
  console.log('Done. Review the diff, update the snapshot `verification` block if test counts changed, then commit.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exit(1); }
}
