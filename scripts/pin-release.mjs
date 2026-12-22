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
 *       unless --no-verify. After writing it runs generate-tool-catalog.mjs (only when a cell other than the
 *       runtime moved), generate-docs.mjs and check-release-consistency.mjs. If any of them fails, every file
 *       is put back as it was. The catalog step probes real builds, so each cell must be checked out at its
 *       pinned commit and built.
 *
 * The tool never picks a commit for you: a pin is a reviewed decision, so it is always named explicitly.
 * A release with no pin change is allowed by passing only a note/bump (docs or installer releases); the
 * snapshot's dated `verification` counts and `verified_*` lists belong to the release that earned them and
 * are not carried into a new snapshot.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installScriptsFromLock } from './install-scripts.mjs';

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHA = /^[0-9a-f]{40}$/;
const text = object => JSON.stringify(object, null, 2) + '\n';

/** The environment without the variables (set inside git hooks) that point git at another repository or index. */
export const gitEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([name]) =>
  !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|PREFIX)$/.test(name)));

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
  const key = Object.hasOwn(servers, name) ? name : `hela-${name}`;
  if (!Object.hasOwn(servers, key)) throw new Error(`Unknown cell ${JSON.stringify(name)}; known: ${Object.keys(servers).join(', ')}`);
  return key;
}

/** Reject malformed, unknown and repeated pins before anything is fetched or planned. */
export function checkPins(servers, pins) {
  if (!Array.isArray(pins)) throw new Error('Pins must be a list, for example hela-runtime=<40-character commit>@1.5.1');
  const seen = new Set();
  return pins.map(pin => {
    if (!SHA.test(pin.commit)) throw new Error(`${pin.cell}: commit must be a full 40-character lowercase hex SHA, got ${JSON.stringify(pin.commit)}`);
    const key = resolveCell(servers, pin.cell);
    if (seen.has(key)) throw new Error(`${key} is pinned more than once`);
    seen.add(key);
    return { ...pin, key };
  });
}

/**
 * Pure planning step: reads the repository files and returns the new text of every file that changes.
 * Nothing is written and nothing touches the network.
 */
export function planPin({ root = defaultRoot, pins, bump = 'patch', note = '', now = new Date() }) {
  const pkg = readJson(root, 'package.json');
  const lock = readJson(root, 'package-lock.json');
  const snapshot = readJson(root, 'config/snapshots/latest-stable.json');
  const inventory = readJson(root, 'config/inventory.json');
  const previous = pkg.version;
  const version = bumpVersion(previous, bump);
  const snapshotPath = `config/snapshots/v${version}.json`;
  if (fs.existsSync(path.join(root, snapshotPath))) throw new Error(`${snapshotPath} already exists`);

  // Untouched pins must already agree between snapshot and inventory; a release that silently
  // carries an existing disagreement forward is how the two drifted apart before.
  const drift = [];
  for (const [key, entry] of Object.entries(snapshot.servers)) {
    const item = inventory.inventory[key];
    if (!item) { drift.push(`${key} is in the snapshot but not in config/inventory.json`); continue; }
    if (item.revision !== entry.commit) drift.push(`${key} inventory pins ${String(item.revision).slice(0, 7)} but snapshot pins ${entry.commit.slice(0, 7)}`);
    if (item.version !== entry.serverVersion) drift.push(`${key} inventory version ${item.version} but snapshot has ${entry.serverVersion}`);
  }
  if (drift.length) throw new Error(`Snapshot and inventory disagree before pinning: ${drift.join('; ')}`);

  const lines = [];
  for (const pin of checkPins(snapshot.servers, pins)) {
    const { key } = pin;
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
    // The reviewed install-script list travels with the snapshot pin, so installing an older
    // snapshot checks its lockfile against the list that was reviewed for that commit.
    if (Array.isArray(pin.installScripts)) entry.installScripts = pin.installScripts;
    else delete entry.installScripts;
    lines.push({ text: `${key} ${entry.serverVersion} (${pin.commit.slice(0, 7)})`, change: `${key}: ${before} -> ${entry.serverVersion}@${pin.commit.slice(0, 7)}` });
  }

  const noPins = lines.length === 0;
  snapshot.snapshot_version = version;
  snapshot.created_at = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  delete snapshot.verification;
  snapshot.verified_profiles = [];
  snapshot.verified_clients = [];
  pkg.version = version;
  inventory.version = version;
  lock.version = version;
  if (lock.packages?.['']) lock.packages[''].version = version;

  const date = now.toISOString().slice(0, 10);
  const pinList = lines.map(line => line.text).join('; ');
  snapshot.description = note || (noPins ? 'No cell or runtime pin changes.' : `Pins ${pinList}.`);
  const title = (note.split(/(?<=\.)\s/)[0] || (noPins ? 'No cell or runtime pin changes' : 'pin update')).replace(/\.$/, '').slice(0, 70).trimEnd();
  const changelogEntry = noPins
    ? `## [${version}] - ${date}\n\nNo cell or runtime pin changes.\n\n${note ? `### Changed\n- ${note}\n\n` : ''}`
    : `## [${version}] - ${date}\n\n### Changed\n${note ? `- ${note}\n` : ''}- Pins: ${pinList}.\n\n`;
  const notesEntry = noPins
    ? `## v${version} — ${title}\n\n${note || 'No cell or runtime pin changes.'}\n\n`
    : `## v${version} — ${title}\n\n${note || `Pins ${pinList}.`}\n\n`;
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
  const keys = checkPins(snapshot.servers, pins).map(pin => pin.key);
  return { version, previous, files, keys, changes: lines.map(line => line.change) };
}

/** Fetch one commit into a throwaway repository: proves it exists and reads the cell's package version. */
export function verifyCommit(repo, commit, packageDir = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hela-pin-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
  const reason = error => String(error.stderr || error.message).trim().split('\n').pop();
  try {
    git('init', '-q', '--bare');
    try { git('fetch', '-q', '--depth=1', repo, commit); } catch (error) {
      throw new Error(`commit ${commit.slice(0, 7)} was not found in ${repo}: ${reason(error)}`);
    }
    const objectType = git('cat-file', '-t', 'FETCH_HEAD').trim();
    if (objectType !== 'commit') throw new Error(`${commit.slice(0, 7)} in ${repo} is a ${objectType}, not a commit`);
    const manifest = path.posix.join(packageDir, 'package.json');
    let serverVersion;
    try {
      serverVersion = JSON.parse(git('show', `FETCH_HEAD:${manifest}`)).version;
    } catch (error) {
      return { serverVersion: undefined, problem: `cannot read ${manifest} at ${commit.slice(0, 7)}: ${reason(error)}` };
    }
    const lockfile = path.posix.join(packageDir, 'package-lock.json');
    try {
      return { serverVersion, installScripts: installScriptsFromLock(JSON.parse(git('show', `FETCH_HEAD:${lockfile}`))) };
    } catch (error) {
      return { serverVersion, problem: `cannot read ${lockfile} at ${commit.slice(0, 7)}: ${reason(error)}` };
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Fill in each pin's server version from the package manifest at that commit. */
export function verifyPins({ root = defaultRoot, pins, verify = verifyCommit }) {
  const servers = readJson(root, 'config/snapshots/latest-stable.json').servers;
  const inventory = readJson(root, 'config/inventory.json').inventory;
  return checkPins(servers, pins).map(pin => {
    // `dir` is "<repository>[/<package directory>]", for example "ll3m-mcp/brain".
    const packageDir = inventory[pin.key]?.dir?.split('/').slice(1).join('/') ?? '';
    const found = verify(servers[pin.key].repo, pin.commit, packageDir);
    // The installer reads this manifest and compares its version, so a pin without one cannot be installed.
    if (typeof found.serverVersion !== 'string' || !found.serverVersion) throw new Error(`${pin.key}: ${found.problem ?? 'the package manifest has no version'}`);
    // The installer refuses dependency install scripts that config/inventory.json has not reviewed, so catch them before release.
    if (!Array.isArray(found.installScripts)) throw new Error(`${pin.key}: ${found.problem ?? 'the lockfile at that commit was not read'}`);
    const reviewed = new Set(inventory[pin.key]?.installScripts ?? []);
    const unreviewed = found.installScripts.filter(name => !reviewed.has(name));
    if (unreviewed.length) throw new Error(`${pin.key}: unreviewed dependency install scripts ${unreviewed.join(', ')}; review them, then add them to installScripts in config/inventory.json`);
    if (pin.serverVersion && pin.serverVersion !== found.serverVersion) {
      throw new Error(`${pin.key}: you said ${pin.serverVersion} but package.json at that commit says ${found.serverVersion}`);
    }
    return { ...pin, serverVersion: found.serverVersion, installScripts: found.installScripts };
  });
}

/** Generator outputs with fixed names; rollback may also delete one of these if the failed run created it. */
const GENERATED = ['README.md', 'config/tool-catalog.json', 'docs/installation.md', 'docs/current-versions.md',
  'docs/on-demand-runtime.md', 'docs/generated-profile-counts.md', 'docs/site/data/tool-counts.json',
  'docs/site/agents.md', 'docs/site/id/agents.md', 'docs/site/app.js', 'docs/site/release-data.js', 'docs/site/llms.txt'];

/** The only files a release may rewrite. Nothing else is ever restored or removed. */
function releaseOutputs(root, planned) {
  const pages = ['docs/site', 'docs/site/id'].flatMap(directory => fs.existsSync(path.join(root, directory))
    ? fs.readdirSync(path.join(root, directory)).filter(name => name.endsWith('.html')).map(name => `${directory}/${name}`)
    : []);
  return [...new Set([...planned, ...GENERATED, ...pages])];
}

/** Whether the file, or any directory between it and the repository root, is a symlink. */
const isLinked = (root, file) => file.split('/').some((part, index, parts) =>
  fs.lstatSync(path.join(root, ...parts.slice(0, index + 1)), { throwIfNoEntry: false })?.isSymbolicLink());

function runScript(root, script) {
  execFileSync(process.execPath, [`scripts/${script}`, ...(script === 'generate-tool-catalog.mjs' ? ['--canonical'] : [])], { cwd: root, stdio: 'inherit' });
}

/**
 * Plan and write one release as a unit: an exclusive lock keeps two runs from planning the same version, and a
 * failing generator or consistency check puts every file back, so the same command can simply be run again.
 */
export function applyPin({ root = defaultRoot, docs = true, run = runScript, ...options }) {
  const lock = path.join(root, '.pin-release.lock');
  let descriptor;
  try { descriptor = fs.openSync(lock, 'wx'); } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(`Another release pin is running; if none is, delete ${lock}`);
  }
  // A listener keeps Ctrl+C or a termination from ending this process mid-release: the running step dies or
  // finishes, and the code below then restores the files or completes them. Nothing can catch SIGKILL.
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const hold = () => {};
  for (const signal of signals) process.on(signal, hold);
  try {
    const plan = planPin({ root, ...options });
    const outputs = releaseOutputs(root, plan.files.keys());
    const linked = outputs.find(file => isLinked(root, file));
    if (linked) throw new Error(`${linked} goes through a symlink; a release writes only inside this checkout`);
    const before = new Map(outputs.filter(file => fs.existsSync(path.join(root, file)))
      .map(file => [file, fs.readFileSync(path.join(root, file))]));
    let step = 'writing the release files';
    try {
      for (const [file, content] of plan.files) fs.writeFileSync(path.join(root, file), content);
      if (docs) {
        const scripts = ['generate-docs.mjs', 'check-release-consistency.mjs'];
        if (plan.keys.some(key => key !== 'hela-runtime')) scripts.unshift('generate-tool-catalog.mjs');
        for (step of scripts) run(root, step);
      }
    } catch (error) {
      for (const file of outputs) {
        const full = path.join(root, file);
        const content = before.get(file);
        if (!content) fs.rmSync(full, { force: true });
        else if (!fs.existsSync(full) || !fs.readFileSync(full).equals(content)) fs.writeFileSync(full, content);
      }
      const hint = step === 'generate-tool-catalog.mjs' ? ' Check out every cell beside this repository at its pinned commit, build it, then run the same command again.' : '';
      throw new Error(`${step} failed, so all release files were restored: ${error.message}.${hint}`);
    }
    return plan;
  } finally {
    for (const signal of signals) process.removeListener(signal, hold);
    fs.closeSync(descriptor);
    fs.unlinkSync(lock);
  }
}

const lsRemoteTip = (repo, branch) => execFileSync('git', ['ls-remote', repo, `refs/heads/${branch}`],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }).split(/\s/)[0];

export function status({ root = defaultRoot, tip = lsRemoteTip } = {}) {
  const snapshot = readJson(root, 'config/snapshots/latest-stable.json');
  const inventory = readJson(root, 'config/inventory.json').inventory;
  const rows = [];
  for (const key of new Set([...Object.keys(snapshot.servers), ...Object.keys(inventory)])) {
    const entry = snapshot.servers[key];
    const item = inventory[key];
    if (!entry) {
      rows.push({ key, pinned: '-', version: String(item.version), state: 'missing from the snapshot', ok: false });
      continue;
    }
    const problems = [];
    if (!item) problems.push('missing from inventory');
    else {
      if (item.revision !== entry.commit) problems.push(`inventory pins ${String(item.revision).slice(0, 7)}`);
      if (item.version !== entry.serverVersion) problems.push(`inventory version ${item.version}`);
    }
    try {
      const branchTip = tip(entry.repo, entry.branch);
      if (!branchTip) problems.push(`branch ${entry.branch} was not found`);
      else if (branchTip !== entry.commit) problems.push(`behind ${entry.branch} (tip ${branchTip.slice(0, 7)})`);
    } catch { problems.push('could not reach the repository'); }
    rows.push({ key, pinned: entry.commit.slice(0, 7), version: entry.serverVersion, state: problems.join('; ') || 'up to date', ok: !problems.length });
  }
  return { snapshot: snapshot.snapshot_version, rows };
}

const VALUE_FLAGS = ['--bump', '--note'];
const SWITCHES = ['--write', '--no-verify', '--no-docs'];

export function parse(argv) {
  const out = { pins: [], flags: new Set(), values: {} };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (VALUE_FLAGS.includes(arg)) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
      out.values[arg.slice(2)] = value;
    } else if (SWITCHES.includes(arg)) out.flags.add(arg);
    else if (arg.startsWith('-')) throw new Error(`Unknown option ${arg}`);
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
  const { pins: requested, flags, values } = parse(rest);
  bumpVersion('0.0.0', values.bump); // reject a bad --bump before anything is fetched
  const pins = flags.has('--no-verify') ? requested : verifyPins({ pins: requested });
  const options = { pins, bump: values.bump, note: values.note ?? '' };
  const write = flags.has('--write');
  const plan = write ? applyPin({ ...options, docs: !flags.has('--no-docs') }) : planPin(options);
  console.log(`${write ? 'Release' : 'Next release:'} v${plan.version} (from v${plan.previous})`);
  for (const change of plan.changes) console.log(`  pin ${change}`);
  for (const file of plan.files.keys()) console.log(`  ${write ? 'wrote' : 'would write'} ${file}`);
  if (!write) { console.log('Dry run. Re-run with --write to apply.'); return; }
  console.log('Done. Review the diff, update the snapshot `verification` block if test counts changed, then commit.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exit(1); }
}
