import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { binaryOnPath, clientConfigTarget } from './clients.mjs';
import { createFile } from './private-files.mjs';

/**
 * Opt-in persistent registration for every host client that has a config.
 *
 * HeLa never text-edits a harness config itself. Two strategies:
 *  - native CLI writers (hermes, openclaw, claude, codex) own the file; HeLa invokes them,
 *    backs the config up first, and verifies the entry by reading it back;
 *  - strict-JSON clients without a CLI (cursor, gemini, antigravity, opencode, kilo, zed)
 *    get a parse-checked merge that preserves unrelated keys and refuses commented JSONC
 *    files (those fall back to the printed fragment).
 *
 * Only the single managed runtime entry is registered. Provider keys stay in the harness
 * environment or the vault, so nothing secret ever reaches argv.
 *
 * Live findings baked in: `hermes config set mcp_servers.<name> '<json>'` stores the
 * payload as a YAML string (unusable), so Hermes uses `hermes mcp add` with its prompts
 * answered on stdin; and `hermes mcp add --url` asks "require authentication? [Y/n]"
 * whose yes-default turns our piped input into a bearer token, so HTTP answers "n".
 */
const NAME = 'hela-runtime';

function invoke(command, args, env, timeout, input = '') {
  return spawnSync(command, args, { encoding: 'utf8', env, input, stdio: ['pipe', 'pipe', 'pipe'],
    timeout, maxBuffer: 4 * 1024 * 1024 });
}

const CLI_WRITERS = {
  hermes: entry => entry.url
    ? { args: ['mcp', 'add', NAME, '--url', entry.url], input: 'n\ny\ny\n' }
    : { args: ['mcp', 'add', NAME, '--command', entry.command, '--args', ...entry.args], input: 'y\ny\ny\n' },
  openclaw: entry => ({ args: ['mcp', 'set', NAME, JSON.stringify(entry)], input: '' }),
  claude: entry => entry.url
    ? { args: ['mcp', 'add', '-s', 'user', '--transport', 'http', NAME, entry.url], input: '' }
    : { args: ['mcp', 'add', '-s', 'user', NAME, '--', entry.command, ...entry.args], input: '' },
  codex: entry => entry.url
    ? { args: ['mcp', 'add', NAME, '--url', entry.url], input: '' }
    : { args: ['mcp', 'add', NAME, '--', entry.command, ...entry.args], input: '' },
};

const CLI_READS = {
  hermes: [['mcp', 'get', NAME], ['config', 'get', `mcp_servers.${NAME}`]],
  openclaw: [['mcp', 'show', NAME], ['mcp', 'list']],
  claude: [['mcp', 'get', NAME], ['mcp', 'list']],
  codex: [['mcp', 'get', NAME], ['mcp', 'list']],
};

/** The entry shape each client stores; CLI writers receive the plain stdio/url entry. */
function shapeForFile(client, entry) {
  if (client === 'opencode' || client === 'kilo') {
    return entry.url
      ? { type: 'remote', url: entry.url, enabled: true }
      : { type: 'local', enabled: true, command: [entry.command, ...entry.args] };
  }
  if (client === 'openclaw') return entry.url ? { url: entry.url, transport: 'streamable-http' } : entry;
  if (entry.url) return { url: entry.url };
  return { command: entry.command, args: entry.args };
}

function jsonContainer(document, client) {
  if (client === 'openclaw') {
    document.mcp ??= {};
    document.mcp.servers ??= {};
    return document.mcp.servers;
  }
  const key = client === 'zed' ? 'context_servers' : client === 'opencode' || client === 'kilo' ? 'mcp' : 'mcpServers';
  document[key] ??= {};
  return document[key];
}

function backupConfig(file, timestamp) {
  if (!fs.existsSync(file)) return { backup: null, existed: false };
  const backup = `${file}.hela-${timestamp}-${crypto.randomBytes(4).toString('hex')}.bak`;
  createFile(backup, fs.readFileSync(file));
  return { backup, existed: true };
}

function mergeJsonClient(client, target, entry, timestamp) {
  const shape = shapeForFile(client, entry);
  let document = {};
  const { backup, existed } = backupConfig(target.path, timestamp);
  if (existed) {
    try {
      document = JSON.parse(fs.readFileSync(target.path, 'utf8'));
    } catch {
      return { status: 'skipped', detail: `${target.path} is not plain JSON (comments or JSON5?); merge the fragment instead`, backup };
    }
    if (!document || typeof document !== 'object' || Array.isArray(document)) {
      return { status: 'skipped', detail: `${target.path} is not a JSON object; merge the fragment instead`, backup };
    }
  }
  jsonContainer(document, client)[NAME] = shape;
  fs.mkdirSync(path.dirname(target.path), { recursive: true });
  const temporary = `${target.path}.${process.pid}.tmp`;
  createFile(temporary, JSON.stringify(document, null, 2) + '\n');
  fs.renameSync(temporary, target.path);
  const readBack = JSON.parse(fs.readFileSync(target.path, 'utf8'));
  const stored = jsonContainer(readBack, client)[NAME];
  const marker = entry.command ?? entry.url;
  if (stored && JSON.stringify(stored).includes(marker)) {
    return { status: 'registered', detail: `${target.path} (${target.keyPath}.${NAME})`, backup };
  }
  return { status: 'unverified', detail: `wrote ${target.path}, but read-back did not contain the ${entry.url ? 'URL' : 'launcher'}`, backup };
}

export function harnessEntry(manifest) {
  if (manifest.transport === 'http') return { url: `http://127.0.0.1:${manifest.port ?? 8080}/mcp`, transport: 'streamable-http' };
  return { command: manifest.node || process.execPath,
    args: [path.join(manifest.ecosystemRoot, 'scripts', 'launch.mjs'), NAME] };
}

/**
 * @returns {{status: 'registered'|'unverified'|'failed'|'skipped', detail: string, entry?: object, backup?: string|null}}
 */
export function registerClient({ client, manifest, env = process.env, platform = process.platform, onStatus = () => {} }) {
  const target = clientConfigTarget(client, env, platform);
  if (!target) return { status: 'skipped', detail: `no persistent registration for --client ${client}` };
  const entry = harnessEntry(manifest);
  const timestamp = Date.now();
  const marker = entry.command ?? entry.url;
  const fileWriter = target.format === 'json' && target.shape;

  if (fileWriter && !binaryOnPath(target.cli ?? '', env, platform)) {
    onStatus(`Registering ${NAME} for ${client} (${entry.url ? 'http' : 'stdio'}, JSON merge)`);
    return { entry, ...mergeJsonClient(client, target, entry, timestamp) };
  }
  if (!binaryOnPath(target.cli, env, platform)) {
    return { status: 'skipped', detail: `${target.cli} is not on PATH; merge the fragment into ${target.path}`, entry };
  }
  if (platform === 'win32') {
    return { status: 'skipped', detail: 'CLI writers are .cmd shims on Windows; run the printed command or merge the fragment', entry };
  }

  const backup = backupConfig(target.path, timestamp).backup;
  const writeCommand = CLI_WRITERS[client](entry);
  onStatus(`Registering ${NAME} with ${client} (${entry.url ? 'http' : 'stdio'})`);
  const write = invoke(target.cli, writeCommand.args, env, 180000, writeCommand.input);
  if (write.error || write.status !== 0) {
    const detail = (write.stderr || write.stdout || write.error?.message || `exit ${write.status}`).trim().split('\n')[0];
    return { status: 'failed', detail: `${client} rejected the entry: ${detail}`, entry, backup };
  }
  let lastDetail = 'no read-back command answered';
  for (const args of CLI_READS[client]) {
    const read = invoke(target.cli, args, env, 15000);
    if (read.error || read.status !== 0) {
      lastDetail = (read.stderr || '').trim().split('\n')[0] || `exit ${read.status}`;
      continue;
    }
    if (/enabled:\s*false|"enabled"\s*:\s*false/.test(read.stdout)) {
      lastDetail = 'the harness saved the entry disabled (its probe could not connect)';
      continue;
    }
    if (read.stdout.includes(marker)) return { status: 'registered', detail: `${target.path} (${target.keyPath}.${NAME})`, entry, backup };
    lastDetail = `the read-back did not echo the ${entry.url ? 'URL' : 'launcher'}`;
  }
  return { status: 'unverified', detail: `written to ${target.path}, but ${client} did not confirm it (${lastDetail})`, entry, backup };
}
