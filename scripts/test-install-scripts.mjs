import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { cellInstallArguments, cellNpmEnvironment, installScriptsFromLock, npmInvocation, npmMajor, unreviewedInstallScripts, validInstallScripts } from './install-scripts.mjs';
import { installCell } from './installation.mjs';
import { verifyRestored } from './update-controller.mjs';

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hela-install-scripts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function updateCells(t, ...keys) {
  const dir = scratch(t);
  const root = path.join(dir, 'ecosystem');
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(root, 'config'));
  for (const file of ['update', 'scope', 'inventory', 'installation', 'clients', 'install-scripts', 'process-supervision']) {
    fs.copyFileSync(new URL(`./${file}.mjs`, import.meta.url), path.join(root, 'scripts', `${file}.mjs`));
  }
  const inventory = {};
  for (const id of keys) {
    const cell = path.join(dir, id);
    fs.mkdirSync(cell);
    const installScripts = id === 'hela-ribosome' ? ['node-pty', '@scope/native'] : undefined;
    inventory[id] = { id, dir: id, entry: 'index.js', version: '1.0.0', build: 'build', installScripts };
    fs.writeFileSync(path.join(cell, 'package.json'), JSON.stringify({ scripts: { build: 'exit 0' } }));
    const packages = installScripts ? { 'node_modules/node-pty': { hasInstallScript: true } } : {};
    fs.writeFileSync(path.join(cell, 'package-lock.json'), JSON.stringify({ packages }));
  }
  fs.writeFileSync(path.join(root, 'config/inventory.json'), JSON.stringify({ inventory }));
  fs.writeFileSync(path.join(root, 'config/profiles.json'), '{"profiles":[]}');
  fs.writeFileSync(path.join(dir, 'git'), `#!/bin/sh
if [ "\${PWD##*/}" = hela-changed ]; then
  echo '{"packages":{"node_modules/new-native":{"hasInstallScript":true}}}' > package-lock.json
fi
`, { mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'npm'), `#!/usr/bin/env node
const fs = require('node:fs');
const { HOME: home, npm_config_userconfig: config } = process.env;
const args = process.argv.slice(2);
const policy = config && fs.readFileSync(config, 'utf8');
const mode = fs.statSync(home).mode & 0o777;
fs.appendFileSync(__dirname + '/calls', JSON.stringify({ args, home, mode, config, policy }) + '\\n');
if (process.env.npm_config_ignore_scripts) throw new Error('Inherited host npm settings');
if (args[0] === '--version') console.log('12.0.0');
`, { mode: 0o700 });
  const result = spawnSync(process.execPath, ['scripts/update.mjs', ...keys], {
    cwd: root, encoding: 'utf8',
    env: { PATH: `${dir}${path.delimiter}${process.env.PATH}`, HOME: dir, npm_config_ignore_scripts: 'true' },
  });
  const log = path.join(dir, 'calls');
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [];
  return { ...result, calls };
}

test('update runs npm 12 install and build with only the reviewed scripts for each cell', { skip: process.platform === 'win32' }, t => {
  const { status, stderr, calls } = updateCells(t, 'hela-ribosome', 'hela-plain');
  assert.equal(status, 0, stderr);
  assert.deepEqual(calls.map(call => call.args), [
    ['--version'], ['install', '--silent'], ['run', 'build'], ['install', '--silent'], ['run', 'build'],
  ]);
  const { home } = calls[0];
  for (const call of calls) {
    assert.equal(call.home, home);
    assert.equal(call.mode, 0o700);
  }
  for (const call of calls.slice(1, 3)) {
    assert.equal(call.config, path.join(home, 'npmrc-hela-ribosome'));
    assert.equal(call.policy, 'strict-allow-scripts=true\nallow-scripts=node-pty,@scope/native\n');
  }
  for (const call of calls.slice(3)) {
    assert.equal(call.config, path.join(home, 'npmrc-hela-plain'));
    assert.equal(call.policy, 'strict-allow-scripts=true\n');
  }
  assert.equal(fs.existsSync(home), false);
});

test('update refuses a newly pulled unreviewed script before invoking npm', { skip: process.platform === 'win32' }, t => {
  const { status, stderr, calls } = updateCells(t, 'hela-changed');
  assert.equal(status, 1);
  assert.match(stderr, /hela-changed.*new-native.*Review.*installScripts.*config\/inventory\.json/);
  assert.deepEqual(calls, []);
});

const lock = { packages: {
  '': { hasInstallScript: true },
  'packages/local': { hasInstallScript: true },
  'node_modules/plain': {},
  'node_modules/sqlite3': { hasInstallScript: true },
  'node_modules/ssh2/node_modules/cpu-features': { hasInstallScript: true, optional: true },
  'node_modules/@scope/native': { hasInstallScript: true },
  'node_modules/a/node_modules/sqlite3': { hasInstallScript: true },
  'node_modules/pty-alias': { name: 'node-pty', hasInstallScript: true },
} };

test('install scripts are read from dependency entries only, deduplicated by package name', () => {
  assert.deepEqual(installScriptsFromLock(lock), ['@scope/native', 'cpu-features', 'node-pty', 'sqlite3']);
  assert.deepEqual(installScriptsFromLock({ lockfileVersion: 1, dependencies: {} }), []);
});

test('unreviewed install scripts are the lockfile packages missing from the reviewed list', t => {
  const dir = scratch(t);
  fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock));
  assert.deepEqual(unreviewedInstallScripts(dir, ['sqlite3', 'node-pty']), ['@scope/native', 'cpu-features']);
  assert.deepEqual(unreviewedInstallScripts(dir, ['sqlite3', 'pty-alias']), ['@scope/native', 'cpu-features', 'node-pty'], 'an alias is reviewed under its real name');
  assert.deepEqual(unreviewedInstallScripts(dir, ['sqlite3', 'cpu-features', '@scope/native', 'node-pty', 'unused']), []);
  assert.deepEqual(unreviewedInstallScripts(dir, undefined), ['@scope/native', 'cpu-features', 'node-pty', 'sqlite3']);
});

test('only npm package names are accepted, so an entry cannot inject npmrc settings', () => {
  assert.equal(validInstallScripts(['sqlite3', '@scope/native', 'tesseract.js']), true);
  assert.equal(validInstallScripts([]), true);
  for (const bad of [['sqlite3\nignore-scripts=true'], ['a,b'], ['Upper'], [''], [3], 'sqlite3']) assert.equal(validInstallScripts(bad), false, JSON.stringify(bad));
});

test('npm 11 and older get no policy file, npm 12 gets a strict allow-list', t => {
  const home = scratch(t);
  const base = { PATH: process.env.PATH, HOME: home };
  const old = cellNpmEnvironment(base, { id: 'hela-ribosome', home, allowScripts: ['node-pty'], major: 11 });
  assert.equal(old.npm_config_userconfig, undefined);
  assert.throws(() => cellNpmEnvironment(base, { id: 'hela-ribosome', home, allowScripts: [], major: null }), /npm major version required/);

  const env = cellNpmEnvironment(base, { id: 'hela-ribosome', home, allowScripts: ['node-pty', '@scope/native'], major: 12 });
  assert.equal(env.npm_config_userconfig, path.join(home, 'npmrc-hela-ribosome'));
  assert.equal(fs.readFileSync(env.npm_config_userconfig, 'utf8'), 'strict-allow-scripts=true\nallow-scripts=node-pty,@scope/native\n');
  if (process.platform !== 'win32') assert.equal(fs.statSync(env.npm_config_userconfig).mode & 0o777, 0o600);
  assert.equal(base.npm_config_userconfig, undefined, 'the base environment is not modified');

  const none = cellNpmEnvironment(base, { id: 'hela-phenotype', home, allowScripts: [], major: 12 });
  assert.equal(fs.readFileSync(none.npm_config_userconfig, 'utf8'), 'strict-allow-scripts=true\n');
  assert.throws(() => cellNpmEnvironment(base, { id: 'hela-x', home, allowScripts: ['a\nb'], major: 12 }), /Invalid install-script allow-list/);
});

test('mitosis without a model still skips its own install scripts', t => {
  const home = scratch(t);
  const env = cellNpmEnvironment({}, { id: 'hela-mitosis', home, allowScripts: [], withoutModel: true, major: 11 });
  assert.equal(env.npm_config_ignore_scripts, 'true');
  assert.equal(cellNpmEnvironment({}, { id: 'hela-genome', home, allowScripts: [], withoutModel: true, major: 11 }).npm_config_ignore_scripts, undefined);
});

test('a rollback is reported only after every restored cell answers with its recorded version', async () => {
  const manifest = { mode: 'runtime', profile: 'minimal', servers: [
    { id: 'hela-genome', dir: 'project-mcp', entry: 'dist/index.js', version: '3.3.0' },
    { id: 'hela-runtime', dir: 'hela-runtime', entry: 'dist/index.js', version: '1.5.3' },
  ] };
  const asked = [];
  await verifyRestored('/p', manifest, async (entry, options) => {
    asked.push([entry, options.runtime, options.ecosystemRoot]);
    return { serverInfo: { version: entry.includes('project-mcp') ? '3.3.0' : '1.5.3' } };
  });
  assert.deepEqual(asked, [
    [path.join('/p', 'project-mcp', 'dist/index.js'), false, path.join('/p', 'hela-mcp-ecosystem')],
    [path.join('/p', 'hela-runtime', 'dist/index.js'), true, path.join('/p', 'hela-mcp-ecosystem')],
  ]);
  await assert.rejects(verifyRestored('/p', manifest, async () => { throw new Error('Cannot find module sqlite3'); }), /sqlite3/);
  await assert.rejects(verifyRestored('/p', manifest, async () => ({ serverInfo: { version: '0.0.1' } })), /Restored hela-genome reports 0\.0\.1, expected 3\.3\.0/);
  await verifyRestored('/p', { ...manifest, mode: 'docker-runtime' }, () => assert.fail('docker installs are not probed'));
});

test('an npm that cannot report its version stops the install instead of skipping the policy', t => {
  const empty = scratch(t);
  assert.throws(() => npmMajor({ PATH: empty }, empty), /Cannot read the npm version/);
  assert.equal(Number.isInteger(npmMajor(process.env, empty)), true);
});

test('npm is spawned through a shell on Windows, where npm is a .cmd shim', () => {
  assert.deepEqual(npmInvocation('win32'), { command: 'npm.cmd', shell: true });
  assert.deepEqual(npmInvocation('linux'), { command: 'npm', shell: false });
  assert.deepEqual(npmInvocation('darwin'), { command: 'npm', shell: false });
  assert.deepEqual(npmInvocation(), npmInvocation(process.platform));
});

test('only nucleus on Windows installs without dependency scripts', () => {
  const standard = ['ci', '--no-audit', '--no-fund'];
  assert.deepEqual(cellInstallArguments('hela-nucleus', 'win32'), [...standard, '--ignore-scripts']);
  for (const [id, platform] of [['hela-nucleus', 'linux'], ['hela-nucleus', 'darwin'], ['hela-genome', 'win32'], ['hela-ribosome', 'win32'], ['hela-runtime', 'win32']]) {
    assert.deepEqual(cellInstallArguments(id, platform), standard, `${id} on ${platform}`);
  }
});

test('every platform reviews the lockfile, installs once and builds once', async t => {
  const directory = scratch(t);
  const nativeLock = (...names) => fs.writeFileSync(path.join(directory, 'package-lock.json'), JSON.stringify({
    packages: Object.fromEntries(names.map(name => [`node_modules/${name}`, { hasInstallScript: true }])) }));
  const installOn = async platform => {
    const calls = [];
    await installCell({ id: 'hela-nucleus', spec: { build: 'build', installScripts: ['cpu-features', 'ssh2'] }, directory,
      scripts: { build: 'tsc' }, env: {}, home: directory, platform, log: () => {},
      readNpmMajor: async () => { calls.push(['--version']); return 12; },
      execute: async (args, options) => { assert.equal(options.cwd, directory); assert.ok(options.timeout <= 600_000); calls.push(args); } })
      .catch(error => { calls.push(error.message); });
    return calls;
  };
  nativeLock('cpu-features', 'ssh2');
  assert.deepEqual(await installOn('win32'), [['--version'], ['ci', '--no-audit', '--no-fund', '--ignore-scripts'], ['run', 'build']]);
  assert.deepEqual(await installOn('linux'), [['--version'], ['ci', '--no-audit', '--no-fund'], ['run', 'build']]);
  nativeLock('cpu-features', 'ssh2', 'new-native');
  for (const platform of ['win32', 'linux']) {
    const calls = await installOn(platform);
    assert.equal(calls.length, 1, 'npm is never invoked');
    assert.match(calls[0], /Unreviewed dependency install scripts in hela-nucleus: new-native/);
  }
});
