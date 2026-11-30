import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { bumpVersion, planPin, status } from './pin-release.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['package.json', 'package-lock.json', 'config/inventory.json', 'config/snapshots/latest-stable.json', 'CHANGELOG.md', 'RELEASE_NOTES.md'];
const NEW = 'a'.repeat(40);

/** A scratch copy of the files the tool reads, so no test touches the real release. */
function scratch() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pin-test-'));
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

test('a pin moves the snapshot pair, the inventory and every version file together', () => {
  const root = scratch();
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

test('the planned files agree on the version the way check-release-consistency expects', () => {
  const root = scratch();
  const plan = planPin({ root, pins: [{ cell: 'hela-genome', commit: NEW }], bump: 'minor', now });
  assert.equal(json(plan, 'package.json').version, plan.version);
  assert.equal(json(plan, 'config/snapshots/latest-stable.json').snapshot_version, plan.version);
  assert.ok(plan.files.has(`config/snapshots/v${plan.version}.json`));
  assert.equal(/^## \[([\d.]+)\]/m.exec(plan.files.get('CHANGELOG.md'))[1], plan.version);
  assert.equal(/^## v([\d.]+)/m.exec(plan.files.get('RELEASE_NOTES.md'))[1], plan.version);
});

test('bad input is refused before anything is planned', () => {
  const root = scratch();
  assert.throws(() => planPin({ root, pins: [] }), /at least one pin/);
  assert.throws(() => planPin({ root, pins: [{ cell: 'runtime', commit: 'abc123' }] }), /40-character/);
  assert.throws(() => planPin({ root, pins: [{ cell: 'nope', commit: NEW }] }), /Unknown cell/);
  const current = JSON.parse(fs.readFileSync(path.join(root, 'config/snapshots/latest-stable.json'), 'utf8')).servers['hela-runtime'].commit;
  assert.throws(() => planPin({ root, pins: [{ cell: 'runtime', commit: current }] }), /already pinned/);
});

test('an existing target snapshot is never overwritten', () => {
  const root = scratch();
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  fs.writeFileSync(path.join(root, `config/snapshots/v${bumpVersion(pkg.version)}.json`), '{}');
  assert.throws(() => planPin({ root, pins: [{ cell: 'runtime', commit: NEW }] }), /already exists/);
});

test('planning writes nothing', () => {
  const root = scratch();
  const hash = () => FILES.map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\0');
  const before = hash();
  planPin({ root, pins: [{ cell: 'runtime', commit: NEW }], now });
  assert.equal(hash(), before);
});

test('status flags a cell that is behind its branch and an inventory that disagrees', () => {
  const root = scratch();
  const inventoryPath = path.join(root, 'config/inventory.json');
  const inventory = JSON.parse(fs.readFileSync(inventoryPath, 'utf8'));
  inventory.inventory['hela-genome'].revision = 'f'.repeat(40);
  fs.writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2) + '\n');
  const snapshot = JSON.parse(fs.readFileSync(path.join(root, 'config/snapshots/latest-stable.json'), 'utf8'));
  const tip = (url, branch) => (url.includes('runtime') ? 'b'.repeat(40) : snapshot.servers[Object.keys(snapshot.servers).find(k => snapshot.servers[k].repo === url)].commit);
  const { rows } = status({ root, tip });
  const byKey = Object.fromEntries(rows.map(row => [row.key, row]));
  assert.equal(byKey['hela-membrane'].ok, true);
  assert.match(byKey['hela-genome'].state, /inventory pins fffffff/);
  assert.match(byKey['hela-runtime'].state, /behind .* \(tip bbbbbbb\)/);
});
