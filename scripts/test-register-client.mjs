import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, after } from 'node:test';
import { harnessEntry, registerClient } from './register-client.mjs';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hela-register-'));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

const MANIFEST = {
  mode: 'runtime', profile: 'minimal', transport: 'stdio', port: 8080,
  ecosystemRoot: path.join(scratch, 'eco'), prefix: path.join(scratch, 'prefix'),
  workspace: path.join(scratch, 'workspace'), node: process.execPath,
};
const LAUNCHER = path.join(MANIFEST.ecosystemRoot, 'scripts', 'launch.mjs');

function shim(directory, name, body) {
  const file = path.join(directory, name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
  return file;
}

function envFor(directory, extra = {}) {
  return { ...process.env, PATH: `${directory}${path.delimiter}${process.env.PATH}`, ...extra };
}

function workdir(name, extra = {}) {
  const directory = fs.mkdtempSync(path.join(scratch, `${name}-`));
  return { directory, env: envFor(directory, extra) };
}

test('stdio entry points at the installed launcher, never at a cell build', () => {
  assert.deepEqual(harnessEntry(MANIFEST), { command: process.execPath, args: [LAUNCHER, 'hela-runtime'] });
  assert.deepEqual(harnessEntry({ ...MANIFEST, transport: 'http' }),
    { url: 'http://127.0.0.1:8080/mcp', transport: 'streamable-http' });
});

test('openclaw registration writes through the CLI, backs up and reads the entry back', () => {
  const { directory, env } = workdir('openclaw', { HELA_TEST_NODE: process.execPath });
  const argvLog = path.join(scratch, 'openclaw-argv.log');
  env.HELA_TEST_ARGV = argvLog;
  const config = path.join(scratch, 'openclaw.json');
  fs.writeFileSync(config, '{"mcp":{"servers":{}}}\n');
  env.OPENCLAW_CONFIG_PATH = config;
  shim(directory, 'openclaw', `
printf '%s\\n' "$@" >> "$HELA_TEST_ARGV"
if [ "$1" = "mcp" ] && [ "$2" = "set" ]; then exit 0; fi
if [ "$1" = "mcp" ] && [ "$2" = "show" ]; then printf 'hela-runtime\\ncommand: %s\\n' "$HELA_TEST_NODE"; exit 0; fi
exit 1`);

  const result = registerClient({ client: 'openclaw', manifest: MANIFEST, env });
  assert.equal(result.status, 'registered', result.detail);
  assert.equal(result.backup && fs.existsSync(result.backup), true, 'the previous config is backed up');
  const argv = fs.readFileSync(argvLog, 'utf8');
  assert.match(argv, /^mcp\nset\nhela-runtime\n/m);
  assert.match(argv, /launch\.mjs/);
  assert.equal(argv.includes('OPENROUTER_API_KEY'), false, 'no provider keys reach argv');
});

test('hermes registration uses mcp add, answers the prompt and proves the URL for HTTP installs', () => {
  const { directory, env } = workdir('hermes', { HELA_TEST_NODE: process.execPath });
  const argvLog = path.join(scratch, 'hermes-argv.log');
  const home = path.join(scratch, 'hermes-home');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'config.yaml'), 'mcp_servers: {}\n');
  Object.assign(env, { HELA_TEST_ARGV: argvLog, HERMES_HOME: home });
  shim(directory, 'hermes', `
printf '%s\\n' "$@" >> "$HELA_TEST_ARGV"
if [ "$1" = "mcp" ] && [ "$2" = "add" ]; then cat >/dev/null 2>&1; printf 'Saved\n'; exit 0; fi
if [ "$1" = "config" ] && [ "$2" = "get" ]; then printf 'command: %s\\nenabled: true\\nurl: http://127.0.0.1:9191/mcp\\n' "$HELA_TEST_NODE"; exit 0; fi
exit 2`);

  const stdio = registerClient({ client: 'hermes', manifest: MANIFEST, env });
  assert.equal(stdio.status, 'registered', stdio.detail);
  assert.match(fs.readFileSync(argvLog, 'utf8'),
    /^mcp\nadd\nhela-runtime\n--command\n[^\n]+\n--args\n[^\n]*launch\.mjs\nhela-runtime\n/m);

  const http = registerClient({ client: 'hermes', manifest: { ...MANIFEST, transport: 'http', port: 9191 }, env });
  assert.equal(http.status, 'registered', http.detail);
  assert.match(fs.readFileSync(argvLog, 'utf8'), /mcp\nadd\nhela-runtime\n--url\nhttp:\/\/127\.0\.0\.1:9191\/mcp\n/);
  assert.equal(fs.readFileSync(argvLog, 'utf8').includes('--command\n' + process.execPath + '\n--args\nhttp'), false);
});

test('hermes registration is unverified when the harness saved the entry disabled', () => {
  const { directory, env } = workdir('hermes-disabled', { HELA_TEST_NODE: process.execPath, HERMES_HOME: path.join(scratch, 'hermes-disabled-home') });
  fs.mkdirSync(env.HERMES_HOME, { recursive: true });
  shim(directory, 'hermes', `
if [ "$1" = "mcp" ] && [ "$2" = "add" ]; then cat >/dev/null 2>&1; exit 0; fi
if [ "$1" = "config" ] && [ "$2" = "get" ]; then printf 'command: %s\\nargs: []\\nenabled: false\\n' "$HELA_TEST_NODE"; exit 0; fi
exit 2`);
  const result = registerClient({ client: 'hermes', manifest: MANIFEST, env });
  assert.equal(result.status, 'unverified');
  assert.match(result.detail, /disabled/);
});

test('OpenClaw HTTP keeps the explicit streamable-http transport', () => {
  const { directory, env } = workdir('openclaw-http');
  const argvLog = path.join(scratch, 'openclaw-http-argv.log');
  env.HELA_TEST_ARGV = argvLog;
  env.OPENCLAW_CONFIG_PATH = path.join(scratch, 'oc-http.json');
  shim(directory, 'openclaw', `
printf '%s\\n' "$@" >> "$HELA_TEST_ARGV"
if [ "$1" = "mcp" ] && [ "$2" = "set" ]; then exit 0; fi
if [ "$1" = "mcp" ] && [ "$2" = "show" ]; then printf 'hela-runtime\\nurl: http://127.0.0.1:9099/mcp\\n'; exit 0; fi
exit 1`);
  const result = registerClient({ client: 'openclaw', manifest: { ...MANIFEST, transport: 'http', port: 9099 }, env });
  assert.equal(result.status, 'registered', result.detail);
  const payloads = fs.readFileSync(argvLog, 'utf8').trim().split('\n').filter(line => line.startsWith('{'));
  assert.deepEqual(JSON.parse(payloads[payloads.length - 1]),
    { url: 'http://127.0.0.1:9099/mcp', transport: 'streamable-http' });
});

test('a rejecting CLI is reported as failed, and a silent read-back as unverified', () => {
  const rejected = workdir('reject', { OPENCLAW_CONFIG_PATH: path.join(scratch, 'reject.json') });
  fs.writeFileSync(rejected.env.OPENCLAW_CONFIG_PATH, '{}\n');
  shim(rejected.directory, 'openclaw', 'exit 1');
  assert.equal(registerClient({ client: 'openclaw', manifest: MANIFEST, env: rejected.env }).status, 'failed');

  const silent = workdir('silent', { OPENCLAW_CONFIG_PATH: path.join(scratch, 'silent.json') });
  shim(silent.directory, 'openclaw', `
if [ "$1" = "mcp" ] && [ "$2" = "set" ]; then exit 0; fi
exit 3`);
  const unverified = registerClient({ client: 'openclaw', manifest: MANIFEST, env: silent.env });
  assert.equal(unverified.status, 'unverified');
  assert.match(unverified.detail, /did not confirm/);
});

test('missing CLI, unknown client and native Windows are skipped instead of guessed', () => {
  const bare = { ...process.env, PATH: scratch };
  assert.equal(registerClient({ client: 'openclaw', manifest: MANIFEST, env: bare, platform: 'linux' }).status, 'skipped');
  assert.equal(registerClient({ client: 'cursor', manifest: MANIFEST, env: bare, platform: 'linux' }).status, 'skipped');
  assert.equal(registerClient({ client: 'hermes', manifest: MANIFEST, env: bare, platform: 'win32' }).status, 'skipped');
});
