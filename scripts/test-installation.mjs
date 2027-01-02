import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test, after } from 'node:test';
import { parseOptions, installationPlan, readInstallation, modes, run, profileCapabilities, clientConfigTarget, isolatedBuildEnvironment, gitNetworkArguments, scrubSecrets } from './installation.mjs';
import { checkInstallation, checkContainerInstallation, missingFromRuntimeCatalog } from './doctor-installation.mjs';
import { probeMcp } from './mcp-probe.mjs';
import { downloadVerified } from './provision-needle.mjs';
import { createHash } from 'node:crypto';
import { probeHttpEndpoint } from './http-probe.mjs';
import { provisionSystemDeps } from './provision-system-deps.mjs';
import { inspectRtk, isBatchShim, provisionRtk } from './provision-rtk.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hela-install-test-'));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const shimDir = path.join(scratch, 'bin');
const commandLog = path.join(scratch, 'commands.log');
fs.mkdirSync(shimDir, { recursive: true });
for (const name of ['tmux', 'sudo', 'apt-get', 'dnf', 'pacman', 'apk', 'brew']) {
  const body = name === 'tmux' ? 'if [ -n "$HELA_TMUX_VERSION" ]; then printf "tmux %s\\n" "$HELA_TMUX_VERSION"; exit 0; fi; if [ -n "$HELA_SYSTEM_DEPS_TMUX_PRESENT" ] && [ -f "$HELA_SYSTEM_DEPS_TMUX_PRESENT" ]; then echo "tmux 3.4"; exit 0; fi; exit 127'
    : name === 'sudo' ? 'if [ "$1" = "-n" ] && [ "$2" = "true" ]; then exit "${HELA_SUDO_STATUS:-1}"; fi; printf "sudo %s\\n" "$*" >> "$HELA_SYSTEM_DEPS_LOG"; if [ "$1" = "-n" ]; then shift; fi; exec "$@"'
      : 'printf "' + name + ' %s\\n" "$*" >> "$HELA_SYSTEM_DEPS_LOG"; if [ -n "$HELA_SYSTEM_DEPS_TMUX_PRESENT" ]; then touch "$HELA_SYSTEM_DEPS_TMUX_PRESENT"; fi; exit 0';
  fs.writeFileSync(path.join(shimDir, name), `#!/bin/sh\nprintf '${name}\\n' >> "$HELA_SYSTEM_DEPS_LOG"\n${body}\n`, { mode: 0o700 });
}
const testPath = `${shimDir}${path.delimiter}${process.env.PATH}`;
// Provisioning is disabled under CI by design, so the provisioning fixtures
// must run with a CI-free environment; the CI behaviour has its own test.
const provisionBase = { ...process.env };
for (const key of ['CI', 'CONTINUOUS_INTEGRATION', 'GITHUB_ACTIONS', 'BUILDKITE', 'GITLAB_CI']) delete provisionBase[key];
const provisionEnv = (extra = {}) => ({ ...provisionBase, PATH: testPath, ...extra });
const metadata = path.join(scratch, 'metadata');
fs.mkdirSync(path.join(metadata, 'config/snapshots'), { recursive: true });
const inventory = JSON.parse(fs.readFileSync(path.join(root, 'config/inventory.json'), 'utf8'));
const profiles = JSON.parse(fs.readFileSync(path.join(root, 'config/profiles.json'), 'utf8'));
const snapshot = JSON.parse(fs.readFileSync(path.join(root, 'config/snapshots/latest-stable.json'), 'utf8'));

const serverCode = `import fs from 'node:fs';import readline from 'node:readline';import http from 'node:http';
const id=process.argv[1].split('/').find(p=>p.endsWith('-mcp')||p==='hela-runtime');
const info=JSON.parse(fs.readFileSync(new URL('../fixture.json',import.meta.url)));
let tools=[{name:info.id+'_probe',inputSchema:{type:'object'}}];
if(info.id==='hela-runtime'){
 const root=process.env.HELA_ECOSYSTEM_ROOT;
 const profile=JSON.parse(fs.readFileSync(root+'/config/profiles.json')).profiles.find(p=>p.id===process.env.HELA_PROFILE);
 tools=[...profile.servers.map(id=>({name:id+'_probe',inputSchema:{type:'object'}})),{name:'hela.pipe',inputSchema:{type:'object'}}];
}
function reply(m){if(m.id===undefined)return;
 const result=m.method==='initialize'?{serverInfo:{name:info.id,version:info.version},capabilities:{tools:{}}}:{tools};
 return {jsonrpc:'2.0',id:m.id,result};}
if(process.argv.includes('--transport')){
 http.createServer((req,res)=>{
  if(req.url==='/healthz'){res.end('{}');return;}
  let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{const result=reply(JSON.parse(body));
   if(!result){res.statusCode=202;res.end();return;}res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result));});
 }).listen(Number(process.argv[process.argv.indexOf('--port')+1]),'127.0.0.1');
}else readline.createInterface({input:process.stdin}).on('line',line=>{const result=reply(JSON.parse(line));if(result)process.stdout.write(JSON.stringify(result)+'\\n');});`;

for (const [id, spec] of Object.entries(inventory.inventory)) {
  const repository = path.join(scratch, 'repositories', spec.dir.split('/')[0]);
  const directory = path.join(scratch, 'repositories', spec.dir);
  fs.mkdirSync(directory, { recursive: true });
  const pkg = { name: id, version: spec.version, type: 'module', scripts: { build: 'node build.cjs' } };
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify(pkg));
  fs.writeFileSync(path.join(directory, 'package-lock.json'), JSON.stringify({ name: id, version: spec.version, lockfileVersion: 3, packages: { '': pkg } }));
  fs.writeFileSync(path.join(directory, '.gitignore'), 'node_modules/\ndist/\nbuild/\nsrc/\n');
  fs.writeFileSync(path.join(directory, 'fixture.json'), JSON.stringify({ id, version: spec.version }));
  const manifest = `import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';
export function repositoryRevision(p){return execFileSync('git',['rev-parse','HEAD'],{cwd:p,encoding:'utf8'}).trim();}
export function buildDigest(){return 'fixture-digest';}`;
  fs.writeFileSync(path.join(directory, 'build.cjs'), `const fs=require('fs'),path=require('path');const entry=${JSON.stringify(spec.entry)};
fs.mkdirSync(path.dirname(entry),{recursive:true});fs.writeFileSync(entry,${JSON.stringify(serverCode)});
${id === 'hela-runtime' ? `fs.writeFileSync('dist/manifest.js',${JSON.stringify(manifest)});` : ''}`);
  run('git', ['init', '--quiet', '--initial-branch=main', repository]);
  run('git', ['add', '.'], { cwd: repository });
  run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'Fixture'], { cwd: repository });
  const revision = run('git', ['rev-parse', 'HEAD'], { cwd: repository });
  const repo = pathToFileURL(repository).href;
  Object.assign(spec, { repo, revision, build: 'build' });
  Object.assign(snapshot.servers[id], { repo, commit: revision, branch: 'main' });
}
for (const [file, value] of [['inventory.json', inventory], ['profiles.json', profiles], ['snapshots/latest-stable.json', snapshot]]) {
  fs.writeFileSync(path.join(metadata, 'config', file), JSON.stringify(value));
}

function install(prefix, extra = [], env = {}, profile = 'all') {
  const environment = { ...process.env, ...env };
  environment.PATH = testPath;
  environment.HELA_SYSTEM_DEPS_LOG = commandLog;
  delete environment.CI;
  for (const key of ['OPENROUTER_API_KEY', 'GITHUB_TOKEN', 'GOOGLE_API_KEY', 'GOOGLE_CSE_ID', 'HELA_GENOME_OBSIDIAN_VAULT', 'HELA_GENOME_OBSIDIAN_SYNC_CMD']) delete environment[key];
  return spawnSync(process.execPath, [path.join(root, 'scripts/install.mjs'), '--root', metadata, '--prefix', prefix,
    '--profile', profile, '--client', 'skip', '--non-interactive', ...extra], {
    encoding: 'utf8', timeout: 180000, maxBuffer: 4 * 1024 * 1024, env: environment,
  });
}

function switchMode(prefix, extra = [], env = {}) {
  const environment = { ...process.env, ...env };
  for (const key of ['OPENROUTER_API_KEY', 'GITHUB_TOKEN', 'GOOGLE_API_KEY', 'GOOGLE_CSE_ID', 'HELA_GENOME_OBSIDIAN_VAULT', 'HELA_GENOME_OBSIDIAN_SYNC_CMD']) delete environment[key];
  return spawnSync(process.execPath, [path.join(root, 'scripts/install.mjs'), 'mode', '--root', metadata, '--prefix', prefix,
    '--client', 'skip', '--non-interactive', ...extra], {
    encoding: 'utf8', timeout: 600000, maxBuffer: 8 * 1024 * 1024, env: environment,
  });
}

for (const profile of profiles.profiles) for (const mode of modes) {
  test(`installation plan: ${profile.id}/${mode}`, () => {
    const options = parseOptions(['--profile', profile.id, '--mode', mode, '--root', metadata, '--prefix', path.join(scratch, 'prefix with spaces')], root);
    const plan = installationPlan(options);
    assert.deepEqual(plan.profile.servers, profile.servers);
    assert.equal(plan.keys.length, profile.servers.length + (mode === 'individual' ? 0 : 1));
    for (const id of plan.keys) assert.equal(plan.data.inventory[id].revision, snapshot.servers[id].commit);
    if (profile.servers.includes('hela-plastid')) assert.equal(plan.data.inventory['hela-plastid'].dir, 'll3m-mcp/brain');
  });
}

test('a snapshot pin carries its own reviewed install-script list, with inventory as the fallback', () => {
  const pinnedSnapshot = structuredClone(snapshot);
  pinnedSnapshot.servers['hela-genome'].installScripts = ['sqlite3'];
  delete pinnedSnapshot.servers['hela-enzyme'].installScripts;
  const file = path.join(scratch, 'pinned-snapshot.json');
  fs.writeFileSync(file, JSON.stringify(pinnedSnapshot));
  const plan = installationPlan(parseOptions(['--profile', 'research', '--mode', 'runtime', '--root', metadata,
    '--prefix', path.join(scratch, 'pinned-plan'), '--snapshot', file], root));
  assert.deepEqual(plan.data.inventory['hela-genome'].installScripts, ['sqlite3'], 'the pinned list wins over current inventory');
  assert.deepEqual(plan.data.inventory['hela-enzyme'].installScripts, inventory.inventory['hela-enzyme'].installScripts ?? [],
    'a snapshot without the field falls back to the current inventory list');
});

test('strict arguments reject missing values, unknown flags/modes/clients and unsafe combinations', () => {
  for (const args of [['--profile'], ['--unknown'], ['--mode', 'bogus'], ['--client', 'bogus'], ['--mode', 'docker', '--dev'], ['--mode', 'nix', '--client', 'docker']]) {
    assert.throws(() => parseOptions(args, root));
  }
  assert.equal(parseOptions(['--runtime', '--client', 'docker'], root).mode, 'docker-runtime');
  assert.equal(parseOptions(['--without-system-deps'], root).withoutSystemDeps, true);
  assert.equal(parseOptions(['--mode', 'runtime', '--client', 'docker'], root).mode, 'docker-runtime');
  assert.equal(parseOptions(['--mode', 'runtime'], root).profile, 'minimal');
  assert.equal(parseOptions(['--system', 'headless'], root).profile, 'headless-server');
  assert.equal(parseOptions(['--profile', 'minimal', '--system', 'headless'], root).profile, 'minimal');
  assert.throws(() => parseOptions(['--profile', '../outside'], root), /Invalid profile/);
  const xdg = process.env.XDG_DATA_HOME;
  try {
    process.env.XDG_DATA_HOME = path.join(scratch, 'xdg');
    assert.equal(parseOptions(['--profile', 'minimal', '--mode', 'runtime'], root).prefix, path.join(scratch, 'xdg/hela/installations/minimal-runtime'));
  } finally { if (xdg === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = xdg; }
});

test('Windows reports tmux as unsupported without running any command', async () => {
  const unexpected = name => () => assert.fail(`${name} must not run`);
  const windows = options => provisionSystemDeps({ platform: 'win32', env: {}, invokeCommand: unexpected('a command'), confirm: unexpected('consent'), ...options });
  assert.deepEqual(await windows({}), { status: 'unsupported', version: null, method: 'platform' });
  assert.deepEqual(await windows({ env: { HELA_SYSTEM_DEPS_INSTALL: '1' } }), { status: 'unsupported', version: null, method: 'platform' });
  assert.deepEqual(await windows({ enabled: false }), { status: 'skipped', version: null, method: 'flag' });
  assert.deepEqual(await windows({ env: { CI: '1' } }), { status: 'skipped', version: null, method: 'ci' });
  assert.deepEqual(await windows({ nix: true }), { status: 'present', version: null, method: 'nix-devshell' });
  const probes = [];
  for (const platform of ['linux', 'darwin']) {
    const found = await provisionSystemDeps({ platform, env: {}, invokeCommand: (command, args) => { probes.push([command, ...args]); return { status: 0, stdout: 'tmux 3.4' }; } });
    assert.equal(found.status, 'present');
  }
  assert.deepEqual(probes, [['tmux', '-V'], ['tmux', '-V']]);
});

test('profile capability plan installs Needle and Mirage only when selected', () => {
  const byId = Object.fromEntries(profiles.profiles.map(profile => [profile.id, profileCapabilities(profile)]));
  for (const capabilities of Object.values(byId)) assert.equal(capabilities.needle, true);
  assert.equal(byId.minimal.mirage, false);
  assert.equal(byId.minimal.tmux, false);
  assert.equal(byId.minimal.rtk, false);
  assert.equal(byId.all.tmux, true);
  assert.equal(byId.all.rtk, true);
  assert.equal(byId['headless-server'].rtk, true, 'a Nucleus profile bootstraps RTK even without Ribosome');
  assert.equal(byId['headless-server'].mirage, false);
  assert.equal(byId['android-testing'].mirage, false);
  assert.equal(byId['3d-modeling'].mirage, false);
  for (const id of ['dev-workspace', 'research', 'web-devops', 'all']) assert.equal(byId[id].mirage, true);
});

test('tmux provisioning uses tolerant probes and never invokes a package manager after sudo refusal', async () => {
  fs.writeFileSync(commandLog, '');
  const result = await provisionSystemDeps({ platform: 'linux', isRoot: false,
    env: provisionEnv({ HELA_OS_ID: 'debian', HELA_SYSTEM_DEPS_LOG: commandLog, HELA_SUDO_STATUS: '1' }),
    nonInteractive: true });
  assert.equal(result.status, 'skipped');
  const calls = fs.readFileSync(commandLog, 'utf8').trim().split('\n').filter(Boolean);
  assert.deepEqual(calls, ['tmux', 'sudo']);
});

test('a noninteractive refusal is returned as declined without invoking the manager', async () => {
  fs.writeFileSync(commandLog, '');
  const result = await provisionSystemDeps({ platform: 'linux', isRoot: false,
    env: provisionEnv({ HELA_OS_ID: 'debian', HELA_SYSTEM_DEPS_LOG: commandLog, HELA_SUDO_STATUS: '0' }),
    nonInteractive: true });
  assert.deepEqual(result, { status: 'declined', version: null, method: 'consent' });
  assert.deepEqual(fs.readFileSync(commandLog, 'utf8').trim().split('\n').filter(Boolean), ['tmux', 'sudo']);
});

test('HELA_SYSTEM_DEPS_INSTALL opts a noninteractive install into tmux provisioning', async () => {
  fs.writeFileSync(commandLog, '');
  const presence = path.join(scratch, 'tmux-opt-in-installed');
  const result = await provisionSystemDeps({ platform: 'linux', isRoot: false, nonInteractive: true,
    env: provisionEnv({ HELA_OS_ID: 'debian', HELA_SYSTEM_DEPS_LOG: commandLog,
      HELA_SYSTEM_DEPS_TMUX_PRESENT: presence, HELA_SUDO_STATUS: '0', HELA_SYSTEM_DEPS_INSTALL: '1' }) });
  assert.deepEqual(result, { status: 'installed', version: '3.4', method: 'apt-get' });
  assert.match(fs.readFileSync(commandLog, 'utf8'), /apt-get install -y tmux/);
});

test('system dependency opt-in still requires sudo and CI disables provisioning', async () => {
  fs.writeFileSync(commandLog, '');
  const base = provisionEnv({ HELA_OS_ID: 'debian', HELA_SYSTEM_DEPS_LOG: commandLog,
    HELA_SUDO_STATUS: '1', HELA_SYSTEM_DEPS_INSTALL: '1' });
  const noSudo = await provisionSystemDeps({ platform: 'linux', isRoot: false, nonInteractive: true, env: base });
  assert.equal(noSudo.status, 'skipped');
  assert.deepEqual(fs.readFileSync(commandLog, 'utf8').trim().split('\n').filter(Boolean), ['tmux', 'sudo']);
  fs.writeFileSync(commandLog, '');
  const ci = await provisionSystemDeps({ platform: 'linux', isRoot: false, nonInteractive: true, env: { ...base, CI: 'true' } });
  assert.deepEqual(ci, { status: 'skipped', version: null, method: 'ci' });
  assert.equal(fs.readFileSync(commandLog, 'utf8'), '');
});

test('apt installation runs only after explicit consent and verifies the installed version', async () => {
  fs.writeFileSync(commandLog, '');
  const presence = path.join(scratch, 'tmux-installed');
  const result = await provisionSystemDeps({ platform: 'linux', isRoot: false,
    env: provisionEnv({ HELA_OS_ID: 'debian', HELA_SYSTEM_DEPS_LOG: commandLog,
      HELA_SYSTEM_DEPS_TMUX_PRESENT: presence, HELA_SUDO_STATUS: '0' }),
    confirm: () => true });
  assert.deepEqual(result, { status: 'installed', version: '3.4', method: 'apt-get' });
  assert.match(fs.readFileSync(commandLog, 'utf8'), /apt-get install -y tmux/);
});

test('RTK provisioning runs the pinned cell bootstrap and records what it found', async () => {
  const directory = path.join(scratch, 'rtk-cell');
  fs.mkdirSync(path.join(directory, 'build'), { recursive: true });
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'terminal-mcp-server', type: 'module' }));
  fs.writeFileSync(path.join(directory, 'build', 'rtk.js'), `import fs from 'node:fs';import path from 'node:path';
const managed = path.join(${JSON.stringify(directory)}, 'managed', 'rtk');
function writeManaged(body, mode) { fs.mkdirSync(path.dirname(managed), { recursive: true }); fs.writeFileSync(managed, body, { mode }); return managed; }
export function getManagedRtkPath() { return managed; }
export async function getRtkBinary() {
  const mode = process.env.HELA_TEST_RTK_MODE ?? 'path';
  if (mode === 'none') return null;
  if (mode === 'garbage') return writeManaged('not an executable\\n', 0o600);
  if (mode === 'managed') return writeManaged('#!/bin/sh\\nprintf "rtk 1.2.0\\\\n"\\n', 0o755);
  return process.execPath;
}`);
  const env = { ...process.env, CI: '', HELA_RTK_INSTALL: '' };
  const onStatus = () => {};
  const withCellMode = mode => provisionRtk({ directory, env: { ...env, HELA_TEST_RTK_MODE: mode }, onStatus });

  const found = await withCellMode('path');
  assert.equal(found.status, 'present');
  assert.equal(found.path, process.execPath);
  assert.equal(found.method, 'path');
  assert.match(found.version, /^\d+\.\d+\.\d+$/);

  if (process.platform !== 'win32') {
    const installed = await withCellMode('managed');
    assert.equal(installed.status, 'installed');
    assert.equal(installed.version, '1.2.0');
    assert.equal(installed.path, path.join(directory, 'managed', 'rtk'));
    assert.equal(installed.method, 'managed');

    const reused = await withCellMode('managed');
    assert.equal(reused.status, 'present', 'a managed binary that already existed is not reported as newly installed');
  }

  const broken = await withCellMode('garbage');
  assert.equal(broken.status, 'incompatible', 'a binary that cannot answer --version is reported, not trusted');
  assert.equal(broken.method, 'managed');

  assert.deepEqual(await withCellMode('none'),
    { status: 'skipped', version: null, path: null, method: 'install-failed' });
  assert.deepEqual(await provisionRtk({ directory, enabled: false, env, onStatus }), { status: 'skipped', version: null, path: null, method: 'flag' });
  assert.deepEqual(await provisionRtk({ directory, env: { ...env, CI: 'true' }, onStatus }), { status: 'skipped', version: null, path: null, method: 'ci' });
  assert.equal((await provisionRtk({ directory, env: { ...env, CI: 'true', HELA_RTK_INSTALL: '1' }, onStatus })).status, 'present');

  const bare = path.join(scratch, 'rtk-cell-bare');
  fs.mkdirSync(bare, { recursive: true });
  const missing = await provisionRtk({ directory: bare, env, onStatus });
  assert.equal(missing.status, 'skipped');
  assert.equal(missing.method, 'build');
});

test('a stuck RTK bootstrap is stopped at its deadline without failing the install', async () => {
  const directory = path.join(scratch, 'rtk-stuck'), temporary = path.join(scratch, 'rtk-stuck-tmp'), pidFile = path.join(scratch, 'rtk-stuck-pid');
  fs.mkdirSync(path.join(directory, 'build'), { recursive: true });
  fs.mkdirSync(temporary);
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ type: 'module' }));
  const spawnDescendant = `import fs from 'node:fs';import os from 'node:os';import {spawn} from 'node:child_process';
fs.writeFileSync(os.tmpdir()+'/partial-download','x');
const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'});fs.writeFileSync(${JSON.stringify(pidFile)},String(child.pid));\n`;
  const env = { ...process.env, CI: '', HELA_RTK_INSTALL: '' };
  const savedTemporary = Object.fromEntries(['TMPDIR', 'TEMP', 'TMP'].map(key => [key, process.env[key]]));
  for (const key of Object.keys(savedTemporary)) process.env[key] = temporary;
  try {
    for (const [name, body] of [
      ['import', spawnDescendant + 'await new Promise(()=>{});export async function getRtkBinary(){}'],
      ['bootstrap', spawnDescendant + 'export function getRtkBinary(){return new Promise(()=>{});}'],
    ]) {
      fs.writeFileSync(path.join(directory, 'build', 'rtk.js'), body);
      fs.rmSync(pidFile, { force: true });
      const messages = [], started = performance.now();
      const outcome = await provisionRtk({ directory, env, timeoutMs: 1500, onStatus: message => messages.push(message) });
      assert.deepEqual(outcome, { status: 'skipped', version: null, path: null, method: 'deadline' }, name);
      assert.ok(performance.now() - started < 12000, name);
      assert.match(messages.join('\n'), /running with a 2s limit[\s\S]*stopped after 1500ms/);
      const pid = Number(fs.readFileSync(pidFile, 'utf8'));
      if (process.platform === 'linux') assert.ok(!fs.existsSync(`/proc/${pid}`) || /^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8')), `${name}: descendant stopped`);
      assert.deepEqual(fs.readdirSync(temporary), [], `${name}: temporary files removed`);
    }
  } finally {
    for (const [key, value] of Object.entries(savedTemporary)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});

test('the RTK worker reports an unusable cell build and uses only the environment it is given', async () => {
  const directory = path.join(scratch, 'rtk-worker');
  fs.mkdirSync(path.join(directory, 'build'), { recursive: true });
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ type: 'module' }));
  const provision = (body, extra = {}) => {
    fs.writeFileSync(path.join(directory, 'build', 'rtk.js'), body);
    return provisionRtk({ directory, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...extra } });
  };
  assert.equal((await provision('throw new Error("broken build")')).method, 'build');
  assert.equal((await provision('export const other = 1')).method, 'cell');
  assert.equal((await provision('export async function getRtkBinary(){throw new Error("denied")}')).method, 'install-failed');
  assert.equal((await provision('export async function getRtkBinary(){process.exit(9)}')).method, 'install-failed');
  process.env.HELA_TEST_HOST_ONLY = '1';
  try {
    const body = 'console.log("noise");export async function getRtkBinary(){return process.env.HELA_TEST_HOST_ONLY?null:process.env.RTK_BIN}';
    assert.equal((await provision(body, { RTK_BIN: process.execPath })).path, process.execPath);
  } finally { delete process.env.HELA_TEST_HOST_ONLY; }
});

test('batch shims are never accepted as RTK on Windows', () => {
  for (const shim of ['C:\\tools\\rtk.cmd', 'rtk.BAT', 'rtk.cmd ']) assert.equal(isBatchShim(shim, 'win32'), true, shim);
  assert.equal(isBatchShim('C:\\tools\\rtk.exe', 'win32'), false);
  assert.equal(isBatchShim('/opt/rtk.cmd', 'linux'), false);
});

test('managed Git runs without prompts, credential helpers or unbounded stalls', () => {
  const bin = path.join(scratch, 'git-recorder'), record = path.join(scratch, 'git-calls.jsonl');
  fs.mkdirSync(bin);
  const realGit = run('sh', ['-c', 'command -v git']);
  fs.writeFileSync(path.join(bin, 'git'), `#!${process.execPath}
const args=process.argv.slice(2),pick=key=>process.env[key]??null;
require('fs').appendFileSync(${JSON.stringify(record)},JSON.stringify({args,terminal:pick('GIT_TERMINAL_PROMPT'),askpass:pick('GIT_ASKPASS'),manager:pick('GCM_INTERACTIVE')})+'\\n');
const r=require('child_process').spawnSync(${JSON.stringify(realGit)},args,{stdio:'inherit'});process.exit(r.status??1);`, { mode: 0o755 });
  const prefix = path.join(scratch, 'git-noninteractive');
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/install.mjs'), '--root', metadata, '--prefix', prefix, '--profile', 'minimal', '--non-interactive'],
    { encoding: 'utf8', timeout: 180000, env: { ...process.env, PATH: `${bin}${path.delimiter}${testPath}` } });
  assert.equal(result.status, 0, result.stderr);
  const calls = fs.readFileSync(record, 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(call => call.terminal !== null);
  const clones = calls.filter(call => call.args.includes('clone'));
  assert.ok(clones.length > 0);
  for (const call of calls) assert.deepEqual([call.terminal, call.askpass, call.manager], ['0', '', 'Never']);
  for (const call of clones) assert.deepEqual(call.args.slice(0, 6), gitNetworkArguments([]));
  assert.deepEqual(gitNetworkArguments(['fetch']), ['-c', 'credential.helper=', '-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=60', 'fetch']);
  for (const stage of ['hela-mitosis git clone', 'hela-mitosis npm ci', 'hela-mitosis build', 'hela-mitosis build digest', 'Verify hela-mitosis']) {
    assert.match(result.stderr, new RegExp(`${stage}: started`));
    assert.match(result.stderr, new RegExp(`${stage}: finished in \\d+\\.\\ds`));
  }
});

test('RTK drift is reported from the recorded binary, then RTK_BIN and PATH', () => {
  const emptyPath = { PATH: '' };
  const missing = inspectRtk({ path: path.join(scratch, 'vanished-rtk'), version: '9.9.9' }, emptyPath);
  assert.deepEqual(missing, { ready: false, version: null, path: path.join(scratch, 'vanished-rtk') });
  const node = inspectRtk({ path: process.execPath, version: '0.0.1' }, emptyPath);
  assert.equal(node.ready, true);
  assert.equal(node.path, process.execPath);
  assert.notEqual(node.version, '0.0.1');
});
test('Homebrew installation uses the user package manager without sudo', async () => {
  fs.writeFileSync(commandLog, '');
  const presence = path.join(scratch, 'brew-tmux-installed');
  const result = await provisionSystemDeps({ platform: 'darwin', isRoot: false,
    env: provisionEnv({ HELA_SYSTEM_DEPS_LOG: commandLog,
      HELA_SYSTEM_DEPS_TMUX_PRESENT: presence, HELA_SUDO_STATUS: '0' }), confirm: () => true });
  assert.deepEqual(result, { status: 'installed', version: '3.4', method: 'brew' });
  const calls = fs.readFileSync(commandLog, 'utf8');
  assert.match(calls, /brew install tmux/);
  assert.doesNotMatch(calls, /sudo/);
});

test('an existing incompatible tmux version is never upgraded', async () => {
  fs.writeFileSync(commandLog, '');
  const result = await provisionSystemDeps({ platform: 'linux', isRoot: false,
    env: provisionEnv({ HELA_OS_ID: 'debian', HELA_SYSTEM_DEPS_LOG: commandLog,
      HELA_TMUX_VERSION: '1.7', HELA_SUDO_STATUS: '0' }), nonInteractive: true });
  assert.deepEqual(result, { status: 'incompatible', version: '1.7', method: 'path' });
  assert.deepEqual(fs.readFileSync(commandLog, 'utf8').trim().split('\n').filter(Boolean), ['tmux']);
});

test('minimal profile install never probes tmux or a package manager', () => {
  fs.writeFileSync(commandLog, '');
  const prefix = path.join(scratch, 'minimal-no-tmux');
  const result = install(prefix, [], { HELA_SYSTEM_DEPS_LOG: commandLog }, 'minimal');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(prefix, '.hela-install.json'), 'utf8')).systemDeps,
    { status: 'skipped', version: null, method: 'profile' });
  assert.equal(fs.readFileSync(commandLog, 'utf8'), '');
});

test('declined tmux provisioning is recorded in the host install manifest', async () => {
  fs.writeFileSync(commandLog, '');
  const prefix = path.join(scratch, 'declined-system-dep');
  const result = install(prefix, [], { HELA_SYSTEM_DEPS_LOG: commandLog, HELA_SUDO_STATUS: '0' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(prefix, '.hela-install.json'), 'utf8')).systemDeps,
    { status: 'declined', version: null, method: 'consent' });
  // On macOS the manager is Homebrew and needs no privilege check, so only the
  // probe is logged; Linux/apt expects the sudo gate first.
  const expectedCalls = process.platform === 'darwin' ? ['tmux'] : ['tmux', 'sudo'];
  assert.deepEqual(fs.readFileSync(commandLog, 'utf8').trim().split('\n').filter(Boolean), expectedCalls);
  const doctor = await checkInstallation(prefix);
  assert.equal(doctor.status, 'READY');
  assert.equal(doctor.dependencies.tmux.severity, 'warn');
  assert.equal(doctor.dependencies.tmux.installStatus, 'declined');
});

test('--without-system-deps takes precedence over the tmux opt-in', () => {
  fs.writeFileSync(commandLog, '');
  const prefix = path.join(scratch, 'system-deps-opt-out');
  const result = install(prefix, ['--without-system-deps'], { HELA_SYSTEM_DEPS_LOG: commandLog, HELA_SYSTEM_DEPS_INSTALL: '1' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(prefix, '.hela-install.json'), 'utf8')).systemDeps,
    { status: 'skipped', version: null, method: 'flag' });
  assert.equal(fs.readFileSync(commandLog, 'utf8'), '');
});

test('reconfigure infers existing mode/profile before validating transport and client', () => {
  const prefix = path.join(scratch, 'reconfigure-options');
  fs.mkdirSync(prefix);
  fs.writeFileSync(path.join(prefix, '.hela-install.json'), JSON.stringify({ format: 1, managedBy: 'hela-installer', mode: 'runtime', profile: 'minimal', transport: 'http', port: 18081, servers: [] }));
  const options = parseOptions(['--reconfigure', '--prefix', prefix, '--transport', 'http', '--client', 'codex'], root);
  assert.equal(options.mode, 'runtime');assert.equal(options.profile, 'minimal');assert.equal(options.port, 18081);
  assert.throws(() => parseOptions(['--reconfigure', '--prefix', prefix, '--client', 'zed'], root), /no verified HTTP/);
});

test('noninteractive help and invalid flags never prompt or start installs', () => {
  const help = spawnSync(path.join(root, 'setup.sh'), ['--help'], { encoding: 'utf8', timeout: 5000 });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /docker-runtime/);
  const bad = spawnSync('bash', [path.join(root, 'setup.sh'), '--mode'], { encoding: 'utf8', timeout: 5000 });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Missing value/);
});

test('clean all-cell individual install, nested package, private fragment and repeat install', async () => {
  const prefix = path.join(scratch, 'individual with spaces'), home = path.join(scratch, 'user-home');
  fs.mkdirSync(path.join(home, '.config/zed'), { recursive: true });
  const live = path.join(home, '.config/zed/settings.json');
  fs.writeFileSync(live, '{"unrelated":true}');
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = install(prefix, ['--client', 'zed'], { HOME: home });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const manifest = readInstallation(prefix);
    assert.equal(manifest.servers.length, 10);
    assert.equal(manifest.persona.created, attempt === 0);
    assert.equal(manifest.rtk.status, 'skipped', 'a cell build without rtk.js degrades instead of failing the install');
    assert.equal(manifest.rtk.method, 'build');
    assert.equal(fs.existsSync(path.join(prefix, 'workspace', 'agent_persona', 'SOUL.md')), true);
    assert.equal(fs.existsSync(path.join(prefix, 'workspace', 'AGENTS.md')), true);
    const report = await checkInstallation(prefix);
    assert.equal(report.status, 'READY', JSON.stringify(report));
    assert.equal(report.dependencies.rtk.severity, 'warn');
    assert.equal(report.dependencies.rtk.installStatus, 'skipped');
  }
  assert.equal(fs.readFileSync(live, 'utf8'), '{"unrelated":true}');
  const fragments = fs.readdirSync(prefix).filter(name => name.startsWith('client-zed-'));
  assert.equal(fragments.length, 2);
  for (const file of fragments) {
    assert.equal(fs.statSync(path.join(prefix, file)).mode & 0o777, 0o600);
    const config = JSON.parse(fs.readFileSync(path.join(prefix, file), 'utf8'));
    assert.equal(Object.keys(config.context_servers).length, 10);
    assert.ok(config.context_servers['hela-plastid'].args[0].endsWith('scripts/launch.mjs'));
    const launcher = config.context_servers['hela-plastid'];
    const result = await probeMcp('unused', { launch: { command: launcher.command, args: launcher.args } });
    assert.equal(result.serverInfo.version, inventory.inventory['hela-plastid'].version);
  }
  const absentRuntime = spawnSync(process.execPath, [path.join(root, 'scripts/generate-config.mjs'), 'all', '--client', 'cursor', '--prefix', prefix, '--runtime'], { encoding: 'utf8' });
  assert.equal(absentRuntime.status, 1);assert.match(absentRuntime.stderr, /not installed/);
  const changed = path.join(prefix, 'filesystem-mcp', inventory.inventory['hela-membrane'].entry);
  fs.appendFileSync(changed, '\n// altered fixture build\n');
  const report = await checkInstallation(prefix);
  assert.equal(report.status, 'DEGRADED');
  assert.match(report.servers.find(s => s.id === 'hela-membrane').error, /build differs/);
});

test('harness clients name their persistent config and session-scope trap', () => {
  assert.equal(parseOptions(['--client', 'hermes', '--mode', 'runtime'], root).client, 'hermes');
  assert.equal(parseOptions(['--client', 'openclaw', '--mode', 'runtime'], root).client, 'openclaw');
  const hermes = clientConfigTarget('hermes', { HERMES_HOME: path.join(scratch, 'hermes-home') }, 'linux');
  assert.equal(hermes.path, path.join(scratch, 'hermes-home', 'config.yaml'));
  assert.equal(hermes.format, 'yaml');
  assert.equal(hermes.keyPath, 'mcp_servers');
  assert.match(hermes.note, /Cancelled|non-TTY/u);
  assert.equal(clientConfigTarget('hermes', {}, 'linux').path, path.join(os.homedir(), '.hermes', 'config.yaml'));
  const openclaw = clientConfigTarget('openclaw', { OPENCLAW_CONFIG_PATH: path.join(scratch, 'openclaw.json') }, 'linux');
  assert.equal(openclaw.path, path.join(scratch, 'openclaw.json'));
  assert.equal(openclaw.format, 'json');
  assert.equal(openclaw.keyPath, 'mcp.servers');
  assert.match(openclaw.note, /This session/u);
  assert.equal(clientConfigTarget('docker', {}, 'linux'), null);
  assert.equal(clientConfigTarget('cursor', {}, 'linux').keyPath, 'mcpServers');
});

test('HTTP fragments name the transport each harness expects, and --register is validated', () => {
  assert.equal(parseOptions(['--client', 'hermes', '--mode', 'runtime', '--transport', 'http'], root).transport, 'http');
  assert.equal(parseOptions(['--client', 'openclaw', '--mode', 'runtime', '--register'], root).register, true);
  assert.equal(parseOptions(['--client', 'cursor', '--mode', 'runtime', '--register'], root).register, true);
  assert.throws(() => parseOptions(['--client', 'docker', '--mode', 'runtime', '--register'], root), /docker and skip cannot be registered/);
  assert.throws(() => parseOptions(['--client', 'hermes', '--mode', 'individual', '--register'], root), /single managed runtime entry/);
  const multi = parseOptions(['--client', 'cursor,hermes', '--client', 'openclaw', '--mode', 'runtime'], root);
  assert.deepEqual(multi.clients, ['cursor', 'hermes', 'openclaw']);
  assert.equal(multi.client, 'cursor');
  assert.throws(() => parseOptions(['--client', 'cursor,nope', '--mode', 'runtime'], root), /Unknown client: nope/);
  assert.throws(() => parseOptions(['--client', 'cursor,hermes', '--mode', 'runtime', '--out', path.join(scratch, 'x.json')], root), /--out takes a single --client/);
  assert.throws(() => parseOptions(['--client', 'claude', '--mode', 'runtime', '--transport', 'http'], root), /no verified HTTP configuration/);
  const hermes = run(process.execPath, [path.join(root, 'scripts/generate-config.mjs'), 'minimal', '--client', 'hermes',
    '--root', root, '--url', 'http://127.0.0.1:8080/mcp']);
  assert.match(hermes, /^mcp_servers:$/m);
  assert.match(hermes, /^  hela-runtime:$/m);
  assert.match(hermes, /url: "http:\/\/127\.0\.0\.1:8080\/mcp"/);
  assert.doesNotMatch(hermes, /transport/, 'Hermes treats a url entry as Streamable HTTP');
  const openclaw = JSON.parse(run(process.execPath, [path.join(root, 'scripts/generate-config.mjs'), 'minimal', '--client', 'openclaw',
    '--root', root, '--url', 'http://127.0.0.1:8080/mcp']));
  assert.deepEqual(openclaw.mcp.servers['hela-runtime'], { url: 'http://127.0.0.1:8080/mcp', transport: 'streamable-http' });
});

test('isolated build environment forwards proxy settings and an extra CA, and nothing else', () => {
  const keys = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'all_proxy',
    'NODE_EXTRA_CA_CERTS', 'NODE_TLS_REJECT_UNAUTHORIZED', 'AWS_SECRET_ACCESS_KEY', 'GITHUB_TOKEN', 'OPENROUTER_API_KEY'];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    Object.assign(process.env, {
      HTTP_PROXY: 'http://proxy.example:3128', HTTPS_PROXY: 'http://proxy.example:3128', NO_PROXY: 'localhost,.internal',
      http_proxy: 'http://lower.example:3128', https_proxy: 'http://lower.example:3128', no_proxy: 'localhost',
      all_proxy: 'http://all.example:3128', NODE_EXTRA_CA_CERTS: path.join(scratch, 'ca.pem'),
      NODE_TLS_REJECT_UNAUTHORIZED: '0', AWS_SECRET_ACCESS_KEY: 'sentinel-host-secret', GITHUB_TOKEN: 'ghp_unrelated', OPENROUTER_API_KEY: 'sk-unrelated',
    });
    const home = path.join(scratch, 'isolated-home-env');
    const env = isolatedBuildEnvironment(home);
    assert.equal(env.HTTP_PROXY, 'http://proxy.example:3128');
    assert.equal(env.https_proxy, 'http://lower.example:3128');
    assert.equal(env.no_proxy, 'localhost');
    assert.equal(env.all_proxy, 'http://all.example:3128');
    assert.equal(env.NODE_EXTRA_CA_CERTS, path.join(scratch, 'ca.pem'));
    assert.equal(env.HOME, home);
    assert.equal(env.USERPROFILE, home);
    for (const excluded of ['NODE_TLS_REJECT_UNAUTHORIZED', 'AWS_SECRET_ACCESS_KEY', 'GITHUB_TOKEN', 'OPENROUTER_API_KEY']) {
      assert.equal(env[excluded], undefined, `${excluded} must not reach dependency setup`);
    }
    const child = JSON.parse(run(process.execPath, ['-e',
      'process.stdout.write(JSON.stringify({ proxy: process.env.HTTPS_PROXY, lower: process.env.http_proxy, ca: process.env.NODE_EXTRA_CA_CERTS, tls: process.env.NODE_TLS_REJECT_UNAUTHORIZED ?? null, secret: process.env.AWS_SECRET_ACCESS_KEY ?? null }))'], { env }));
    assert.deepEqual(child, { proxy: 'http://proxy.example:3128', lower: 'http://lower.example:3128', ca: path.join(scratch, 'ca.pem'), tls: null, secret: null });
  } finally {
    for (const key of keys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  }
});

test('credential-bearing proxy URLs are scrubbed from failure output', () => {
  assert.equal(scrubSecrets('fatal https://alice:s3cret@proxy.example:8443/repo.git'), 'fatal https://***@proxy.example:8443/repo.git');
  assert.equal(scrubSecrets('http://token@proxy:8080 ok https://example.com/a@b'), 'http://***@proxy:8080 ok https://example.com/a@b');
  assert.throws(() => run(process.execPath, ['-e', 'console.error("npm ERR! proxy https://user:pass@proxy.internal:8080"); process.exit(1)']),
    error => {
      assert.match(error.message, /https:\/\/\*\*\*@proxy\.internal:8080/);
      assert.doesNotMatch(error.message, /user:pass/);
      return true;
    });
});

test('--client auto detects installed clients from config files and CLIs', () => {
  const home = path.join(scratch, 'auto-home');
  fs.mkdirSync(path.join(home, '.cursor'), { recursive: true });
  fs.writeFileSync(path.join(home, '.cursor', 'mcp.json'), '{"mcpServers":{}}\n');
  fs.writeFileSync(path.join(shimDir, 'hermes'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const saved = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, PATH: process.env.PATH };
  try {
    process.env.HOME = home;
    process.env.XDG_CONFIG_HOME = path.join(home, '.config');
    process.env.PATH = `${shimDir}${path.delimiter}${saved.PATH}`;
    const auto = parseOptions(['--client', 'auto', '--mode', 'runtime'], root);
    assert.ok(auto.clients.includes('cursor'), 'config file detects Cursor');
    assert.ok(auto.clients.includes('hermes'), 'a CLI on PATH detects Hermes');
    assert.equal(auto.clients.includes('openclaw'), false, 'absent clients are not invented');
    assert.equal(parseOptions(['--client', 'cursor,auto', '--mode', 'runtime'], root).clients.filter(name => name === 'cursor').length, 1, 'explicit and detected entries are merged once');
  } finally {
    process.env.HOME = saved.HOME;
    process.env.PATH = saved.PATH;
    if (saved.XDG_CONFIG_HOME === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = saved.XDG_CONFIG_HOME;
  }
});

test('multi-client install writes a fragment per client and registers each one', () => {
  const prefix = path.join(scratch, 'multi-runtime');
  const home = path.join(scratch, 'multi-home');
  fs.mkdirSync(path.join(home, '.cursor'), { recursive: true });
  fs.writeFileSync(path.join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'keep-me' } } }));
  const openclawConfig = path.join(scratch, 'multi-openclaw.json');
  fs.writeFileSync(openclawConfig, '{"mcp":{"servers":{}}}\n');
  fs.writeFileSync(path.join(shimDir, 'openclaw'), '#!/bin/sh\n' +
    'if [ "$1" = "mcp" ] && [ "$2" = "set" ]; then exit 0; fi\n' +
    `if [ "$1" = "mcp" ] && [ "$2" = "show" ]; then printf 'hela-runtime\\ncommand: ${process.execPath}\\n'; exit 0; fi\n` +
    'exit 1\n', { mode: 0o700 });
  const result = install(prefix, ['--mode', 'runtime', '--client', 'cursor,openclaw', '--register'], {
    HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), OPENCLAW_CONFIG_PATH: openclawConfig, HELA_TEST_NODE: process.execPath });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const fragments = fs.readdirSync(prefix).filter(name => name.startsWith('client-'));
  assert.deepEqual(fragments.map(name => name.replace(/-\d+\.(json|toml|yaml)$/, '')).sort(), ['client-cursor', 'client-openclaw']);
  const logs = result.stdout + result.stderr;
  assert.match(logs, /Registration \(cursor\): registered/);
  assert.match(logs, /Registration \(openclaw\): registered/);
  const cursorConfig = JSON.parse(fs.readFileSync(path.join(home, '.cursor', 'mcp.json'), 'utf8'));
  assert.equal(cursorConfig.mcpServers.other.command, 'keep-me', 'unrelated client settings survive');
  assert.match(JSON.stringify(cursorConfig.mcpServers['hela-runtime']), /launch\.mjs/);
});

test('Hermes and OpenClaw fragments use their formats and are never written live', () => {
  const prefix = path.join(scratch, 'harness-runtime');
  const home = path.join(scratch, 'harness-home');
  const hermes = install(prefix, ['--mode', 'runtime', '--client', 'hermes'], { HERMES_HOME: home });
  assert.equal(hermes.status, 0, hermes.stdout + hermes.stderr);
  const logs = hermes.stdout + hermes.stderr;
  const fragment = fs.readdirSync(prefix).find(name => name.startsWith('client-hermes-'));
  assert.ok(fragment?.endsWith('.yaml'), `expected a YAML fragment, found ${fragment}`);
  const yaml = fs.readFileSync(path.join(prefix, fragment), 'utf8');
  assert.match(yaml, /^mcp_servers:$/m);
  assert.match(yaml, /^  hela-runtime:$/m);
  assert.match(yaml, /launch\.mjs/);
  assert.match(logs, new RegExp(`Persistent target: .*config\\.yaml \\(mcp_servers\\.hela-runtime\\)`));
  assert.match(logs, /Register on the harness host: hermes mcp add hela-runtime/);
  assert.match(logs, /Session scope: Hermes reads mcp_servers/);
  assert.match(logs, /Durability: /);
  assert.equal(fs.existsSync(path.join(home, 'config.yaml')), false, 'the installer must not write the live Hermes config');

  const openclaw = install(prefix, ['--mode', 'runtime', '--client', 'openclaw']);
  assert.equal(openclaw.status, 0, openclaw.stdout + openclaw.stderr);
  const jsonFragment = fs.readdirSync(prefix).find(name => name.includes('client-openclaw-') && !name.endsWith('.toml'));
  assert.ok(jsonFragment?.endsWith('.json'), `expected a JSON fragment, found ${jsonFragment}`);
  const parsed = JSON.parse(fs.readFileSync(path.join(prefix, jsonFragment), 'utf8'));
  assert.deepEqual(Object.keys(parsed.mcp.servers), ['hela-runtime']);
  assert.match(openclaw.stdout + openclaw.stderr, /Register on the harness host: openclaw mcp set hela-runtime/);
  assert.match(openclaw.stdout + openclaw.stderr, /Session scope: OpenClaw keeps mcp\.servers/);
});

test('--register asks the harness CLI and reports the read-back', () => {
  const prefix = path.join(scratch, 'register-runtime');
  const config = path.join(scratch, 'openclaw-register.json');
  const log = path.join(scratch, 'openclaw-register.log');
  fs.writeFileSync(config, '{"mcp":{"servers":{}}}\n');
  fs.writeFileSync(path.join(shimDir, 'openclaw'), `#!/bin/sh\nprintf '%s\\n' "$@" >> "${log}"\n` +
    'if [ "$1" = "mcp" ] && [ "$2" = "set" ]; then exit 0; fi\n' +
    `if [ "$1" = "mcp" ] && [ "$2" = "show" ]; then printf 'hela-runtime\\ncommand: ${process.execPath}\\n'; exit 0; fi\n` +
    'exit 1\n', { mode: 0o700 });
  const result = install(prefix, ['--mode', 'runtime', '--client', 'openclaw', '--register'], { OPENCLAW_CONFIG_PATH: config });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, /Registration \(openclaw\): registered/);
  assert.match(fs.readFileSync(log, 'utf8'), /^mcp\nset\nhela-runtime\n\{/m);
  assert.ok(fs.readdirSync(scratch).some(name => name.startsWith('openclaw-register.json.hela-')), 'the previous config is backed up');
});

test('clean runtime install has exact cold catalog parity and no cell startup', async () => {
  const prefix = path.join(scratch, 'runtime');
  const result = install(prefix, ['--mode', 'runtime', '--client', 'codex']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const report = await checkInstallation(prefix);
  assert.equal(report.status, 'READY', JSON.stringify(report));
  assert.equal(report.catalogMatch, true);
  assert.equal(report.servers.find(s => s.id === 'hela-runtime').httpReady, true);
  const saved = readInstallation(prefix);
  fs.writeFileSync(path.join(prefix, '.hela-install.json'), JSON.stringify({ ...saved, node: path.join(scratch, 'missing-node') }));
  assert.equal((await checkInstallation(prefix)).status, 'DEGRADED');
  fs.writeFileSync(path.join(prefix, '.hela-install.json'), JSON.stringify(saved));
  fs.writeFileSync(path.join(prefix, '.hela-install.json'), JSON.stringify({ ...saved, transport: 'http', port: 18081 }));
  const httpConfig = JSON.parse(run(process.execPath, [path.join(root, 'scripts/generate-config.mjs'), 'all', '--client', 'cursor', '--prefix', prefix, '--mode', 'runtime']));
  assert.equal(httpConfig.mcpServers['hela-runtime'].url, 'http://127.0.0.1:18081/mcp');
  const wrongTransport = install(prefix, ['--mode', 'runtime', '--reconfigure', '--transport', 'stdio']);
  assert.equal(wrongTransport.status, 1);assert.match(wrongTransport.stderr, /cannot change transport/);
  fs.writeFileSync(path.join(prefix, '.hela-install.json'), JSON.stringify(saved));
  const fragment = fs.readdirSync(prefix).find(name => name.startsWith('client-codex-'));
  const config = fs.readFileSync(path.join(prefix, fragment), 'utf8');
  assert.equal(config.split('[mcp_servers.').length - 1, 1);
  assert.ok(config.includes('hela-runtime'));
  fs.writeFileSync(path.join(prefix, '.hela-install.pending.json'), '{}');
  assert.equal((await checkInstallation(prefix)).status, 'DEGRADED');
});

test('mode switching reuses builds, preserves data and regenerates the fragment', async () => {
  const prefix = path.join(scratch, 'switching');
  const first = install(prefix, ['--client', 'zed']);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(readInstallation(prefix).mode, 'individual');
  assert.equal(readInstallation(prefix).servers.length, 10);
  const dataFile = path.join(prefix, 'data', 'hela-genome', 'memory.db');
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  fs.writeFileSync(dataFile, 'preserved memory');

  const toRuntime = switchMode(prefix, ['--mode', 'runtime', '--client', 'codex']);
  assert.equal(toRuntime.status, 0, toRuntime.stdout + toRuntime.stderr);
  const runtime = readInstallation(prefix);
  assert.equal(runtime.mode, 'runtime');
  assert.equal(runtime.profile, 'all');
  assert.equal(runtime.snapshot, snapshot.snapshot_version);
  assert.equal(runtime.servers.length, 11);
  assert.ok(runtime.servers.some(server => server.id === 'hela-runtime'));
  assert.equal(fs.readFileSync(dataFile, 'utf8'), 'preserved memory');
  const runtimeReport = await checkInstallation(prefix);
  assert.equal(runtimeReport.status, 'READY', JSON.stringify(runtimeReport));
  assert.equal(runtimeReport.catalogMatch, true);
  assert.ok(toRuntime.stderr.includes('Reusing verified build: hela-mitosis'), 'cells must not be rebuilt');
  const fragment = fs.readdirSync(prefix).find(name => name.startsWith('client-codex-'));
  assert.equal(fs.readFileSync(path.join(prefix, fragment), 'utf8').split('[mcp_servers.').length - 1, 1);

  const back = switchMode(prefix, ['--mode', 'individual']);
  assert.equal(back.status, 0, back.stdout + back.stderr);
  const individual = readInstallation(prefix);
  assert.equal(individual.mode, 'individual');
  assert.equal(individual.servers.length, 10);
  assert.equal(fs.readFileSync(dataFile, 'utf8'), 'preserved memory');
  assert.equal((await checkInstallation(prefix)).status, 'READY');

  const sameMode = switchMode(prefix, ['--mode', 'individual']);
  assert.equal(sameMode.status, 1);
  assert.match(sameMode.stderr, /already uses mode individual/);

  const httpOnIndividual = switchMode(prefix, ['--mode', 'runtime', '--transport', 'http', '--port', '18099']);
  assert.equal(httpOnIndividual.status, 0, httpOnIndividual.stdout + httpOnIndividual.stderr);
  assert.equal(readInstallation(prefix).transport, 'http');
  assert.equal(readInstallation(prefix).port, 18099);
  const toIndividual = switchMode(prefix, ['--mode', 'individual']);
  assert.equal(toIndividual.status, 1);
  assert.match(toIndividual.stderr, /HTTP transport requires runtime/);
  assert.equal(readInstallation(prefix).mode, 'runtime');
  fs.writeFileSync(path.join(prefix, '.hela-install.pending.json'), '{}');
  const pending = switchMode(prefix, ['--mode', 'individual']);
  assert.equal(pending.status, 1);
  assert.match(pending.stderr, /incomplete installation is pending/);
  fs.unlinkSync(path.join(prefix, '.hela-install.pending.json'));
});

test('mode switching refuses unmanaged prefixes and missing values', () => {
  const unmanaged = path.join(scratch, 'switch-unmanaged');
  fs.mkdirSync(unmanaged, { recursive: true });
  const result = switchMode(unmanaged, ['--mode', 'runtime']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /existing managed --prefix/);
  assert.equal(fs.readdirSync(unmanaged).length, 0);
  const missing = spawnSync(path.join(root, 'setup.sh'), ['mode', '--prefix', path.join(scratch, 'switching'), '--mode'], { encoding: 'utf8', timeout: 5000 });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Missing value/);
});

test('unmanaged prefixes and existing output files are preserved', () => {
  const prefix = path.join(scratch, 'unmanaged');
  fs.mkdirSync(prefix);fs.writeFileSync(path.join(prefix, 'user.txt'), 'keep');
  const result = install(prefix);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unmanaged/);
  assert.equal(fs.readFileSync(path.join(prefix, 'user.txt'), 'utf8'), 'keep');
  const out = path.join(scratch, 'existing.json');fs.writeFileSync(out, 'keep');
  const rejected = install(path.join(scratch, 'unused'), ['--out', out]);
  assert.equal(rejected.status, 1);
  assert.equal(fs.readFileSync(out, 'utf8'), 'keep');
  assert.equal(fs.existsSync(path.join(scratch, 'unused')), false);
});

test('missing selected snapshot and failed checkout cannot become READY', () => {
  const missing = install(path.join(scratch, 'missing-snapshot'), ['--snapshot', 'not-a-release']);
  assert.equal(missing.status, 1);
  const badSnapshot = structuredClone(snapshot);
  badSnapshot.servers['hela-mitosis'].commit = '0'.repeat(40);
  const file = path.join(scratch, 'bad-snapshot.json');fs.writeFileSync(file, JSON.stringify(badSnapshot));
  const prefix = path.join(scratch, 'bad-checkout');
  const failed = install(prefix, ['--snapshot', file]);
  assert.equal(failed.status, 1);
  assert.equal(fs.existsSync(path.join(prefix, '.hela-install.json')), false);
  assert.equal(fs.existsSync(path.join(prefix, '.hela-install.pending.json')), true);
  assert.equal(fs.existsSync(path.join(prefix, '.hela-install.lock')), false);
  const retried = install(prefix, ['--profile', 'minimal']);
  assert.equal(retried.status, 0, retried.stdout + retried.stderr);
  assert.equal(fs.existsSync(path.join(prefix, '.hela-install.pending.json')), false);
});

test('existing dirty, symlinked and wrong-origin repositories are refused without discarding work', () => {
  for (const kind of ['dirty', 'symlink', 'origin']) {
    const prefix = path.join(scratch, 'unsafe-' + kind), repository = path.join(prefix, 'chaining-mcp');
    fs.mkdirSync(prefix);
    fs.writeFileSync(path.join(prefix, '.hela-install.pending.json'), JSON.stringify({ managedBy: 'hela-installer', format: 1 }));
    const source = path.join(scratch, 'repositories/chaining-mcp');
    if (kind === 'symlink') fs.symlinkSync(source, repository, 'dir');
    else {
      run('git', ['clone', '--quiet', pathToFileURL(source).href, repository]);
      if (kind === 'dirty') fs.appendFileSync(path.join(repository, 'fixture.json'), '\n');
      else run('git', ['remote', 'set-url', 'origin', 'https://example.invalid/wrong.git'], { cwd: repository });
    }
    const result = install(prefix, ['--profile', 'minimal']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, kind === 'dirty' ? /dirty repository/ : kind === 'symlink' ? /symlinked repository/ : /origin mismatch/);
    if (kind === 'dirty') assert.ok(fs.readFileSync(path.join(repository, 'fixture.json'), 'utf8').endsWith('\n'));
  }
});

test('doctor missing-prefix JSON is machine-readable and fails', () => {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/doctor.mjs'), '--prefix', path.join(scratch, 'absent'), '--json'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).status, 'DEGRADED');
});

test('asset downloads verify checksums atomically and preserve existing files on failure', async () => {
  const previous = globalThis.fetch;
  const file = path.join(scratch, 'asset');
  const bytes = Buffer.from('fixture asset'), checksum = createHash('sha256').update(bytes).digest('hex');
  try {
    globalThis.fetch = async () => new Response(bytes);
    await downloadVerified('https://example.invalid/asset', file, checksum);
    assert.deepEqual(fs.readFileSync(file), bytes);
    globalThis.fetch = async () => new Response('corrupt');
    await assert.rejects(downloadVerified('https://example.invalid/asset', file, 'b'.repeat(64)), /checksum mismatch/);
    assert.deepEqual(fs.readFileSync(file), bytes);
    await assert.rejects(downloadVerified('https://example.invalid/asset', file, 'c'.repeat(64), 2), /exceeds/);
    assert.deepEqual(fs.readFileSync(file), bytes);
    assert.equal(fs.readdirSync(scratch).some(name => name.startsWith('asset.') && name.endsWith('.tmp')), false);
  } finally { globalThis.fetch = previous; }
});

test('HTTP doctor requires MCP replies, supports SSE/session headers and rejects duplicate schemas', async () => {
  const previous = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('{"status":"ok"}');
    await assert.rejects(probeHttpEndpoint('http://localhost/mcp'), /invalid\/error reply/);
    const observed = [];
    globalThis.fetch = async (url, options) => {
      const request = JSON.parse(options.body);observed.push(options.headers);
      if (!request.id) return new Response(null, { status: 202 });
      const result = request.method === 'initialize' ? { serverInfo: { version: '1.2.0' }, capabilities: { tools: {} } }
        : { tools: [{ name: 'fixture', inputSchema: { type: 'object' } }] };
      return new Response('data: ' + JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n\n', {
        headers: { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 'fixture-session' } });
    };
    assert.equal((await probeHttpEndpoint('http://localhost/mcp')).tools.length, 1);
    assert.equal(observed[2]['Mcp-Session-Id'], 'fixture-session');
    globalThis.fetch = async (url, options) => {
      const request = JSON.parse(options.body);
      if (!request.id) return new Response(null, { status: 202 });
      const tool = { name: 'duplicate', inputSchema: { type: 'object' } };
      const result = request.method === 'initialize' ? { serverInfo: { version: '1.2.0' }, capabilities: { tools: {} } } : { tools: [tool, tool] };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }));
    };
    await assert.rejects(probeHttpEndpoint('http://localhost/mcp'), /duplicate/);
    await assert.rejects(probeHttpEndpoint('file:///private'), /Invalid MCP HTTP URL/);
    await assert.rejects(probeHttpEndpoint('https://user:password@example.invalid/mcp'), /Invalid MCP HTTP URL/);
  } finally { globalThis.fetch = previous; }
});

test('Docker doctor uses isolated named containers and removes them on MCP failure', async () => {
  const bin = path.join(scratch, 'fake-bin'), record = path.join(scratch, 'docker-calls.jsonl');
  fs.mkdirSync(bin);
  const imageId = 'sha256:' + 'a'.repeat(64);
  fs.writeFileSync(path.join(bin, 'docker'), `#!${process.execPath}\nconst fs=require('fs'),a=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(record)},JSON.stringify(a)+'\\n');
if(a[0]==='image'){console.log(${JSON.stringify(imageId)});process.exit(0);}if(a[0]==='rm')process.exit(0);
if(a.includes('-e')){console.log(JSON.stringify({servers:[{id:'hela-genome',version:'3.0.0',revision:'fixture'}]}));process.exit(0);}
const rl=require('readline').createInterface({input:process.stdin});rl.on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;
console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result:m.method==='initialize'?{serverInfo:{name:'fixture',version:'wrong'},capabilities:{tools:{}}}:{tools:[{name:'fixture',inputSchema:{type:'object'}}]}}));});`, { mode: 0o755 });
  const previous = process.env.PATH;process.env.PATH = bin + path.delimiter + previous;
  try {
    const report = await checkContainerInstallation({ mode: 'docker', profile: 'minimal', imageId,
      servers: [{ id: 'hela-genome', dir: 'project-mcp', entry: 'dist/index.js', version: '3.0.0', revision: 'fixture' }] });
    assert.equal(report.status, 'DEGRADED');
    const calls = fs.readFileSync(record, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    const start = calls.find(args => args[0] === 'run' && args.includes('--name'));
    assert.ok(start.includes('--network') && start.includes('none') && start.includes('--tmpfs'));
    assert.ok(!start.includes('--volume'));
    const name = start[start.indexOf('--name') + 1];
    assert.match(name, /^hela-doctor-/);
    assert.deepEqual(calls.at(-1), ['rm', '--force', name]);
  } finally { process.env.PATH = previous; }
});

test('runtime catalog coverage understands namespaced and bare surfaces', () => {
  const servers = [{ id: 'hela-runtime' }, { id: 'hela-membrane' }, { id: 'hela-nucleus' }];
  const discoveries = new Map([
    ['hela-membrane', ['read_file', 'write_file']],
    ['hela-nucleus', ['execute_command']],
  ]);

  const namespaced = new Set(['hela_membrane_read_file', 'hela_membrane_write_file', 'hela_nucleus_execute_command', 'hela.pipe']);
  assert.deepEqual(missingFromRuntimeCatalog(servers, discoveries, namespaced), [],
    'a namespaced runtime still covers every discovered cell tool');

  const bare = new Set(['read_file', 'write_file', 'execute_command', 'hela.pipe']);
  assert.deepEqual(missingFromRuntimeCatalog(servers, discoveries, bare), [],
    'a client that opts out of namespacing is equally valid');

  const partial = new Set(['hela_membrane_read_file', 'hela_nucleus_execute_command', 'hela.pipe']);
  assert.deepEqual(missingFromRuntimeCatalog(servers, discoveries, partial), ['hela-membrane/write_file'],
    'a genuinely missing tool is named with its cell');

  const noPipe = new Set(['hela_membrane_read_file', 'hela_membrane_write_file', 'hela_nucleus_execute_command']);
  assert.deepEqual(missingFromRuntimeCatalog(servers, discoveries, noPipe), ['hela.pipe']);
});
