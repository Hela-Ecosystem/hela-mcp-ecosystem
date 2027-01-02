import path from 'node:path';
import { spawn } from 'node:child_process';

const INTERRUPT_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const GROUP_POLL_MS = 25;

function settlesWithin(promise, milliseconds) {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), milliseconds);
    promise.then(() => { clearTimeout(timer); resolve(true); });
  });
}

function hasExited(child) { return child.exitCode !== null || child.signalCode !== null; }

function exitOf(child) {
  return hasExited(child) ? Promise.resolve() : new Promise(resolve => child.once('exit', resolve));
}

/** Resolve taskkill from the system directory so a PATH entry can never stand in for it. */
export function taskkillInvocation(pid, env = process.env) {
  const configured = env.SystemRoot ?? env.SYSTEMROOT ?? '';
  const systemRoot = /^[A-Za-z]:\\/.test(configured) ? configured : 'C:\\Windows';
  return { command: path.win32.join(systemRoot, 'System32', 'taskkill.exe'), args: ['/PID', String(pid), '/T', '/F'] };
}

async function taskkill(pid, { spawnProcess, timeoutMs }) {
  const { command, args } = taskkillInvocation(pid);
  let killer;
  try { killer = spawnProcess(command, args, { stdio: 'ignore', windowsHide: true }); } catch { return false; }
  const succeeded = new Promise(resolve => {
    killer.once('error', () => resolve(false));
    killer.once('exit', code => resolve(code === 0));
  });
  if (await settlesWithin(succeeded, timeoutMs)) return succeeded;
  killer.kill('SIGKILL');
  killer.unref?.();
  return false;
}

// EPERM counts as gone: macOS reports it for a group of zombies, and a process owned by
// another user cannot be signalled from here anyway.
function signalGroup(pid, signal) {
  try { process.kill(-pid, signal); return true; }
  catch (error) { if (['ESRCH', 'EPERM'].includes(error.code)) return false; throw error; }
}

async function groupGoneWithin(pid, milliseconds) {
  const deadline = Date.now() + milliseconds;
  while (signalGroup(pid, 0)) {
    if (Date.now() >= deadline) return false;
    await new Promise(resolve => setTimeout(resolve, GROUP_POLL_MS));
  }
  return true;
}

/**
 * Stop a child and its descendants in bounded time.
 *
 * POSIX children must have been spawned with `detached: true`: their process group gets
 * SIGTERM, then SIGKILL. Windows has no groups, so taskkill walks the tree from the
 * still-living child; it runs before any direct kill, because the tree is unreachable
 * once its root is gone. An exited Windows root is left alone: its PID may be reused.
 */
export async function terminateTree(child, { platform = process.platform, spawnProcess = spawn, graceMs = 3000, treeKillTimeoutMs = 5000 } = {}) {
  if (!child.pid) return;
  if (platform === 'win32') {
    if (hasExited(child)) return;
    const exited = exitOf(child);
    const killed = await taskkill(child.pid, { spawnProcess, timeoutMs: treeKillTimeoutMs });
    if (killed && await settlesWithin(exited, graceMs)) return;
    if (!hasExited(child)) child.kill('SIGKILL');
    await settlesWithin(exited, graceMs);
    return;
  }
  const exited = exitOf(child);
  if (signalGroup(child.pid, 'SIGTERM') && !await groupGoneWithin(child.pid, graceMs)) signalGroup(child.pid, 'SIGKILL');
  await settlesWithin(exited, graceMs);
}

/** Close the parent's pipe ends, so a descendant holding the other end cannot keep Node alive. */
export function releaseChild(child) {
  for (const stream of [child.stdin, child.stdout, child.stderr]) stream?.destroy();
  child.unref?.();
}

/**
 * Asynchronous counterpart of spawnSync with the same result shape. It settles after the
 * deadline, an interrupt or the child's exit even when descendants still hold its pipes.
 */
export async function runSupervised(command, args, { timeout = 600_000, maxBuffer = 16 * 1024 * 1024, graceMs = 3000, drainMs = 1000,
  treeKillTimeoutMs = 5000, platform = process.platform, spawnProcess = spawn, stdio = ['ignore', 'pipe', 'pipe'], ...options } = {}) {
  const captured = { stdout: [], stderr: [] };
  const result = outcome => ({ status: null, signal: null, ...outcome,
    stdout: Buffer.concat(captured.stdout).toString('utf8'), stderr: Buffer.concat(captured.stderr).toString('utf8') });
  let child;
  try { child = spawnProcess(command, args, { windowsHide: true, ...options, stdio, detached: platform !== 'win32' }); }
  catch (error) { return result({ error }); }

  let settle;
  const settled = new Promise(resolve => { settle = resolve; });
  const abort = (code, message) => settle({ error: Object.assign(new Error(message), { code }) });
  const closed = new Promise(resolve => child.once('close', resolve));
  child.once('error', error => settle({ error }));
  child.once('exit', (status, signal) => settle({ status, signal }));
  for (const name of ['stdout', 'stderr']) {
    let size = 0;
    child[name]?.on('data', chunk => {
      size += chunk.length;
      if (size > maxBuffer) abort('ENOBUFS', `${name} exceeded ${maxBuffer} bytes`);
      else captured[name].push(chunk);
    });
  }
  const timer = setTimeout(() => abort('ETIMEDOUT', `timed out after ${timeout}ms`), timeout);
  const onInterrupt = signal => abort('EINTR', `interrupted by ${signal}`);
  for (const signal of INTERRUPT_SIGNALS) process.on(signal, onInterrupt);
  try {
    const outcome = await settled;
    clearTimeout(timer);
    if (child.pid) {
      if (outcome.status !== 0) await terminateTree(child, { platform, spawnProcess, graceMs, treeKillTimeoutMs });
      await settlesWithin(closed, drainMs);
    }
    return result(outcome);
  } finally {
    clearTimeout(timer);
    for (const signal of INTERRUPT_SIGNALS) process.removeListener(signal, onInterrupt);
    releaseChild(child);
  }
}

/** Log when a stage starts, that it is still running, and how long it took. */
export async function trackStage(name, operation, { log, heartbeatMs = 30_000 }) {
  const started = performance.now();
  const elapsed = () => `${((performance.now() - started) / 1000).toFixed(1)}s`;
  log(`${name}: started`);
  const heartbeat = setInterval(() => log(`${name}: still running after ${elapsed()}`), heartbeatMs);
  try {
    const value = await operation();
    log(`${name}: finished in ${elapsed()}`);
    return value;
  } catch (error) {
    log(`${name}: failed after ${elapsed()}`);
    throw error;
  } finally { clearInterval(heartbeat); }
}
