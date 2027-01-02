import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runSupervised, taskkillInvocation, terminateTree, trackStage } from './process-supervision.mjs';
import { runAsync } from './installation.mjs';

const windows = process.platform === 'win32';
const supervisionModule = new URL('./process-supervision.mjs', import.meta.url).href;
const installer = fileURLToPath(new URL('./install.mjs', import.meta.url));

function scratch(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hela supervision-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5 }));
  return directory;
}

// A zombie still answers signal 0 when nothing reaps orphans, as in a container without an init.
function isRunning(pid) {
  try { process.kill(pid, 0); } catch { return false; }
  try { return !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8')); } catch { return process.platform !== 'linux'; }
}

async function until(condition, message, milliseconds = 10_000) {
  const deadline = Date.now() + milliseconds;
  while (!condition()) {
    if (Date.now() > deadline) assert.fail(`Timed out waiting until ${message}`);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

/** A parent whose grandchild ignores SIGTERM and keeps the inherited output pipes open. */
function familyFixture(directory, parentEnding) {
  const pids = path.join(directory, 'pids');
  const grandchild = path.join(directory, 'grandchild.mjs');
  const parent = path.join(directory, 'parent.mjs');
  fs.writeFileSync(grandchild, `import fs from 'node:fs';process.on('SIGTERM',()=>{});
fs.appendFileSync(${JSON.stringify(pids)},process.pid+'\\n');setInterval(()=>{},1000);`);
  fs.writeFileSync(parent, `import fs from 'node:fs';import {spawn} from 'node:child_process';
fs.appendFileSync(${JSON.stringify(pids)},process.pid+'\\n');
spawn(process.execPath,[${JSON.stringify(grandchild)}],{stdio:'inherit'});
const ready=setInterval(()=>{if(fs.readFileSync(${JSON.stringify(pids)},'utf8').trim().split('\\n').length<2)return;
clearInterval(ready);console.log('ready');${parentEnding}},20);`);
  const readPids = () => fs.existsSync(pids) ? fs.readFileSync(pids, 'utf8').trim().split('\n').map(Number) : [];
  return { parent, readPids };
}

test('a timeout settles in bounded time and stops a grandchild holding the output pipe', async t => {
  const directory = scratch(t);
  const { parent, readPids } = familyFixture(directory, 'setInterval(()=>{},1000);');
  const sentinel = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  t.after(() => sentinel.kill('SIGKILL'));
  const started = performance.now();
  const result = await runSupervised(process.execPath, [parent], { timeout: 2000, graceMs: 300, drainMs: 300 });
  assert.equal(result.error.code, 'ETIMEDOUT');
  assert.match(result.stdout, /ready/);
  assert.ok(performance.now() - started < 12_000);
  const pids = readPids();
  assert.equal(pids.length, 2);
  await until(() => !pids.some(isRunning), 'the process tree is gone');
  assert.equal(isRunning(sentinel.pid), true, 'an unrelated process survives');
  fs.rmSync(directory, { recursive: true, maxRetries: 5 });
});

test('a failed parent does not leave its group behind, and a successful one settles without waiting for it', { skip: windows }, async t => {
  for (const [ending, status, survives] of [['process.exit(3);', 3, false], ['process.exit(0);', 0, true]]) {
    const { parent, readPids } = familyFixture(scratch(t), ending);
    const started = performance.now();
    const result = await runSupervised(process.execPath, [parent], { timeout: 20_000, graceMs: 300, drainMs: 300 });
    assert.equal(result.status, status);
    assert.ok(performance.now() - started < 10_000, 'an inherited pipe does not delay settlement');
    const grandchild = readPids().at(-1);
    try {
      if (survives) assert.equal(isRunning(grandchild), true, 'deliberate background work is left alone');
      else await until(() => !isRunning(grandchild), 'the surviving descendant is gone');
    } finally { if (survives) process.kill(grandchild, 'SIGKILL'); }
  }
});

test('results keep the spawnSync shape and runAsync keeps the run() errors', async () => {
  const node = (code, options) => runSupervised(process.execPath, ['-e', code], options);
  const success = await node('console.log("out");console.error("err")');
  assert.deepEqual([success.status, success.signal, success.error, success.stdout.trim(), success.stderr.trim()], [0, null, undefined, 'out', 'err']);
  assert.equal((await runSupervised('hela-command-that-does-not-exist', [])).error.code, 'ENOENT');
  assert.equal((await node('process.stdout.write("x".repeat(5000));setInterval(()=>{},1000)', { maxBuffer: 1000 })).error.code, 'ENOBUFS');
  assert.equal(await runAsync(process.execPath, ['-e', 'console.log(" trimmed ")']), 'trimmed');
  await assert.rejects(runAsync(process.execPath, ['-e', 'console.error("https://user:pass@proxy.internal");process.exit(4)']), error => {
    assert.match(error.message, /failed \(exit 4\)\nhttps:\/\/\*\*\*@proxy\.internal/);
    return true;
  });
  await assert.rejects(runAsync(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { timeout: 200 }), /failed: ETIMEDOUT/);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) assert.equal(process.listenerCount(signal), 0, `${signal} handlers are removed`);
});

test('an interrupt stops the tree and returns control to the caller', { skip: windows }, async t => {
  const directory = scratch(t);
  const { parent, readPids } = familyFixture(directory, 'setInterval(()=>{},1000);');
  const caller = path.join(directory, 'caller.mjs');
  fs.writeFileSync(caller, `import {runSupervised} from ${JSON.stringify(supervisionModule)};
const result=await runSupervised(process.execPath,[${JSON.stringify(parent)}],{graceMs:300,drainMs:300});console.log('settled '+result.error.code);`);
  const child = spawn(process.execPath, [caller], { stdio: ['ignore', 'pipe', 'inherit'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  await until(() => readPids().length === 2, 'the grandchild started');
  child.kill('SIGINT');
  const [code] = await once(child, 'close');
  assert.equal(code, 0);
  assert.match(output, /settled EINTR/);
  await until(() => !readPids().some(isRunning), 'the process tree is gone');
});

test('an interrupted installation stops Git, removes the partial clone and releases its lock', { skip: windows }, async t => {
  const directory = scratch(t);
  const prefix = path.join(directory, 'prefix');
  const pidFile = path.join(directory, 'git-pid');
  fs.writeFileSync(path.join(directory, 'git'), `#!/bin/sh
for target; do :; done
mkdir -p "$target/.git"
echo $$ > '${pidFile}'
exec sleep 60
`, { mode: 0o700 });
  const child = spawn(process.execPath, [installer, '--profile', 'minimal', '--prefix', prefix, '--non-interactive'], {
    env: { ...process.env, PATH: `${directory}${path.delimiter}${process.env.PATH}` }, stdio: ['ignore', 'ignore', 'pipe'] });
  let log = '';
  child.stderr.on('data', chunk => { log += chunk; });
  await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim(), 'the clone started');
  child.kill('SIGTERM');
  const [code] = await once(child, 'close');
  assert.equal(code, 1, log);
  assert.match(log, /hela-mitosis git clone: started/);
  assert.match(log, /hela-mitosis git clone: failed after \d+\.\ds/);
  assert.equal(isRunning(Number(fs.readFileSync(pidFile, 'utf8'))), false);
  assert.equal(fs.existsSync(path.join(prefix, '.hela-install.lock')), false);
  assert.equal(fs.existsSync(path.join(prefix, 'chaining-mcp')), false);
});

/** A Windows child and taskkill double; `outcome` decides what taskkill does. */
function windowsDouble(outcome) {
  const calls = [];
  const child = Object.assign(new EventEmitter(), { pid: 4242, exitCode: null, signalCode: null });
  const exit = () => { child.exitCode = 1; child.emit('exit', 1, null); };
  child.kill = signal => { calls.push(['child.kill', signal]); exit(); return true; };
  const spawnProcess = (command, args) => {
    calls.push([command, ...args]);
    const killer = Object.assign(new EventEmitter(), { kill: () => { calls.push(['taskkill stopped']); return true; } });
    if (outcome === 'throws') throw new Error('EPERM');
    setImmediate(() => {
      if (outcome === 'succeeds') { killer.emit('exit', 0); exit(); }
      if (outcome === 'fails') killer.emit('exit', 1);
      if (outcome === 'missing') killer.emit('error', new Error('ENOENT'));
    });
    return killer;
  };
  return { calls, child, options: { platform: 'win32', spawnProcess, graceMs: 50, treeKillTimeoutMs: 50 } };
}

test('Windows cleanup kills the tree by PID first and falls back to the direct child', async () => {
  const { command, args } = taskkillInvocation(4242);
  const succeeded = windowsDouble('succeeds');
  await terminateTree(succeeded.child, succeeded.options);
  assert.deepEqual(succeeded.calls, [[command, ...args]], 'no direct kill precedes or follows a successful taskkill');
  for (const outcome of ['fails', 'missing', 'throws']) {
    const { calls, child, options } = windowsDouble(outcome);
    await terminateTree(child, options);
    assert.deepEqual(calls, [[command, ...args], ['child.kill', 'SIGKILL']], outcome);
  }
  const hung = windowsDouble('hangs');
  await terminateTree(hung.child, hung.options);
  assert.deepEqual(hung.calls, [[command, ...args], ['taskkill stopped'], ['child.kill', 'SIGKILL']]);
  const exited = windowsDouble('succeeds');
  exited.child.exitCode = 0;
  await terminateTree(exited.child, exited.options);
  assert.deepEqual(exited.calls, [], 'an exited PID may already belong to another process');
});

test('taskkill is addressed by absolute path and never by image name', () => {
  assert.deepEqual(taskkillInvocation(7, { SystemRoot: 'D:\\WINNT' }),
    { command: 'D:\\WINNT\\System32\\taskkill.exe', args: ['/PID', '7', '/T', '/F'] });
  for (const env of [{}, { SystemRoot: 'relative' }]) assert.equal(taskkillInvocation(7, env).command, 'C:\\Windows\\System32\\taskkill.exe');
});

test('stages report start, heartbeat, elapsed time and failure', async () => {
  const lines = [];
  const options = { log: line => lines.push(line), heartbeatMs: 20 };
  assert.equal(await trackStage('slow', () => new Promise(resolve => setTimeout(() => resolve('value'), 70)), options), 'value');
  assert.equal(lines[0], 'slow: started');
  assert.match(lines[1], /^slow: still running after \d+\.\ds$/);
  assert.match(lines.at(-1), /^slow: finished in \d+\.\ds$/);
  await assert.rejects(trackStage('broken', () => { throw new Error('boom'); }, options), /boom/);
  assert.match(lines.at(-1), /^broken: failed after \d+\.\ds$/);
});
