import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { runSupervised } from './process-supervision.mjs';

const SUPPORTED_PLATFORMS = new Set(['linux', 'darwin', 'win32']);
const SUPPORTED_ARCHITECTURES = new Set(['x64', 'arm64']);
const PROBE_TIMEOUT_MS = 15_000;
const BOOTSTRAP_TIMEOUT_MS = 120_000;
const WORKER = fileURLToPath(new URL('./rtk-bootstrap-worker.mjs', import.meta.url));
export const RTK_RESULT_PREFIX = 'HELA_RTK_RESULT ';

function result(status, { version = null, binaryPath = null, method = null } = {}) {
  return { status, version, path: binaryPath, method };
}

/** A batch file only runs through a shell, and neither the cell nor the installer gives RTK one. */
export function isBatchShim(candidate, platform = process.platform) {
  return platform === 'win32' && /\.(?:cmd|bat)[\s.]*$/i.test(candidate);
}

export function probeVersion(binary, env) {
  if (isBatchShim(binary)) return null;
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
 * Run the cell's bootstrap in its own process, so one deadline covers the import, the
 * download, extraction and every probe, and stopping it leaves nothing running. The
 * worker gets the caller's environment, because RTK's managed directory depends on it,
 * and a private temporary directory that is removed here even if the worker was killed.
 */
async function bootstrapInWorker(module, { env, timeoutMs, onStatus }) {
  let temporary;
  try { temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'hela-rtk-bootstrap-')); }
  catch (error) { return { failure: 'install-failed', message: error.message }; }
  try {
    const worker = await runSupervised(process.execPath, [WORKER, module], { timeout: timeoutMs, maxBuffer: 1024 * 1024,
      env: { ...env, TMPDIR: temporary, TEMP: temporary, TMP: temporary }, stdio: ['ignore', 'pipe', 'inherit'] });
    if (worker.error?.code === 'EINTR') throw worker.error;
    if (worker.error?.code === 'ETIMEDOUT') return { failure: 'deadline', message: `stopped after ${timeoutMs}ms` };
    if (worker.error) return { failure: 'install-failed', message: worker.error.message };
    const line = worker.stdout.split(/\r?\n/).findLast(candidate => candidate.startsWith(RTK_RESULT_PREFIX));
    if (!line) return { failure: 'install-failed', message: `worker ended without a result (exit ${worker.status ?? worker.signal})` };
    return JSON.parse(line.slice(RTK_RESULT_PREFIX.length));
  } finally {
    await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      .catch(error => onStatus(`RTK temporary files remain at ${temporary} (${error.code})`));
  }
}

/**
 * Nucleus bootstraps RTK on the first rewritten command, into a user-local directory
 * (XDG data on POSIX, %LOCALAPPDATA% on Windows), pinned and checksum-verified by the
 * cell itself. Doing it during the install keeps the "prefix commands with rtk" persona
 * honest on a READY installation, and gives doctor a binary to report.
 *
 * The version, checksums and managed directory stay in the pinned cell: the worker imports
 * the installed `build/rtk.js` instead of copying that table into the ecosystem, so a
 * cell pin bump moves the RTK pin with it.
 */
export async function provisionRtk({ directory, enabled = true, env = process.env, timeoutMs = BOOTSTRAP_TIMEOUT_MS, onStatus = () => {} } = {}) {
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
  onStatus(`RTK bootstrap running with a ${Math.round(timeoutMs / 1000)}s limit`);
  const report = await bootstrapInWorker(module, { env, timeoutMs, onStatus });
  if (report.failure) {
    onStatus(`RTK bootstrap ${report.failure === 'install-failed' ? 'failed' : 'unavailable'}: ${report.message}`);
    return result('skipped', { method: report.failure });
  }
  const { binary, managed, existed, version } = report;
  if (!binary) {
    onStatus('RTK bootstrap produced no binary; commands stay unoptimised. Set RTK_INSTALL_DIR or RTK_BIN to provision it manually.');
    return result('skipped', { method: 'install-failed' });
  }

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
