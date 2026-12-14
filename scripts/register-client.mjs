import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { clientConfigTarget } from './installation.mjs';

/**
 * Opt-in persistent registration. HeLa never edits a harness config itself: it asks the
 * harness's own writer (`hermes mcp add`, `openclaw mcp set`) and then reads the entry
 * back. A failed read-back is reported as unverified instead of claimed as registered.
 *
 * `hermes config set mcp_servers.<name> '<json>'` looks like the obvious writer, but the
 * live CLI stores the payload as a YAML string, not a mapping, and the harness then fails
 * to start the server. `hermes mcp add` writes the mapping, probes the server and asks
 * one tool-approval question, which `y` on stdin answers on a non-TTY run.
 *
 * Only the single managed runtime entry is registered. Provider keys stay in the harness
 * environment or the vault, so nothing secret ever reaches argv.
 */
const NAME = 'hela-runtime';
// Read-back subcommands differ by harness release (Hermes 1.x has `mcp get`, 0.19 only
// `config get`/`mcp list`), so each client carries an ordered list and the first reply
// that exits 0 counts.
const COMMANDS = {
  hermes: {
    // HTTP asks "Does this server require authentication? [Y/n]" first, and its default is
    // yes: an empty or y answer injects a bearer token made of our input. "n" declines it,
    // then "y" answers the tool-enable prompt (or "save anyway" if the probe failed).
    write: entry => entry.url
      ? { args: ['mcp', 'add', NAME, '--url', entry.url], input: 'n\ny\ny\n' }
      : { args: ['mcp', 'add', NAME, '--command', entry.command, '--args', ...entry.args], input: 'y\ny\ny\n' },
    reads: [
      ['mcp', 'get', NAME],
      ['config', 'get', `mcp_servers.${NAME}`],
      ['mcp', 'list'],
    ],
  },
  openclaw: {
    write: entry => ({ args: ['mcp', 'set', NAME, payloadFor('openclaw', entry)], input: '' }),
    reads: [
      ['mcp', 'show', NAME],
      ['mcp', 'list'],
    ],
  },
};

function invoke(command, args, env, timeout, input = '') {
  return spawnSync(command, args, { encoding: 'utf8', env, input, stdio: ['pipe', 'pipe', 'pipe'],
    timeout, maxBuffer: 4 * 1024 * 1024 });
}

function binaryOnPath(binary, env, platform) {
  const probe = platform === 'win32'
    ? invoke('where', [binary], env, 5000)
    : invoke('sh', ['-c', `command -v ${binary}`], env, 5000);
  return !probe.error && probe.status === 0;
}

export function harnessEntry(manifest) {
  if (manifest.transport === 'http') return { url: `http://127.0.0.1:${manifest.port ?? 8080}/mcp`, transport: 'streamable-http' };
  return { command: manifest.node || process.execPath,
    args: [path.join(manifest.ecosystemRoot, 'scripts', 'launch.mjs'), NAME] };
}

function payloadFor(client, entry) {
  return JSON.stringify(entry);
}

/**
 * @returns {{status: 'registered'|'unverified'|'failed'|'skipped', detail: string, entry?: object, backup?: string|null}}
 */
export function registerClient({ client, manifest, env = process.env, platform = process.platform, onStatus = () => {} }) {
  const commands = COMMANDS[client];
  const target = clientConfigTarget(client, env, platform);
  if (!commands || !target) return { status: 'skipped', detail: `no persistent registration for --client ${client}` };
  if (platform === 'win32') {
    return { status: 'skipped', detail: 'harness CLIs are .cmd shims on Windows; run the printed command or merge the fragment' };
  }
  const entry = harnessEntry(manifest);
  if (!binaryOnPath(client, env, platform)) {
    return { status: 'skipped', detail: `${client} is not on PATH; merge the fragment into ${target.path}`, entry };
  }
  let backup = null;
  if (fs.existsSync(target.path)) {
    backup = `${target.path}.hela-${Date.now()}.bak`;
    try {
      fs.copyFileSync(target.path, backup);
      fs.chmodSync(backup, 0o600);
    } catch (error) {
      return { status: 'failed', detail: `cannot back up ${target.path}: ${error.message}`, entry };
    }
  }
  const writeCommand = commands.write(entry);
  onStatus(`Registering ${NAME} with ${client} (${entry.url ? 'http' : 'stdio'})`);
  const write = invoke(client, writeCommand.args, env, 180000, writeCommand.input);
  if (write.error || write.status !== 0) {
    const detail = (write.stderr || write.stdout || write.error?.message || `exit ${write.status}`).trim().split('\n')[0];
    return { status: 'failed', detail: `${client} rejected the entry: ${detail}`, entry, backup };
  }
  const marker = entry.command ?? entry.url;
  let lastDetail = 'no read-back command answered';
  for (const args of commands.reads) {
    const read = invoke(client, args, env, 15000);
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
