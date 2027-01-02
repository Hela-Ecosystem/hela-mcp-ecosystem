import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { probeHttpEndpoint } from './http-probe.mjs';
import { releaseChild, terminateTree } from './process-supervision.mjs';

function removeProbeRoot(root) {
  return fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** timeoutMs bounds each request; discoveryTimeoutMs bounds spawn through tools/list, on either transport. */
export async function probeMcp(entry, { ecosystemRoot, profile = 'minimal', runtime = false, namespaced = false, featureFlags = {}, phenotypeStitchCatalog = false, timeoutMs = 20000, discoveryTimeoutMs = timeoutMs * 1.5, removeRoot = removeProbeRoot, calls = [], prepareWorkspace, launch, transport = 'stdio', launchForPort, httpHost = '127.0.0.1' } = {}) {
  if (!['stdio', 'http'].includes(transport) || transport === 'http' && (!runtime || calls.length)) throw new Error('HTTP isolated probes require a runtime and discovery-only calls');
  if (typeof phenotypeStitchCatalog !== 'boolean' || (phenotypeStitchCatalog && (runtime || calls.length))) throw new Error('Phenotype catalog override is discovery-only');
  for (const [key, value] of Object.entries(featureFlags)) {
    if (!/^[A-Z][A-Z0-9_]*_ENABLED$/.test(key) || typeof value !== 'boolean') throw new Error('Invalid probe feature flag');
  }
  // Match the child's physical cwd even when TMPDIR is a symlink (e.g. macOS).
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'hela-mcp-probe-'));
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(workspace);
  prepareWorkspace?.(workspace);
  const env = Object.fromEntries(['PATH', 'LANG', 'LC_ALL', 'TMPDIR', 'SystemRoot', 'SYSTEMROOT']
    .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
  Object.assign(env, {
    HOME: root, USERPROFILE: root, XDG_DATA_HOME: path.join(root, 'data'),
    XDG_CONFIG_HOME: path.join(root, 'config'), XDG_CACHE_HOME: path.join(root, 'cache'),
    NODE_ENV: 'test', GUARDIAN_PROJECT_ROOT: workspace, GUARDIAN_CENTRAL_DB: path.join(root, 'central.db'),
    MEMORY_FILE_PATH: path.join(root, 'memory.json'), CHAINING_LLM_ENABLED: 'false',
    MITOSIS_AGENT_ENABLED: 'false', AGENT_ESCALATION_ENABLED: 'false',
    AWESOME_COPILOT_ENABLED: 'true', RELIABILITY_MONITORING_ENABLED: 'false',
    HELA_PROFILE: profile, HELA_BROWSER_ALLOW_EVAL: 'false', HELA_ALLOWED_ROOTS: workspace,
    HELA_NAMESPACE_TOOLS: namespaced ? '1' : '0',
  });
  if (ecosystemRoot) env.HELA_ECOSYSTEM_ROOT = ecosystemRoot;
  for (const [key, value] of Object.entries(featureFlags)) env[key] = String(value);
  // The canonical catalog documents optional Stitch schemas, even on a headless
  // build host without the CLI. This override is never used for tool calls.
  if (phenotypeStitchCatalog) env.HELA_PHENOTYPE_STITCH = '1';
  const started = performance.now();
  if (launch && (typeof launch.command !== 'string' || !Array.isArray(launch.args) || !launch.args.every(arg => typeof arg === 'string'))) throw new Error('Invalid probe launcher');
  let port;
  if (transport === 'http') {
    port = await new Promise((resolve, reject) => {
      const socket = net.createServer();socket.on('error', reject);
      socket.listen(0, '127.0.0.1', () => { const selected = socket.address().port;socket.close(error => error ? reject(error) : resolve(selected)); });
    });
    if (launchForPort) launch = launchForPort(port);
  }
  const args = launch?.args ?? [path.resolve(entry)];
  // Local verification probes bind loopback and run without auth; runtime 1.6+ requires
  // bearer tokens otherwise. Older runtimes ignore the extra flags. An ephemeral admin
  // port keeps probes from colliding with a live runtime holding 8091.
  const loopbackProbe = ['127.0.0.1', 'localhost', '::1'].includes(httpHost);
  const transportArgs = transport === 'http'
    ? ['--transport', 'http', '--host', httpHost, '--port', String(port), '--no-auth',
      ...(loopbackProbe ? [] : ['--allow-insecure-no-auth']), '--admin-port', '0']
    : [];
  const child = spawn(launch?.command ?? process.execPath, [...args, ...transportArgs], {
    cwd: workspace, env, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  let nextId = 0;
  let buffer = '';
  let bootOutput = '';
  let failure;
  const booted = new Set();
  const rejectPending = error => {
    failure = error;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  child.on('error', error => rejectPending(new Error(`MCP spawn failed (${error.code || 'process error'})`)));
  child.on('exit', (code, signal) => rejectPending(new Error(`MCP exited before verification (${code ?? signal})`)));
  child.stdin.on('error', () => rejectPending(new Error('MCP input closed')));
  child.stderr.on('data', chunk => {
    bootOutput = (bootOutput + chunk.toString()).slice(-8192);
    for (const match of bootOutput.matchAll(/\[hela-runtime\] booted (hela-[a-z-]+)/g)) booted.add(match[1]);
  });
  child.stdout.on('data', chunk => {
    buffer += chunk.toString();
    if (buffer.length > 8 * 1024 * 1024) return rejectPending(new Error('MCP response exceeded limit'));
    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      const request = pending.get(message.id);
      if (!request) continue;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(`MCP request failed (${message.error.code ?? 'unknown code'})`));
      else request.resolve(message.result);
    }
  });
  function request(method, params) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      pending.set(id, {
        resolve: result => { clearTimeout(timer); resolve(result); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  const discovery = new AbortController();
  const discoveryTimer = setTimeout(() => {
    const error = new Error(`MCP discovery timed out after ${discoveryTimeoutMs}ms`);
    rejectPending(error);
    discovery.abort(error);
  }, discoveryTimeoutMs);
  let probeError;
  try {
    if (transport === 'http') {
      const deadline = Date.now() + timeoutMs;
      let listening = false;
      while (Date.now() < deadline && !failure) {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(500) });
          await response.body?.cancel();
          if (response.ok) { listening = true; break; }
        } catch {}
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      if (!listening) throw new Error(failure?.message || 'Private HTTP runtime did not become ready');
      const result = await probeHttpEndpoint(`http://127.0.0.1:${port}/mcp`, { timeoutMs, signal: discovery.signal });
      return { ...result, discoveryMs: performance.now() - started, discoveryBootedCells: [...booted].sort(), bootedCells: [...booted].sort(), calls: [], isolated: true };
    }
    const initialized = await request('initialize', {
      protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'hela-isolated-probe', version: '1.0.0' },
    });
    if (!initialized?.serverInfo?.version || !initialized.capabilities) throw new Error('Invalid MCP initialize response');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const result = await request('tools/list', {});
    if (!Array.isArray(result?.tools) || !result.tools.length) throw new Error('MCP tools/list returned no tools');
    const names = new Set();
    for (const tool of result.tools) {
      if (typeof tool.name !== 'string' || !tool.inputSchema || names.has(tool.name)) throw new Error('Invalid or duplicate MCP tool schema');
      names.add(tool.name);
    }
    clearTimeout(discoveryTimer);
    const discoveryMs = performance.now() - started;
    const discoveryBootedCells = [...booted].sort();
    const responses = [];
    for (const call of calls) {
      if (!names.has(call.name)) throw new Error(`Verification tool unavailable: ${call.name}`);
      const args = typeof call.arguments === 'function' ? call.arguments(workspace) : call.arguments || {};
      const callStarted = performance.now();
      const response = await request('tools/call', { name: call.name, arguments: args });
      const durationMs = performance.now() - callStarted;
      if (response?.isError) throw new Error(`Verification tool failed: ${call.name}`);
      for (const block of response?.content || []) {
        if (block.type !== 'text') continue;
        let payload;
        try { payload = JSON.parse(block.text); } catch { continue; }
        if (payload?.success === false || payload?.error) throw new Error(`Verification tool failed: ${call.name}`);
      }
      responses.push({ name: call.name, result: JSON.parse(JSON.stringify(response).replaceAll(root, '<sandbox>')), durationMs });
    }
    return { serverInfo: initialized.serverInfo, tools: result.tools, calls: responses, discoveryMs, discoveryBootedCells, bootedCells: [...booted].sort(), isolated: true };
  } catch (error) {
    probeError = error;
    if (process.env.HELA_PROBE_DEBUG === '1') console.error(bootOutput.replaceAll(root, '<sandbox>').slice(-6000));
    throw error;
  } finally {
    clearTimeout(discoveryTimer);
    rejectPending(new Error('MCP verification complete'));
    try {
      await terminateTree(child);
      releaseChild(child);
      await removeRoot(root);
    } catch (cleanupError) {
      // A locked temporary file must not replace the probe's own verdict.
      const detail = `probe cleanup incomplete at ${root}: ${cleanupError.message}`;
      if (probeError) probeError.message += ` (${detail})`;
      else console.error(`[hela-probe] ${detail}`);
    }
  }
}
