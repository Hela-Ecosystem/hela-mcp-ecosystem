import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { applyPin, bumpVersion, gitEnv, parse, planPin, status, verifyCommit, verifyPins } from './pin-release.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['package.json', 'package-lock.json', 'config/inventory.json', 'config/snapshots/latest-stable.json', 'CHANGELOG.md', 'RELEASE_NOTES.md'];
const NEW = 'a'.repeat(40);

/** A scratch copy of the files the tool reads, so no test touches the real release. */
function scratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pin-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of FILES) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.copyFileSync(path.join(repo, file), path.join(root, file));
  }
  return root;
}
const json = (plan, file) => JSON.parse(plan.files.get(file));
const now = new Date('2026-12-01T10:20:30.456Z');

test('bumpVersion', () => {
  assert.equal(bumpVersion('1.11.27'), '1.11.28');
  assert.equal(bumpVersion('1.11.27', 'minor'), '1.12.0');
  assert.equal(bumpVersion('1.11.27', 'major'), '2.0.0');
  assert.throws(() => bumpVersion('1.11'), /Cannot bump/);
  assert.throws(() => bumpVersion('1.11.27', 'huge'), /patch, minor or major/);
});

test('a pin moves the snapshot pair, the inventory and every version file together', t => {
  const root = scratch(t);
  const before = JSON.parse(fs.readFileSync(path.join(root, 'config/snapshots/latest-stable.json'), 'utf8'));
  const plan = planPin({ root, pins: [{ cell: 'runtime', commit: NEW, serverVersion: '9.9.9' }], note: 'Pin the runtime. More detail here.', now });
  const next = bumpVersion(before.snapshot_version);
  assert.equal(plan.version, next);

  const latest = plan.files.get('config/snapshots/latest-stable.json');
  assert.equal(latest, plan.files.get(`config/snapshots/v${next}.json`), 'latest-stable and the versioned copy are identical');
  const snapshot = JSON.parse(latest);
  assert.equal(snapshot.snapshot_version, next);
  assert.equal(snapshot.created_at, '2026-12-01T10:20:30Z');
  assert.equal(snapshot.servers['hela-runtime'].commit, NEW);
  assert.equal(snapshot.servers['hela-runtime'].serverVersion, '9.9.9');
  for (const key of Object.keys(before.servers).filter(k => k !== 'hela-runtime')) {
    assert.deepEqual(snapshot.servers[key], before.servers[key], `${key} is untouched`);
  }

  const inventory = json(plan, 'config/inventory.json').inventory['hela-runtime'];
  assert.equal(inventory.revision, NEW);
  assert.equal(inventory.version, '9.9.9');
  assert.equal(json(plan, 'package.json').version, next);
  const lock = json(plan, 'package-lock.json');
  assert.equal(lock.version, next);
  assert.equal(lock.packages[''].version, next);

  assert.match(plan.files.get('CHANGELOG.md'), new RegExp(`^## \\[${next.replaceAll('.', '\\.')}\\] - 2026-12-01`));
  assert.match(plan.files.get('RELEASE_NOTES.md'), new RegExp(`## v${next.replaceAll('.', '\\.')} — Pin the runtime\\n`));
  assert.ok(plan.changes[0].startsWith('hela-runtime:'));
});

test('a release with no pin change works and drops stale verification counts', t => {
  const root = scratch(t);
  const before = JSON.parse(fs.readFileSync(path.join(root, 'config/snapshots/latest-stable.json'), 'utf8'));
  const plan = planPin({ root, pins: [], bump: 'patch', note: 'Docs-only release.', now });
  assert.equal(plan.changes.length, 0);
  const snapshot = json(plan, 'config/snapshots/latest-stable.json');
  assert.equal(snapshot.snapshot_version, plan.version);
  assert.equal(snapshot.description, 'Docs-only release.');
  assert.equal('verification' in snapshot, false, 'dated verification counts are not carried forward');
  assert.deepEqual(snapshot.verified_profiles, []);
  assert.deepEqual(snapshot.verified_clients, []);
  for (const key of Object.keys(before.servers)) assert.deepEqual(snapshot.servers[key], before.servers[key]);
  assert.match(plan.files.get('CHANGELOG.md'), /No cell or runtime pin changes\./);
  assert.match(plan.files.get('RELEASE_NOTES.md'), new RegExp(`## v${plan.version.replaceAll('.', '\\.')} — Docs-only release`));
});

test('a pinned snapshot carries its reviewed install scripts and drops them when unchecked', t => {
  const root = scratch(t);
  const pinned = planPin({ root, pins: [{ cell: 'ribosome', commit: NEW, installScripts: ['node-pty'] }], now });
  assert.deepEqual(JSON.parse(pinned.files.get('config/snapshots/latest-stable.json')).servers['hela-ribosome'].installScripts, ['node-pty']);
  const unpinned = planPin({ root, pins: [{ cell: 'ribosome', commit: NEW }], now });
  assert.equal('installScripts' in JSON.parse(unpinned.files.get('config/snapshots/latest-stable.json')).servers['hela-ribosome'], false);
});

test('untouched pins that disagree with the inventory are refused before writing', t => {
  const root = scratch(t);
  const inventory = JSON.parse(fs.readFileSync(path.join(root, 'config/inventory.json'), 'utf8'));
  inventory.inventory['hela-genome'].revision = 'b'.repeat(40);
  fs.writeFileSync(path.join(root, 'config/inventory.json'), JSON.stringify(inventory, null, 2));
  assert.throws(() => planPin({ root, pins: [{ cell: 'runtime', commit: NEW }] }),
    /hela-genome inventory pins bbbbbbb but snapshot pins/);
});

test('the planned files agree on the version the way check-release-consistency expects', t => {
  const root = scratch(t);
  const plan = planPin({ root, pins: [{ cell: 'hela-genome', commit: NEW }], bump: 'minor', now });
  assert.equal(json(plan, 'package.json').version, plan.version);
  assert.equal(json(plan, 'config/inventory.json').version, plan.version, 'the inventory ecosystem version moves with the package');
  assert.equal(json(plan, 'config/snapshots/latest-stable.json').snapshot_version, plan.version);
  assert.ok(plan.files.has(`config/snapshots/v${plan.version}.json`));
  assert.equal(/^## \[([\d.]+)\]/m.exec(plan.files.get('CHANGELOG.md'))[1], plan.version);
  assert.equal(/^## v([\d.]+)/m.exec(plan.files.get('RELEASE_NOTES.md'))[1], plan.version);
});

test('bad input is refused before anything is planned', t => {
  const root = scratch(t);
  assert.throws(() => planPin({ root, pins: null }), /Pins must be a list/);
  assert.throws(() => planPin({ root, pins: [{ cell: 'runtime', commit: 'abc123' }] }), /40-character/);
  assert.throws(() => planPin({ root, pins: [{ cell: 'nope', commit: NEW }] }), /Unknown cell/);
  const current = JSON.parse(fs.readFileSync(path.join(root, 'config/snapshots/latest-stable.json'), 'utf8')).servers['hela-runtime'].commit;
  assert.throws(() => planPin({ root, pins: [{ cell: 'runtime', commit: current }] }), /already pinned/);
});

test('an existing target snapshot is never overwritten', t => {
  const root = scratch(t);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  fs.writeFileSync(path.join(root, `config/snapshots/v${bumpVersion(pkg.version)}.json`), '{}');
  assert.throws(() => planPin({ root, pins: [{ cell: 'runtime', commit: NEW }] }), /already exists/);
});

test('planning writes nothing', t => {
  const root = scratch(t);
  const hash = () => FILES.map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\0');
  const before = hash();
  planPin({ root, pins: [{ cell: 'runtime', commit: NEW }], now });
  assert.equal(hash(), before);
});

test('status flags a cell that is behind its branch and an inventory that disagrees', t => {
  const root = scratch(t);
  const inventoryPath = path.join(root, 'config/inventory.json');
  const inventory = JSON.parse(fs.readFileSync(inventoryPath, 'utf8'));
  inventory.inventory['hela-genome'].revision = 'f'.repeat(40);
  fs.writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2) + '\n');
  const snapshot = JSON.parse(fs.readFileSync(path.join(root, 'config/snapshots/latest-stable.json'), 'utf8'));
  snapshot.servers['hela-membrane'].branch = 'release-line';
  fs.writeFileSync(path.join(root, 'config/snapshots/latest-stable.json'), JSON.stringify(snapshot, null, 2) + '\n');
  const asked = [];
  const tip = (url, branch) => {
    asked.push(`${url} ${branch}`);
    return url.includes('runtime') ? 'b'.repeat(40) : Object.values(snapshot.servers).find(entry => entry.repo === url).commit;
  };
  const { rows } = status({ root, tip });
  assert.deepEqual(asked, Object.values(snapshot.servers).map(entry => `${entry.repo} ${entry.branch}`));
  const byKey = Object.fromEntries(rows.map(row => [row.key, row]));
  assert.equal(byKey['hela-membrane'].ok, true);
  assert.match(byKey['hela-genome'].state, /inventory pins fffffff/);
  assert.match(byKey['hela-runtime'].state, /behind .* \(tip bbbbbbb\)/);
});

test('status fails a missing branch and a cell that has no snapshot pin', t => {
  const root = scratch(t);
  const snapshotPath = path.join(root, 'config/snapshots/latest-stable.json');
  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  delete snapshot.servers['hela-genome'];
  fs.writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2) + '\n');
  const byKey = Object.fromEntries(status({ root, tip: () => '' }).rows.map(row => [row.key, row]));
  assert.equal(byKey['hela-genome'].ok, false);
  assert.match(byKey['hela-genome'].state, /missing from the snapshot/);
  assert.equal(byKey['hela-membrane'].ok, false);
  assert.match(byKey['hela-membrane'].state, /branch .* was not found/);
});

test('a release-notes title cut at 70 characters has no trailing space', t => {
  const root = scratch(t);
  const note = 'Runtime 1.5.3: memory_edit deletes only what the task orders deleted, and every entity it touches must be named.';
  const plan = planPin({ root, pins: [{ cell: 'runtime', commit: NEW, serverVersion: '9.9.9' }], note, now });
  const heading = plan.files.get('RELEASE_NOTES.md').split('\n').find(line => line.startsWith('## v'));
  assert.match(heading, /deleted,$/);
});

test('repeated cells and malformed commits are refused before any fetch', t => {
  const root = scratch(t);
  const never = () => assert.fail('nothing may be fetched');
  assert.throws(() => verifyPins({ root, pins: [{ cell: 'runtime', commit: NEW }, { cell: 'hela-runtime', commit: 'b'.repeat(40) }], verify: never }), /more than once/);
  assert.throws(() => verifyPins({ root, pins: [{ cell: 'runtime', commit: NEW }, { cell: 'genome', commit: 'abc123' }], verify: never }), /40-character/);
});

test('the version comes from the cell package directory, and an unreadable one is reported', t => {
  const root = scratch(t);
  const asked = [];
  const [pin] = verifyPins({ root, pins: [{ cell: 'plastid', commit: NEW }], verify: (...args) => { asked.push(args); return { serverVersion: '7.0.0', installScripts: [] }; } });
  const { repo } = JSON.parse(fs.readFileSync(path.join(root, 'config/snapshots/latest-stable.json'), 'utf8')).servers['hela-plastid'];
  assert.deepEqual(asked, [[repo, NEW, 'brain']]);
  assert.equal(pin.serverVersion, '7.0.0');
  const unreadable = () => ({ problem: 'cannot read brain/package.json' });
  assert.throws(() => verifyPins({ root, pins: [{ cell: 'plastid', commit: NEW }], verify: unreadable }), /cannot read brain\/package\.json/);
  assert.throws(() => verifyPins({ root, pins: [{ cell: 'plastid', commit: NEW }], verify: () => ({ serverVersion: 3 }) }), /no version/);
  assert.throws(() => verifyPins({ root, pins: [{ cell: 'plastid', commit: NEW, serverVersion: '1.0.0' }], verify: unreadable }), /cannot read/, 'a named version does not excuse a missing manifest');
  const noLockfile = () => ({ serverVersion: '7.0.0', problem: 'cannot read brain/package-lock.json' });
  assert.throws(() => verifyPins({ root, pins: [{ cell: 'plastid', commit: NEW }], verify: noLockfile }), /cannot read brain\/package-lock\.json/);
});

test('a pin whose lockfile adds an unreviewed install script is refused', t => {
  const root = scratch(t);
  const verify = installScripts => () => ({ serverVersion: '9.0.0', installScripts });
  const [pin] = verifyPins({ root, pins: [{ cell: 'ribosome', commit: NEW }], verify: verify(['node-pty']) });
  assert.equal(pin.serverVersion, '9.0.0');
  assert.deepEqual(pin.installScripts, ['node-pty'], 'the reviewed list travels with the verified pin');
  assert.throws(() => verifyPins({ root, pins: [{ cell: 'ribosome', commit: NEW }], verify: verify(['node-pty', 'evil-postinstall']) }),
    /hela-ribosome: unreviewed dependency install scripts evil-postinstall/);
  assert.throws(() => verifyPins({ root, pins: [{ cell: 'plastid', commit: NEW }], verify: verify(['sqlite3']) }), /hela-plastid: unreviewed .* sqlite3/);
});

test('verifyCommit reads a nested manifest from a real repository', t => {
  const source = fs.mkdtempSync(path.join(os.tmpdir(), 'pin-source-'));
  t.after(() => fs.rmSync(source, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: source, env: gitEnv(), encoding: 'utf8' }).trim();
  git('init', '-q');
  fs.mkdirSync(path.join(source, 'brain'));
  fs.writeFileSync(path.join(source, 'brain/package.json'), '{"version":"4.5.6"}');
  fs.writeFileSync(path.join(source, 'brain/package-lock.json'), JSON.stringify({ packages: { '': {}, 'node_modules/a': {},
    'node_modules/sqlite3': { hasInstallScript: true }, 'node_modules/x/node_modules/@s/b': { hasInstallScript: true } } }));
  git('add', '.');
  git('commit', '-q', '-m', 'fixture');
  const commit = git('rev-parse', 'HEAD');
  assert.deepEqual(verifyCommit(source, commit, 'brain'), { serverVersion: '4.5.6', installScripts: ['@s/b', 'sqlite3'] });
  assert.match(verifyCommit(source, commit).problem, /cannot read package\.json/);
  assert.throws(() => verifyCommit(source, NEW), /was not found/);
  const tree = git('rev-parse', 'HEAD^{tree}');
  assert.throws(() => verifyCommit(source, tree, ''), /not a commit|was not found/, 'a tree object is not a pin');
});

test('a failing step restores every file, so the same pin can be applied again', t => {
  const root = scratch(t);
  const read = () => FILES.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  const before = read();
  const target = path.join(root, `config/snapshots/v${bumpVersion(JSON.parse(before[0]).version)}.json`);
  const pins = [{ cell: 'genome', commit: NEW }];
  const ran = [];
  const failing = (dir, script) => {
    ran.push(script);
    if (script !== 'generate-docs.mjs') return;
    fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs/generated-profile-counts.md'), 'partial');
    throw new Error('boom');
  };
  assert.throws(() => applyPin({ root, pins, now, run: failing }), /generate-docs\.mjs failed, so all release files were restored: boom/);
  assert.deepEqual(ran, ['generate-tool-catalog.mjs', 'generate-docs.mjs']);
  assert.deepEqual(read(), before);
  assert.equal(fs.existsSync(target), false);
  assert.equal(fs.existsSync(path.join(root, 'docs/generated-profile-counts.md')), false);
  applyPin({ root, pins, now, run: () => {} });
  assert.equal(fs.existsSync(target), true);
});

test('rollback leaves files that a release does not write alone', t => {
  const root = scratch(t);
  const mine = path.join(root, 'docs/notes.md');
  const handWritten = ['docs/site/library.js', 'docs/site/robots.txt'].map(file => path.join(root, file));
  fs.mkdirSync(path.join(root, 'docs/site'), { recursive: true });
  for (const file of handWritten) fs.writeFileSync(file, 'before');
  const generated = path.join(root, 'docs/site/release-data.js');
  const run = () => {
    for (const file of [mine, ...handWritten, generated]) fs.writeFileSync(file, 'written while the release ran');
    throw new Error('boom');
  };
  assert.throws(() => applyPin({ root, pins: [{ cell: 'runtime', commit: NEW }], now, run }), /restored/);
  for (const file of [mine, ...handWritten]) assert.equal(fs.readFileSync(file, 'utf8'), 'written while the release ran');
  assert.equal(fs.existsSync(generated), false);
});

test('an output directory that links outside the checkout is refused', t => {
  const root = scratch(t);
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'pin-elsewhere-'));
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(root, 'docs/site'));
  assert.throws(() => applyPin({ root, pins: [{ cell: 'runtime', commit: NEW }], now, run: () => assert.fail('no step may run') }), /goes through a symlink/);
});

test('a symlinked output is refused before anything is written', t => {
  const root = scratch(t);
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.symlinkSync(path.join(root, 'elsewhere.md'), path.join(root, 'docs/current-versions.md'));
  const before = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
  assert.throws(() => applyPin({ root, pins: [{ cell: 'runtime', commit: NEW }], now, run: () => assert.fail('no step may run') }), /goes through a symlink/);
  assert.equal(fs.readFileSync(path.join(root, 'package.json'), 'utf8'), before);
});

test('an interrupt during a step restores the files and releases the lock', t => {
  const root = scratch(t);
  const before = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
  const listeners = process.listenerCount('SIGINT');
  const run = () => {
    assert.equal(process.listenerCount('SIGINT'), listeners + 1, 'the interrupt is held');
    process.kill(process.pid, 'SIGINT');
    throw new Error('interrupted');
  };
  assert.throws(() => applyPin({ root, pins: [{ cell: 'runtime', commit: NEW }], now, run }), /restored: interrupted/);
  assert.equal(fs.readFileSync(path.join(root, 'package.json'), 'utf8'), before);
  assert.equal(fs.existsSync(path.join(root, '.pin-release.lock')), false);
  assert.equal(process.listenerCount('SIGINT'), listeners);
});

test('git runs without the variables that point it at another repository', () => {
  assert.deepEqual(gitEnv({ GIT_DIR: 'a', GIT_INDEX_FILE: 'b', GIT_WORK_TREE: 'c', GIT_SSH_COMMAND: 'ssh', PATH: 'p' }), { GIT_SSH_COMMAND: 'ssh', PATH: 'p' });
});

test('only a cell other than the runtime needs a new tool catalog', t => {
  const root = scratch(t);
  const ran = [];
  applyPin({ root, pins: [{ cell: 'runtime', commit: NEW }], now, run: (dir, script) => ran.push(script) });
  assert.deepEqual(ran, ['generate-docs.mjs', 'check-release-consistency.mjs']);
});

test('a second run is locked out and writes nothing', t => {
  const root = scratch(t);
  const pins = [{ cell: 'runtime', commit: NEW }];
  fs.writeFileSync(path.join(root, '.pin-release.lock'), '');
  const before = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
  assert.throws(() => applyPin({ root, pins, now, run: () => {} }), /Another release pin is running/);
  assert.equal(fs.readFileSync(path.join(root, 'package.json'), 'utf8'), before);
});

test('missing option values and misspelled flags are errors', () => {
  assert.throws(() => parse(['--note', '--write']), /Missing value for --note/);
  assert.throws(() => parse(['--bump']), /Missing value for --bump/);
  assert.throws(() => parse(['--wrtie']), /Unknown option --wrtie/);
  assert.ok(parse([`runtime=${NEW}`, '--write']).flags.has('--write'));
});
