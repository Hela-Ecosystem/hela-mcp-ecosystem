import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * One registry for every host client the installer can target: where its persistent config
 * lives, how it stores an entry, and whether it has a native CLI that owns registration.
 * Used by the installer, `--register`, client detection (`--client auto`) and doctor --hosts.
 */
const homeOf = env => env.HOME || env.USERPROFILE || os.homedir();
const xdgConfig = env => env.XDG_CONFIG_HOME || path.join(homeOf(env), '.config');

function hermesHome(env, platform) {
  if (env.HERMES_HOME) return env.HERMES_HOME;
  return platform === 'win32'
    ? path.join(env.LOCALAPPDATA || path.join(homeOf(env), 'AppData', 'Local'), 'hermes')
    : path.join(homeOf(env), '.hermes');
}

function openclawConfig(env) {
  if (env.OPENCLAW_CONFIG_PATH) return env.OPENCLAW_CONFIG_PATH;
  const suffix = env.OPENCLAW_PROFILE ? `-${env.OPENCLAW_PROFILE}` : '';
  return path.join(env.OPENCLAW_HOME || homeOf(env), `.openclaw${suffix}`, 'openclaw.json');
}

export const CLIENT_REGISTRY = {
  cursor: { format: 'json', shape: 'mcpServers', keyPath: 'mcpServers',
    config: env => path.join(homeOf(env), '.cursor', 'mcp.json') },
  claude: { format: 'json', shape: 'mcpServers', keyPath: 'mcpServers', cli: 'claude',
    config: env => path.join(homeOf(env), '.claude.json') },
  gemini: { format: 'json', shape: 'mcpServers', keyPath: 'mcpServers',
    config: env => path.join(homeOf(env), '.gemini', 'settings.json') },
  antigravity: { format: 'json', shape: 'mcpServers', keyPath: 'mcpServers',
    config: env => path.join(homeOf(env), '.gemini', 'antigravity-cli', 'mcp_config.json') },
  opencode: { format: 'json', shape: 'opencode', keyPath: 'mcp',
    config: env => path.join(xdgConfig(env), 'opencode', 'opencode.json') },
  kilo: { format: 'json', shape: 'opencode', keyPath: 'mcp',
    config: env => path.join(xdgConfig(env), 'kilo', 'config.json') },
  zed: { format: 'json', shape: 'context_servers', keyPath: 'context_servers',
    config: env => path.join(xdgConfig(env), 'zed', 'settings.json') },
  codex: { format: 'toml', keyPath: 'mcp_servers', cli: 'codex',
    config: env => path.join(env.CODEX_HOME || path.join(homeOf(env), '.codex'), 'config.toml') },
  hermes: { format: 'yaml', keyPath: 'mcp_servers', cli: 'hermes',
    config: (env, platform) => path.join(hermesHome(env, platform), 'config.yaml'),
    note: 'Hermes reads mcp_servers from this file per profile; `hermes mcp add` prints "Cancelled." and saves nothing on a non-TTY agent terminal, so register from the harness host or edit this file, and mount $HERMES_HOME when Hermes runs in Docker.' },
  openclaw: { format: 'json', keyPath: 'mcp.servers', cli: 'openclaw',
    config: env => openclawConfig(env),
    note: 'OpenClaw keeps mcp.servers here; its composer "This session" scope saves the server disabled globally with a session-only override, /debug set is memory-only, and the Gateway (not the sandbox) must be able to launch this server.' },
  docker: { manual: true },
  skip: { manual: true },
};

/** Config-file target for clients that have one; docker/skip return null. */
export function clientConfigTarget(client, env = process.env, platform = process.platform) {
  const spec = CLIENT_REGISTRY[client];
  if (!spec || spec.manual) return null;
  return { format: spec.format, keyPath: spec.keyPath, path: spec.config(env, platform), cli: spec.cli ?? null,
    note: spec.note ?? null, shape: spec.shape ?? null };
}

export function binaryOnPath(binary, env = process.env, platform = process.platform) {
  if (!binary) return false;
  const probe = platform === 'win32'
    ? spawnSync('where', [binary], { env, encoding: 'utf8', timeout: 5000 })
    : spawnSync('sh', ['-c', `command -v ${binary}`], { env, encoding: 'utf8', timeout: 5000 });
  return !probe.error && probe.status === 0;
}

/** Clients installed on this machine: their config exists or their CLI is on PATH. */
export function detectClients(env = process.env, platform = process.platform) {
  const detected = [];
  for (const [client, spec] of Object.entries(CLIENT_REGISTRY)) {
    if (spec.manual) continue;
    if (fs.existsSync(spec.config(env, platform)) || (spec.cli && binaryOnPath(spec.cli, env, platform))) detected.push(client);
  }
  return detected;
}
