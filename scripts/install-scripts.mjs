import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const packageName = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

// npm on Windows is a .cmd shim, and Node refuses to spawn .cmd without a shell
// (EINVAL since 18.20.2/20.12.2), so every npm call site goes through this mapping.
export function npmInvocation(platform = process.platform) {
  return platform === 'win32' ? { command: 'npm.cmd', shell: true } : { command: 'npm', shell: false };
}

export const npmCommand = npmInvocation().command;

export function validInstallScripts(list) {
  return Array.isArray(list) && list.every(name => typeof name === 'string' && name.length <= 214 && packageName.test(name));
}

export function installScriptsFromLock(lock) {
  const names = new Set();
  for (const [key, entry] of Object.entries(lock?.packages ?? {})) {
    const at = key.lastIndexOf('node_modules/');
    if (at < 0 || !entry?.hasInstallScript) continue;
    names.add(typeof entry.name === 'string' && entry.name ? entry.name : key.slice(at + 'node_modules/'.length));
  }
  return [...names].sort();
}

export function lockfileInstallScripts(directory) {
  return installScriptsFromLock(JSON.parse(fs.readFileSync(path.join(directory, 'package-lock.json'), 'utf8')));
}

export function unreviewedInstallScripts(directory, reviewed) {
  const allowed = new Set(reviewed ?? []);
  return lockfileInstallScripts(directory).filter(name => !allowed.has(name));
}

export const npmShell = npmInvocation().shell;

/**
 * Nucleus's only reviewed install scripts compile optional ssh2 accelerators, and on Windows
 * they search for Visual Studio with no timeout. ssh2 falls back to JavaScript without them.
 * The reviewed-script gate still applies, and every other cell and platform runs its scripts.
 */
export function cellInstallArguments(id, platform = process.platform) {
  const args = ['ci', '--no-audit', '--no-fund'];
  return platform === 'win32' && id === 'hela-nucleus' ? [...args, '--ignore-scripts'] : args;
}

export function parseNpmMajor(output) {
  const major = Number.parseInt(String(output ?? '').trim().split('.')[0], 10);
  return Number.isInteger(major) ? major : null;
}

export function npmMajor(env, cwd) {
  const result = spawnSync(npmCommand, ['--version'], { cwd, env, encoding: 'utf8', timeout: 60000, shell: npmShell });
  const major = parseNpmMajor(result.stdout);
  if (result.error || result.status !== 0 || major === null) {
    throw new Error(`Cannot read the npm version: ${result.error?.message ?? (result.stderr?.trim() || `exit ${result.status}`)}`);
  }
  return major;
}

export function cellNpmEnvironment(baseEnv, { id, home, allowScripts, withoutModel = false, major }) {
  if (!Number.isInteger(major)) throw new Error(`npm major version required: ${id}`);
  if (!validInstallScripts(allowScripts)) throw new Error(`Invalid install-script allow-list: ${id}`);
  const env = { ...baseEnv };
  if (withoutModel && id === 'hela-mitosis') env.npm_config_ignore_scripts = 'true';
  const glibc = process.report?.getReport().header.glibcVersionRuntime?.split('.').map(Number);
  if (id === 'hela-genome' && glibc && (glibc[0] < 2 || glibc[0] === 2 && glibc[1] < 38)) {
    env.npm_config_build_from_source = 'true';
    const nodeRoot = path.resolve(path.dirname(process.execPath), '..');
    if (fs.existsSync(path.join(nodeRoot, 'include/node/node.h'))) env.npm_config_nodedir = nodeRoot;
  }
  if (major >= 12) {
    const userconfig = path.join(home, `npmrc-${id}`);
    const lines = ['strict-allow-scripts=true'];
    if (allowScripts.length) lines.push(`allow-scripts=${allowScripts.join(',')}`);
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    fs.writeFileSync(userconfig, `${lines.join('\n')}\n`, { mode: 0o600 });
    env.npm_config_userconfig = userconfig;
  }
  return env;
}
