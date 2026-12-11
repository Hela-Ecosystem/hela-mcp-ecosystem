import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cellNpmEnvironment, installScriptsFromLock, npmInvocation, npmMajor, unreviewedInstallScripts, validInstallScripts } from './install-scripts.mjs';
import { verifyRestored } from './update-controller.mjs';

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hela-install-scripts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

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
