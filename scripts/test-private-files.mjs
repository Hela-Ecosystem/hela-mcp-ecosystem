import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { backupEntry, createFile, replaceEntry, writePrivateFile } from './private-files.mjs';

const scripts = path.dirname(fileURLToPath(import.meta.url));
const posix = { skip: process.platform === 'win32' };
const mode = file => fs.lstatSync(file).mode & 0o777;
const backupsIn = directory => fs.readdirSync(directory).filter(name => name.includes('.bak-'));

function scratch(t) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hela-private-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function withUmask(t, mask) {
  const previous = process.umask(mask);
  t.after(() => process.umask(previous));
}

const run = (script, args, options = {}) => spawnSync(process.execPath, [path.join(scripts, script), ...args], { encoding: 'utf8', ...options });

test('private files and backups are 0600 under any umask, and nothing is replaced without force', posix, (t) => {
  withUmask(t, 0);
  const dir = scratch(t);
  const file = path.join(dir, 'nested', 'config.json');
  assert.equal(writePrivateFile(file, 'one'), null);
  assert.equal(mode(file), 0o600);
  assert.equal(mode(path.dirname(file)), 0o700);

  fs.chmodSync(file, 0o666);
  assert.throws(() => writePrivateFile(file, 'two'), /Refusing to overwrite/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'one');

  const backup = writePrivateFile(file, 'two', { force: true });
  assert.deepEqual([fs.readFileSync(file, 'utf8'), mode(file)], ['two', 0o600]);
  assert.deepEqual([fs.readFileSync(backup, 'utf8'), mode(backup)], ['one', 0o600]);
  assert.notEqual(writePrivateFile(file, 'three', { force: true }), backup);
  assert.equal(fs.readdirSync(path.dirname(file)).length, 3);
});

test('links are never followed: refused without force, replaced as links with it', posix, (t) => {
  const dir = scratch(t);
  const target = path.join(dir, 'target');
  const file = path.join(dir, 'config.json');
  fs.symlinkSync(target, file);
  assert.throws(() => writePrivateFile(file, 'x'), /Refusing to overwrite/);
  assert.equal(fs.existsSync(target), false);

  fs.writeFileSync(target, 'external');
  const backup = writePrivateFile(file, 'x', { force: true });
  assert.equal(fs.readlinkSync(backup), target);
  assert.ok(fs.lstatSync(file).isFile());
  assert.equal(fs.readFileSync(target, 'utf8'), 'external');
});

test('directories, FIFOs and world-writable parents are refused', posix, (t) => {
  const dir = scratch(t);
  fs.mkdirSync(path.join(dir, 'directory'));
  assert.equal(spawnSync('mkfifo', [path.join(dir, 'fifo')]).status, 0);
  for (const name of ['directory', 'fifo']) assert.throws(() => writePrivateFile(path.join(dir, name), 'x', { force: true }), /not a regular file/);
  const open = path.join(dir, 'open');
  fs.mkdirSync(open);
  fs.chmodSync(open, 0o777);
  assert.throws(() => writePrivateFile(path.join(open, 'config.json'), 'x'), /every user can replace/);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['directory', 'fifo', 'open']);
});

test('a failed or raced replacement keeps the original and leaves no temporary file', posix, (t) => {
  const dir = scratch(t);
  const file = path.join(dir, 'config.json');
  createFile(file, 'original');
  assert.throws(() => replaceEntry(file, temporary => { createFile(temporary, 'partial'); throw new Error('disk full'); }), /disk full/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'original');
  assert.throws(() => replaceEntry(file, temporary => {
    createFile(temporary, 'mine');
    fs.rmSync(file);
    fs.writeFileSync(file, 'someone else');
  }), /changed while it was being replaced/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'someone else');
  assert.equal(fs.readdirSync(dir).filter(name => name.includes('.tmp-')).length, 0);
  assert.throws(() => createFile(file, 'x'), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(backupEntry(file), 'utf8'), 'someone else');
});

test('generate-config --out refuses an existing file and --force keeps a private backup', posix, (t) => {
  const dir = scratch(t);
  const out = path.join(dir, 'client.json');
  const generate = (...extra) => run('generate-config.mjs', ['minimal', '--client', 'cursor', '--out', out, ...extra], { env: { ...process.env, GITHUB_TOKEN: 'dummy-sentinel' } });
  fs.writeFileSync(out, 'mine', { mode: 0o644 });
  const refused = generate();
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Refusing to overwrite .*--force/);
  assert.equal(fs.readFileSync(out, 'utf8'), 'mine');

  const forced = generate('--force');
  assert.equal(forced.status, 0, forced.stderr);
  assert.ok(JSON.parse(fs.readFileSync(out, 'utf8')).mcpServers);
  assert.equal(mode(out), 0o600);
  const [backup] = backupsIn(dir);
  assert.deepEqual([fs.readFileSync(path.join(dir, backup), 'utf8'), mode(path.join(dir, backup))], ['mine', 0o600]);
  assert.doesNotMatch(forced.stdout + forced.stderr + refused.stderr, /dummy-sentinel/);
});

test('migrate-to-runtime writes a private output and cannot overwrite its input or a link target', posix, (t) => {
  withUmask(t, 0);
  const dir = scratch(t);
  const input = path.join(dir, 'opencode.json');
  const source = JSON.stringify({ mcp: { 'hela-enzyme': { environment: { GITHUB_TOKEN: 'dummy-sentinel' } } } });
  fs.writeFileSync(input, source);
  const migrate = (...args) => run('migrate-to-runtime.mjs', ['--input', input, ...args]);

  const first = migrate();
  assert.equal(first.status, 0, first.stderr);
  const output = input + '.runtime.json';
  assert.equal(mode(output), 0o600);
  assert.equal(JSON.parse(fs.readFileSync(output, 'utf8')).mcp['hela-runtime'].environment.GITHUB_TOKEN, 'dummy-sentinel');
  assert.doesNotMatch(first.stdout, /dummy-sentinel/);

  const alias = path.join(dir, 'alias.json');
  const dangling = path.join(dir, 'dangling.json');
  fs.symlinkSync(input, alias);
  fs.symlinkSync(path.join(dir, 'nowhere'), dangling);
  for (const blocked of [output, input, alias, dangling]) {
    const result = migrate('--output', blocked);
    assert.equal(result.status, 1, blocked);
    assert.match(result.stderr, /Refusing to overwrite/);
  }
  assert.equal(fs.readFileSync(input, 'utf8'), source);
  assert.equal(fs.existsSync(path.join(dir, 'nowhere')), false);
});

/** Run the launcher in a fake home whose secrets file leaves a marker when it is sourced. */
function launcher(t, { arrange = () => {}, stat, env = {} } = {}) {
  const home = scratch(t);
  const directory = path.join(home, '.config/hela');
  const secrets = path.join(directory, 'mcp.env');
  const marker = path.join(home, 'sourced');
  const entry = path.join(home, 'entry.js');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.chmodSync(directory, 0o700);
  fs.writeFileSync(secrets, `: > '${marker}'\nHELA_TEST_VALUE=loaded\n`, { mode: 0o600 });
  fs.writeFileSync(entry, 'console.log(process.env.HELA_TEST_VALUE);');
  let script = fs.readFileSync(path.join(scripts, 'host-entry.sh'), 'utf8');
  if (stat) {
    const stub = path.join(home, 'stat');
    fs.writeFileSync(stub, `#!/bin/sh\n${stat}\n`, { mode: 0o700 });
    script = script.replace('STAT=/usr/bin/stat', `STAT=${stub}`);
  }
  const file = path.join(home, 'hela-runtime-mcp');
  fs.writeFileSync(file, script);
  arrange({ secrets, directory, home });
  const result = spawnSync('/bin/sh', [file], { encoding: 'utf8', env: { HOME: home, PATH: path.dirname(process.execPath), HELA_RUNTIME_ENTRY: entry, ...env } });
  return { ...result, sourced: fs.existsSync(marker) };
}

test('the launcher sources a private secrets file, with GNU or BSD stat', posix, (t) => {
  const uid = process.getuid();
  const bsd = `[ "$1" = -f ] || exit 1\ncase "$3" in *mcp.env) echo "600 ${uid}" ;; *) echo "700 ${uid}" ;; esac`;
  for (const options of [{}, { stat: bsd }]) {
    const result = launcher(t, options);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'loaded');
  }
});

test('the launcher refuses an untrusted secrets file before sourcing it', posix, (t) => {
  const uid = process.getuid();
  const chmod = value => ({ secrets }) => fs.chmodSync(secrets, value);
  const cases = {
    ...Object.fromEntries([0o666, 0o620, 0o602, 0o640, 0o644, 0o700].map(value => [`mode ${value.toString(8)}`, { arrange: chmod(value), expected: /review its contents, then run: chmod 600/ }])),
    'group-writable directory': { arrange: ({ directory }) => fs.chmodSync(directory, 0o770), expected: /writable by others/ },
    'world-writable directory': { arrange: ({ directory }) => fs.chmodSync(directory, 0o707), expected: /writable by others/ },
    symlink: { arrange: ({ secrets }) => { fs.renameSync(secrets, secrets + '.real'); fs.symlinkSync(secrets + '.real', secrets); }, expected: /is a symlink/ },
    missing: { arrange: ({ secrets }) => fs.rmSync(secrets), expected: /missing or not a regular file/ },
    directory: { arrange: ({ secrets }) => { fs.rmSync(secrets); fs.mkdirSync(secrets); }, expected: /missing or not a regular file/ },
    'failing stat': { stat: 'exit 1', expected: /cannot check the permissions/ },
    'foreign owner': { stat: `echo "600 ${uid + 1}"`, expected: /not owned by the current user/ },
    'foreign directory owner': { stat: `case "$3" in *mcp.env) echo "600 ${uid}" ;; *) echo "700 ${uid + 1}" ;; esac`, expected: /directory .* is not owned/ },
  };
  for (const [name, { expected, ...options }] of Object.entries(cases)) {
    const result = launcher(t, options);
    assert.equal(result.status, 78, `${name}: ${result.stderr}`);
    assert.match(result.stderr, expected, name);
    assert.equal(result.sourced, false, name);
  }
});

const python = spawnSync('python3', ['--version']).status === 0;
test('remote memory copies live in a private directory that is removed afterwards', { skip: !python || process.platform === 'win32' }, (t) => {
  const dir = scratch(t);
  const bin = path.join(dir, 'bin');
  const temp = path.join(dir, 'tmp');
  const log = path.join(dir, 'scp.log');
  for (const name of [bin, temp, path.join(dir, 'root')]) fs.mkdirSync(name);
  const shim = (name, body) => fs.writeFileSync(path.join(bin, name), body, { mode: 0o700 });
  // The first two paths flatten to the same name; the third copy fails half way.
  shim('ssh', '#!/bin/sh\nprintf "/home/ubuntu/a_b/memory.db\\n/home/ubuntu/a/b/memory.db\\n/home/ubuntu/broken/memory.db\\n"\n');
  shim('scp', `#!/usr/bin/env python3
import json, os, sqlite3, sys
remote, local = sys.argv[1], sys.argv[2]
with open(${JSON.stringify(log)}, 'a') as f:
    f.write(json.dumps({'local': local, 'mode': os.stat(local).st_mode & 0o777, 'dir': os.stat(os.path.dirname(local)).st_mode & 0o777}) + '\\n')
if 'broken' in remote:
    open(local, 'w').write('partial')
    sys.exit(1)
con = sqlite3.connect(local)
con.execute('CREATE TABLE entities (name, entity_type, observations, created_at, updated_at)')
con.execute('CREATE TABLE relations (from_entity, to_entity, relation_type, created_at)')
con.execute('INSERT INTO entities VALUES (?,?,?,?,?)', ('from ' + remote.split(':')[1], 'note', '[]', '2026', '2026'))
con.commit()
os.chmod(local, 0o666)
`);
  const central = path.join(dir, 'central', 'memory.db');
  const consolidate = (...extra) => spawnSync('python3', [path.join(scripts, 'consolidate-memory.py'), '--vault', path.join(dir, 'vault'), '--central', central,
    '--roots', path.join(dir, 'root'), '--include-servy', '--servy-host', 'fixture', ...extra],
  { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, HOME: dir, TMPDIR: temp } });

  const result = consolidate();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /scp fail .*broken/);
  const copies = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(new Set(copies.map(({ local }) => local)).size, 3);
  for (const copy of copies) {
    assert.deepEqual([copy.mode, copy.dir], [0o600, 0o700]);
    assert.ok(copy.local.startsWith(temp + path.sep));
  }
  assert.deepEqual(fs.readdirSync(temp), []);
  const names = spawnSync('python3', ['-c', 'import sqlite3,sys\nfor r in sqlite3.connect(sys.argv[1]).execute("SELECT name FROM entities ORDER BY name"): print(r[0])', central], { encoding: 'utf8' });
  assert.deepEqual(names.stdout.trim().split('\n'), ['from /home/ubuntu/a/b/memory.db', 'from /home/ubuntu/a_b/memory.db']);
});
