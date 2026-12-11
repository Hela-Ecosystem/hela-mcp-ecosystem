import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const SUPPORTED_PLATFORMS = new Set(['linux', 'darwin', 'win32']);
const SUPPORTED_ARCHITECTURES = new Set(['x64', 'arm64']);
const PROBE_TIMEOUT_MS = 15_000;

function result(status, { version = null, binaryPath = null, method = null } = {}) {
  return { status, version, path: binaryPath, method };
}

function probeVersion(binary, env) {
  const probe = spawnSync(binary, ['--version'], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'],
    timeout: PROBE_TIMEOUT_MS, maxBuffer: 64 * 1024 });
  if (probe.error || probe.status !== 0) return null;
  const match = `${probe.stdout ?? ''} ${probe.stderr ?? ''}`.match(/(\d+\.\d+\.\d+)/);
  return match ? match[1] : 'unknown';
}

/** Probe the recorded binary, then RTK_BIN, then PATH, the way the cell resolves it. */
export function inspectRtk(recorded = null, env = process.env) {
  const candidates = [recorded?.path, env.RTK_BIN, 'rtk'].filter(candidate => typeof candidate === 'string' && candidate.length > 0);
  for (const candidate of [...new Set(candidates)]) {
    const version = probeVersion(candidate, env);
    if (version) return { ready: true, version, path: candidate };
  }
  return { ready: false, version: null, path: recorded?.path ?? null };
}

/**
 * Nucleus bootstraps RTK on the first rewritten command, into a user-local directory
 * (XDG data on POSIX, %LOCALAPPDATA% on Windows), pinned and checksum-verified by the
 * cell itself. Doing it during the install keeps the "prefix commands with rtk" persona
 * honest on a READY installation, and gives doctor a binary to report.
 *
 * The version, checksums and managed directory stay in the pinned cell: this imports
 * the installed `build/rtk.js` instead of copying that table into the ecosystem, so a
 * cell pin bump moves the RTK pin with it.
 */
export async function provisionRtk({ directory, enabled = true, env = process.env, onStatus = () => {} } = {}) {
  if (!enabled) return result('skipped', { method: 'flag' });
  if (env.CI && env.HELA_RTK_INSTALL !== '1') return result('skipped', { method: 'ci' });
  if (!SUPPORTED_PLATFORMS.has(process.platform) || !SUPPORTED_ARCHITECTURES.has(process.arch)) {
    onStatus(`RTK bootstrap is unavailable on ${process.platform}/${process.arch}`);
    return result('unsupported', { method: 'platform' });
  }

  const module = path.join(directory, 'build', 'rtk.js');
  if (!fs.existsSync(module)) {
    onStatus(`RTK bootstrap unavailable: the Nucleus build does not expose ${module}`);
    return result('skipped', { method: 'build' });
  }
  let cell;
  try {
    cell = await import(pathToFileURL(module).href);
  } catch (error) {
    onStatus(`RTK bootstrap unavailable: ${error instanceof Error ? error.message : String(error)}`);
    return result('skipped', { method: 'build' });
  }
  if (typeof cell.getRtkBinary !== 'function') {
    onStatus('RTK bootstrap unavailable: this Nucleus build does not export getRtkBinary');
    return result('skipped', { method: 'cell' });
  }

  const managed = typeof cell.getManagedRtkPath === 'function' ? cell.getManagedRtkPath() : null;
  const existed = Boolean(managed && fs.existsSync(managed));
  let binary = null;
  try {
    binary = await cell.getRtkBinary();
  } catch (error) {
    onStatus(`RTK bootstrap failed: ${error instanceof Error ? error.message : String(error)}`);
    return result('skipped', { method: 'install-failed' });
  }
  if (!binary) {
    onStatus('RTK bootstrap produced no binary; commands stay unoptimised. Set RTK_INSTALL_DIR or RTK_BIN to provision it manually.');
    return result('skipped', { method: 'install-failed' });
  }

  const version = probeVersion(binary, env);
  const managedBinary = Boolean(managed && path.resolve(binary) === path.resolve(managed));
  if (!version) {
    onStatus(`RTK binary at ${binary} did not answer --version`);
    return result('incompatible', { binaryPath: binary, method: managedBinary ? 'managed' : 'path' });
  }
  const method = managedBinary ? 'managed' : 'path';
  const status = managedBinary && !existed ? 'installed' : 'present';
  onStatus(`RTK ${version} ${status === 'installed' ? 'installed' : 'found'} at ${binary}`);
  return result(status, { version, binaryPath: binary, method });
}
