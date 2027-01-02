#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { probeMcp } from './mcp-probe.mjs';
import { provisionNeedle } from './provision-needle.mjs';
import { provisionMirage } from './provision-mirage.mjs';
import { provisionSystemDeps } from './provision-system-deps.mjs';
import { provisionRtk } from './provision-rtk.mjs';
import { registerClient } from './register-client.mjs';
import { scaffoldPersonaIfMissing } from './scaffold-persona.mjs';
import { trackStage } from './process-supervision.mjs';
import { modes, clients, parseOptions, installationPlan, readInstallation, run, runAsync, atomicJson, isolatedBuildEnvironment,
  gitNetworkArguments, installCell, stageTimeouts, supervisedNpmMajor, artifactDigest, composeConfiguration, modeFamily, profileCapabilities, clientConfigTarget } from './installation.mjs';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const help = `Usage: node setup.mjs [doctor|mode|update] [OPTIONS]
  --mode individual|runtime|docker|docker-runtime|nix
  --profile ID          Any of the eight canonical profiles (default minimal)
  --prefix PATH         Managed installation directory; existing unmanaged directories are refused
  --snapshot TAG|FILE   Exact snapshot (default latest-stable)
  --client NAMES        Client list (comma-separated), auto, or skip; writes fragments, never live files (default skip)
  --out FILE            Explicit generated fragment destination; refuses existing files
  --workspace PATH      Workspace exposed to installed tools (default PREFIX/workspace)
  --runtime             Alias for runtime, or docker-runtime with --mode docker
  --with-runtime        Also build runtime with an individual installation
  --without-model       Explicitly omit the local Needle engine/model (core MCP only)
  --without-system-deps Skip tmux probing/installation and the RTK bootstrap
  --register            Register hela-runtime with the harness CLI (hermes, openclaw)
  --transport stdio|http Runtime transport (HTTP is loopback-only; listener started explicitly)
  --port PORT           HTTP listener port (default 8080)
  --dev                 Explicitly follow each snapshot's branch instead of its pin
  --reconfigure         Generate a new fragment from a verified existing installation
  --non-interactive     No prompts; missing/invalid arguments fail immediately
  --image NAME          Docker image tag override
  --root PATH           Metadata source checkout (default this checkout)
  --help                Show help

Doctor accepts --prefix/--mode/--profile/--runtime/--json, or --url URL for a running HTTP endpoint.
Mode switching reuses an existing managed prefix and preserves its data directories:
  node setup.mjs mode --prefix PATH --mode individual|runtime|docker|docker-runtime|nix [--client NAME]
Hardware/providers are separate checks.
Profile capabilities are automatic: every canonical profile includes Needle through Mitosis; profiles containing Cytosol (dev-workspace, research, web-devops, all) also install the managed Mirage Python bridge. Profiles containing Nucleus or Ribosome check for tmux. Set HELA_SYSTEM_DEPS_INSTALL=1 to allow noninteractive installation after the sudo check; CI and --without-system-deps always skip it. Profiles containing Nucleus also bootstrap RTK into the user-local managed directory through the pinned cell, using HELA_RTK_INSTALL=1 to run it under CI and --without-system-deps to skip it.
Node 22+ required; --mode nix bootstraps the pinned Nix development environment.
Optional provider keys are read from environment, never CLI arguments. Client settings are merged manually.`;

function log(message) { console.error(`[hela-install] ${message}`); }

function stage(name, operation) { return trackStage(name, operation, { log }); }

function gitQuery(args, options) { return runAsync('git', args, { ...options, timeout: stageTimeouts.gitQuery }); }

function gitNetwork(args, options) { return runAsync('git', gitNetworkArguments(args), { ...options, timeout: stageTimeouts.gitNetwork }); }

async function cloneRepository(id, url, repository, env) {
  try { await stage(`${id} git clone`, () => gitNetwork(['clone', '--quiet', '--filter=blob:none', url, repository], { env })); }
  catch (error) {
    // The directory did not exist before this clone; a partial one would block the next attempt.
    await fs.promises.rm(repository, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      .catch(cleanup => log(`Remove the partial clone before retrying: ${repository} (${cleanup.code})`));
    throw error;
  }
}

function logPersona(persona) {
  log(persona.created
    ? `Profile-aware HeLa persona created for ${persona.profile}: ${persona.targetDir}`
    : `Existing persona preserved: ${persona.targetDir}`);
}

function copyMetadata(destination, plan) {
  fs.mkdirSync(path.join(destination, 'config/snapshots'), { recursive: true });
  fs.mkdirSync(path.join(destination, 'scripts'), { recursive: true });
  for (const name of fs.readdirSync(path.join(sourceRoot, 'scripts')).filter(name => /\.(mjs|sh)$/.test(name))) {
    fs.copyFileSync(path.join(sourceRoot, 'scripts', name), path.join(destination, 'scripts', name));
  }
  fs.copyFileSync(path.join(sourceRoot, 'package.json'), path.join(destination, 'package.json'));
  fs.copyFileSync(path.join(plan.metadataRoot, 'config/profiles.json'), path.join(destination, 'config/profiles.json'));
  atomicJson(path.join(destination, 'config/inventory.json'), plan.data);
  atomicJson(path.join(destination, 'config/snapshots/latest-stable.json'), plan.snapshot);
}

function assertPrefix(prefix) {
  if (!fs.existsSync(prefix)) { fs.mkdirSync(prefix, { recursive: true, mode: 0o700 }); return; }
  if (fs.lstatSync(prefix).isSymbolicLink()) throw new Error('Installation prefix must not be a symlink');
  if (!fs.readdirSync(prefix).length) return;
  for (const name of ['.hela-install.json', '.hela-install.pending.json']) {
    try {
      const marker = JSON.parse(fs.readFileSync(path.join(prefix, name), 'utf8'));
      if (marker.managedBy === 'hela-installer' && marker.format === 1) return;
    } catch {}
  }
  throw new Error(`Refusing unmanaged nonempty installation directory: ${prefix}`);
}

async function installSources(options, plan, { reuseBuilt = false } = {}) {
  const home = path.join(options.prefix, '.build-home');
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const env = isolatedBuildEnvironment(home), verified = [];
  let needle;
  let mirage;
  let npm;
  let rtk;
  const capabilities = profileCapabilities(plan.profile);
  if (capabilities.needle) log(`Capability Needle: selected by profile ${plan.profile.id}`);
  if (capabilities.mirage) log(`Capability Mirage: selected by profile ${plan.profile.id}`);
  const systemDeps = capabilities.tmux
    ? await provisionSystemDeps({ enabled: !options.withoutSystemDeps && !process.env.CI, nonInteractive: options.nonInteractive,
      nix: options.mode === 'nix', onStatus: message => log(message) })
    : { status: 'skipped', version: null, method: 'profile' };
  if (capabilities.tmux) log(`Capability tmux: ${systemDeps.status}${systemDeps.version ? ` (${systemDeps.version})` : ''}`);
  for (const id of plan.keys) {
    const spec = plan.data.inventory[id], repository = path.join(options.prefix, spec.dir.split('/')[0]);
    const directory = path.join(options.prefix, spec.dir), pin = plan.snapshot.servers[id];
    log(`Source/build ${id}`);
    if (!fs.existsSync(repository)) await cloneRepository(id, spec.repo, repository, env);
    else {
      if (fs.lstatSync(repository).isSymbolicLink()) throw new Error(`Refusing symlinked repository: ${id}`);
      if (!fs.existsSync(path.join(repository, '.git'))) throw new Error(`Not a Git repository: ${id}`);
      if (await gitQuery(['status', '--porcelain'], { cwd: repository, env })) throw new Error(`Refusing dirty repository: ${id}`);
    }
    if (await gitQuery(['remote', 'get-url', 'origin'], { cwd: repository, env }) !== spec.repo) throw new Error(`Repository origin mismatch: ${id}`);
    const target = options.dev ? pin.branch : spec.revision;
    const current = await gitQuery(['rev-parse', 'HEAD'], { cwd: repository, env });
    if (!options.dev && current === spec.revision) log(`Reusing source at pinned revision: ${id}`);
    else {
      await stage(`${id} git fetch`, () => gitNetwork(['fetch', '--quiet', 'origin', target], { cwd: repository, env }));
      const revision = await gitQuery(['rev-parse', 'FETCH_HEAD'], { cwd: repository, env });
      if (!options.dev && revision !== spec.revision) throw new Error(`Fetched revision mismatch: ${id}`);
      await stage(`${id} git checkout`, () => gitNetwork(['checkout', '--quiet', '--detach', revision], { cwd: repository, env }));
    }
    const revision = await gitQuery(['rev-parse', 'HEAD'], { cwd: repository, env });
    if (!fs.realpathSync(directory).startsWith(fs.realpathSync(repository) + path.sep) && fs.realpathSync(directory) !== fs.realpathSync(repository)) throw new Error(`Package escapes repository: ${id}`);
    spec.revision = revision;
    const pkg = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
    if (options.dev) spec.version = pkg.version;
    if (typeof pkg.version !== 'string' || pkg.version !== spec.version) throw new Error(`Package/snapshot version mismatch: ${id}`);
    if (id === 'hela-mitosis') {
      needle = await stage('Needle bootstrap', () => provisionNeedle(directory, options.withoutModel));
      if (needle?.ready) Object.assign(env, { NEEDLE_ENGINE_PATH: needle.enginePath, NEEDLE_MODEL_PATH: needle.modelPath });
    }
    if (id === 'hela-cytosol') mirage = await stage('Mirage bootstrap', () => provisionMirage(directory));
    if (!fs.existsSync(path.join(directory, 'package-lock.json'))) throw new Error(`Locked dependencies required: ${id}`);
    const built = fs.existsSync(path.join(directory, spec.entry));
    if (reuseBuilt && built) log(`Reusing verified build: ${id}`);
    else await installCell({ id, spec, directory, scripts: pkg.scripts, env, home, withoutModel: options.withoutModel, log, stage,
      readNpmMajor: async () => npm ??= await supervisedNpmMajor(env, options.prefix) });
    const digest = await stage(`${id} build digest`, () => artifactDigest(directory, spec.entry));
    verified.push({ id, revision, version: pkg.version, dir: spec.dir, entry: spec.entry, env: spec.env ?? [], digest });
    if (id === 'hela-nucleus') {
      rtk = await stage('RTK bootstrap', () => provisionRtk({ directory, enabled: !options.withoutSystemDeps, onStatus: message => log(message) }));
      log(`Capability rtk: ${rtk.status}${rtk.version ? ` (${rtk.version})` : ''}${rtk.path ? ` at ${rtk.path}` : ''}`);
    }
  }
  if (options.dev) {
    for (const server of verified) Object.assign(plan.snapshot.servers[server.id], { commit: server.revision, serverVersion: server.version });
    plan.snapshot.snapshot_version += '-dev';
  }
  copyMetadata(plan.ecosystemRoot, plan);
  let runtimeExecutable;
  if (options.mode === 'nix') {
    const link = path.join(options.prefix, 'nix-runtime');
    run('nix', ['build', `${path.join(options.prefix, 'hela-runtime')}#default`, '--out-link', link], { stdio: ['ignore', 'inherit', 'inherit'] });
    runtimeExecutable = path.join(link, 'bin/hela-runtime');
    if (!fs.existsSync(runtimeExecutable)) throw new Error('Nix runtime executable missing');
  }
  if (plan.keys.includes('hela-runtime')) await stage('Runtime tool catalog', () => runAsync(process.execPath,
    [path.join(plan.ecosystemRoot, 'scripts/generate-tool-catalog.mjs'), '--profile', options.profile],
    { env, stdio: ['ignore', 'inherit', 'inherit'], timeout: stageTimeouts.catalog }));
  for (const server of verified) {
    const result = await stage(`Verify ${server.id}`, () => probeMcp(path.join(options.prefix, server.dir, server.entry), {
      ecosystemRoot: plan.ecosystemRoot, profile: options.profile, runtime: server.id === 'hela-runtime',
      ...(runtimeExecutable && server.id === 'hela-runtime' ? { launch: { command: runtimeExecutable, args: [] } } : {}),
    }));
    if (result.serverInfo.version !== server.version) throw new Error(`MCP version mismatch: ${server.id}`);
    if (server.id === 'hela-runtime' && result.discoveryBootedCells.length) throw new Error('Runtime eagerly started cells during discovery');
    if (server.id === 'hela-runtime') {
      const http = await stage(`Verify ${server.id} over HTTP`, () => probeMcp(path.join(options.prefix, server.dir, server.entry), { ecosystemRoot: plan.ecosystemRoot, profile: options.profile,
        runtime: true, transport: 'http', ...(runtimeExecutable ? { launch: { command: runtimeExecutable, args: [] } } : {}) }));
      if (http.serverInfo.version !== server.version || http.tools.length !== result.tools.length || http.discoveryBootedCells.length) throw new Error('Runtime HTTP discovery failed parity');
      server.httpReady = true;
    }
    server.tools = result.tools.length;
    log(`Verified ${server.id}: ${server.tools} tools`);
  }
  return { servers: verified, runtimeExecutable, needle, mirage, rtk, systemDeps };
}

async function installDocker(options, plan) {
  run('docker', ['info', '--format', '{{.ServerVersion}}']);
  run('docker', ['compose', 'version']);
  const context = fs.mkdtempSync(path.join(os.tmpdir(), 'hela-docker-build-'));
  try {
    const bootstrap = path.join(context, 'bootstrap');
    copyMetadata(bootstrap, plan);
    fs.copyFileSync(path.join(sourceRoot, 'Dockerfile'), path.join(context, 'Dockerfile'));
    const image = options.image || `hela-ecosystem:${options.profile}-${plan.snapshot.snapshot_version}`;
    if (!/^[a-z0-9][a-z0-9._/:-]*$/.test(image)) throw new Error('Invalid Docker image name');
    run('docker', ['build', '--tag', image, '--build-arg', `HELA_PROFILE=${options.profile}`, '--build-arg', `HELA_WITHOUT_MODEL=${options.withoutModel ? 1 : 0}`, context],
      { stdio: ['ignore', 'inherit', 'inherit'], timeout: 1800000 });
    const imageId = run('docker', ['image', 'inspect', '--format', '{{.Id}}', image]);
    if (!/^sha256:[a-f0-9]{64}$/.test(imageId)) throw new Error('Invalid built Docker image ID');
    const { checkContainerInstallation } = await import('./doctor-installation.mjs');
    const systemDeps = profileCapabilities(plan.profile).tmux
      ? { status: 'present', version: null, method: 'docker-image' }
      : { status: 'skipped', version: null, method: 'profile' };
    const manifest = { mode: options.mode, profile: options.profile, image, imageId, ecosystemRoot: plan.ecosystemRoot, systemDeps,
      servers: plan.keys.map(id => { const s = plan.data.inventory[id]; return { id, dir: s.dir, entry: s.entry, revision: s.revision, version: s.version, env: s.env ?? [] }; }) };
    const report = await checkContainerInstallation(manifest);
    if (report.status !== 'READY') throw new Error(`Docker MCP verification failed: ${report.error || report.cleanupError || JSON.stringify(report.servers.filter(s => s.status !== 'READY'))}`);
    const selected = (options.mode === 'docker-runtime' ? ['hela-runtime'] : plan.profile.servers).map(id => plan.data.inventory[id]);
    atomicJson(path.join(options.prefix, 'compose.json'), composeConfiguration(selected, imageId, options.profile, options));
    return { servers: manifest.servers, image, imageId, systemDeps };
  } finally { fs.rmSync(context, { recursive: true, force: true }); }
}

const FRAGMENT_EXTENSIONS = { codex: 'toml', hermes: 'yaml', openclaw: 'json' };

/**
 * Name the file the harness actually reads and the trap that makes a registration look
 * persistent while it is not. The installer still never writes the live client config.
 */
function logRegistration(client, manifest) {
  const target = clientConfigTarget(client);
  if (!target) return;
  log(`Persistent target: ${target.path} (${target.keyPath}.hela-runtime)`);
  const node = manifest.node || process.execPath;
  const launcher = path.join(manifest.ecosystemRoot, 'scripts', 'launch.mjs');
  const render = command => command.map(value => /[\s"]/u.test(value) ? JSON.stringify(value) : value).join(' ');
  if (['runtime', 'nix', 'docker-runtime'].includes(manifest.mode)) {
    if (client === 'hermes') log(`Register on the harness host: ${render(['hermes', 'mcp', 'add', 'hela-runtime', '--command', node, '--args', launcher, 'hela-runtime'])}`);
    else if (client === 'openclaw') log(`Register on the harness host: ${render(['openclaw', 'mcp', 'set', 'hela-runtime', JSON.stringify({ command: node, args: [launcher, 'hela-runtime'] })])}`);
    else if (client === 'claude') log(`Register from the host shell: ${render(['claude', 'mcp', 'add', '-s', 'user', 'hela-runtime', '--', node, launcher, 'hela-runtime'])}`);
    else if (client === 'codex') log(`Register from the host shell: ${render(['codex', 'mcp', 'add', 'hela-runtime', '--', node, launcher, 'hela-runtime'])}`);
    else log(`Merge the hela-runtime entry into ${target.path} or re-run with --register.`);
  } else {
    log(`Register the profile's cells from this fragment on the harness host; this installer never writes ${target.path}.`);
  }
  if (target.note) log(`Session scope: ${target.note}`);
}

function logDurability(prefix, workspace) {
  log(`Durability: ${prefix} and ${workspace} must outlive the client session; a discarded agent sandbox takes the installation and any unmerged fragment with it.`);
}

async function generateFragment(options, manifest) {
  const selected = (options.clients ?? [options.client]).filter(name => name !== 'skip');
  if (!selected.length) return;
  for (const client of selected) {
    const suffix = FRAGMENT_EXTENSIONS[client] ?? 'json';
    const out = path.resolve(options.out || path.join(options.prefix, `client-${client}-${Date.now()}.${suffix}`));
    if (fs.existsSync(out)) throw new Error('Refusing to overwrite an existing configuration fragment');
    fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
    const args = [path.join(sourceRoot, 'scripts/generate-config.mjs'), '--profile', options.profile, '--client', client,
      '--root', manifest.ecosystemRoot, '--mode', options.mode, '--prefix', options.prefix, '--out', out];
    if (options.transport === 'http') args.push('--url', `http://127.0.0.1:${options.port}/mcp`);
    run(process.execPath, args, { stdio: ['ignore', 'inherit', 'inherit'] });
    fs.chmodSync(out, 0o600);
    log(`Client fragment: ${out}. Review and merge it; live client files were not changed.`);
    logRegistration(client, manifest);
  }
  logDurability(manifest.prefix, manifest.workspace);
  if (!options.register) return;
  const failed = [];
  for (const client of selected) {
    const registration = registerClient({ client, manifest, onStatus: message => log(message) });
    log(`Registration (${client}): ${registration.status}${registration.detail ? ` — ${registration.detail}` : ''}`);
    if (registration.backup) log(`Registration backup (${client}): ${registration.backup}`);
    if (registration.status === 'failed') failed.push(`${client}: ${registration.detail}`);
  }
  if (failed.length) throw new Error(`Harness registration failed (${failed.join('; ')}). The installation and fragments are still on disk.`);
}

async function switchMode(options) {
  if (!options.prefix || !fs.existsSync(path.join(options.prefix, '.hela-install.json'))) throw new Error('Mode switching requires an existing managed --prefix');
  const existing = readInstallation(options.prefix);
  if (fs.existsSync(path.join(options.prefix, '.hela-install.pending.json'))) throw new Error('An incomplete installation is pending; finish or remove it before switching modes');
  if (existing.mode === options.mode) throw new Error(`Installation already uses mode ${existing.mode}; pass a different --mode`);
  const transport = options.transportProvided ? options.transport : (existing.transport ?? 'stdio');
  const port = options.portProvided ? options.port : (existing.port ?? 8080);
  if (transport === 'http' && !['runtime', 'docker-runtime', 'nix'].includes(options.mode)) {
    throw new Error('HTTP transport requires runtime, docker-runtime, or nix; switch transport separately after choosing a runtime mode');
  }
  if (options.mode === 'nix' && !process.env.IN_NIX_SHELL) {
    const args = [path.join(sourceRoot, 'scripts/install.mjs'), 'mode', '--mode', 'nix', '--root', options.root, '--prefix', options.prefix,
      '--client', options.client, '--transport', transport, '--port', String(port), '--non-interactive'];
    if (options.out) args.push('--out', options.out);
    if (options.image) args.push('--image', options.image);
    if (options.withoutModel) args.push('--without-model');
    if (options.withoutSystemDeps) args.push('--without-system-deps');
    run('nix', ['develop', sourceRoot, '--command', 'node', ...args], { stdio: 'inherit', timeout: 3600000 });
    return;
  }
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node 22+ is required; use nix for a pinned toolchain');
  const installedRoot = path.join(options.prefix, 'hela-mcp-ecosystem');
  if (!fs.existsSync(path.join(installedRoot, 'config/inventory.json'))) throw new Error('Installation metadata is missing; rerun the installer');
  const plan = installationPlan({ ...options, root: installedRoot, profile: existing.profile, snapshot: 'latest-stable',
    workspace: existing.workspace, transport, port });
  if (options.out && fs.existsSync(path.resolve(options.out))) throw new Error('Refusing to overwrite an existing configuration fragment');
  const lock = path.join(options.prefix, '.hela-install.lock');
  const descriptor = fs.openSync(lock, 'wx', 0o600);
  const pending = path.join(options.prefix, '.hela-install.pending.json');
  try {
    atomicJson(pending, { managedBy: 'hela-installer', format: 1, profile: existing.profile, mode: options.mode, switchingFrom: existing.mode });
    copyMetadata(plan.ecosystemRoot, plan);
    const family = modeFamily(options.mode);
    const installed = family === 'docker'
      ? await installDocker({ ...options, profile: existing.profile, transport, port }, plan)
      : await installSources({ ...options, profile: existing.profile, transport, port }, plan, { reuseBuilt: true });
    const persona = scaffoldPersonaIfMissing({ profile: existing.profile, workspaceDir: existing.workspace ?? options.workspace, root: plan.metadataRoot });
    logPersona(persona);
    for (const server of installed.servers) fs.mkdirSync(path.join(options.prefix, 'data', server.id), { recursive: true, mode: 0o700 });
    const manifest = { managedBy: 'hela-installer', format: 1, mode: options.mode, profile: existing.profile,
      snapshot: plan.snapshot.snapshot_version, dev: existing.dev ?? false, ecosystemRoot: plan.ecosystemRoot, prefix: options.prefix,
      workspace: existing.workspace ?? options.workspace, transport, port, withoutModel: Boolean(options.withoutModel), persona, createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(), node: process.execPath, ...installed };
    if (family !== 'docker') { delete manifest.image; delete manifest.imageId; }
    if (options.mode !== 'nix') delete manifest.runtimeExecutable;
    const manifestPath = path.join(options.prefix, '.hela-install.json');
    const previousManifest = fs.readFileSync(manifestPath);
    atomicJson(manifestPath, manifest);
    if (family !== 'docker' && fs.existsSync(path.join(options.prefix, 'compose.json'))) fs.unlinkSync(path.join(options.prefix, 'compose.json'));
    fs.unlinkSync(pending);
    const { checkInstallation } = await import('./doctor-installation.mjs');
    const report = await checkInstallation(options.prefix);
    if (report.status !== 'READY') {
      fs.writeFileSync(manifestPath, previousManifest, { mode: 0o600 });
      atomicJson(pending, { managedBy: 'hela-installer', format: 1, profile: existing.profile, mode: existing.mode, failedSwitchTo: options.mode });
      const failed = report.servers.filter(server => server.status !== 'READY').map(server => `${server.id}: ${server.error}`).join('; ');
      throw new Error(`Mode switch verification failed: ${report.error ?? failed ?? 'unknown error'}. The previous manifest was restored; run doctor.`);
    }
    await generateFragment({ ...options, mode: options.mode, profile: existing.profile, transport, port }, manifest);
    log(`READY ${options.mode}/${existing.profile} from ${existing.mode}. Data directories were preserved. Doctor: node setup.mjs doctor --prefix ${JSON.stringify(options.prefix)}`);
    if (transport === 'http') log(`HTTP listener is not auto-started. Start: ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(plan.ecosystemRoot, 'scripts/launch.mjs'))} hela-runtime`);
  } finally { fs.closeSync(descriptor); fs.unlinkSync(lock); }
}

async function main() {
  const options = parseOptions(process.argv.slice(2), sourceRoot);
  if (options.help) { console.log(help); return; }
  if (options.command === 'mode') { await switchMode(options); return; }
  if (options.url) throw new Error('--url is for doctor; use --transport http to install an HTTP runtime');
  if (!options.nonInteractive && process.stdin.isTTY && process.argv.length === 2) {
    const input = createInterface({ input: process.stdin, output: process.stdout });
    try {
      options.profile = (await input.question('Profile [minimal]: ')).trim() || options.profile;
      options.mode = (await input.question(`Mode (${modes.join(', ')}) [individual]: `)).trim() || options.mode;
      options.client = (await input.question(`Client (${clients.join(', ')}) [skip]: `)).trim() || options.client;
    } finally { input.close(); }
    Object.assign(options, parseOptions(['--profile', options.profile, '--mode', options.mode, '--client', options.client], sourceRoot));
  }
  if (options.mode === 'nix' && !process.env.IN_NIX_SHELL) {
    const args = [path.join(sourceRoot, 'scripts/install.mjs'), '--mode', 'nix', '--profile', options.profile,
      '--root', options.root, '--prefix', options.prefix, '--workspace', options.workspace, '--client', options.client,
      '--snapshot', options.snapshot, '--non-interactive'];
    args.push('--transport', options.transport, '--port', String(options.port));
    for (const flag of ['dev', 'reconfigure']) if (options[flag]) args.push(`--${flag}`);
    if (options.withoutModel) args.push('--without-model');
    if (options.withoutSystemDeps) args.push('--without-system-deps');
    if (options.out) args.push('--out', options.out);
    run('nix', ['develop', sourceRoot, '--command', 'node', ...args], { stdio: 'inherit', timeout: 3600000 });
    return;
  }
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node 22+ is required; use --mode nix for a pinned toolchain');
  const plan = installationPlan(options);
  if (options.out && fs.existsSync(path.resolve(options.out))) throw new Error('Refusing to overwrite an existing configuration fragment');
  if (fs.existsSync(path.join(options.prefix, '.hela-install.json'))) {
    const existing = readInstallation(options.prefix);
    if (existing.profile !== options.profile || existing.mode !== options.mode) throw new Error('Use a different prefix for a different installation mode/profile');
  }
  if (options.reconfigure) {
    const manifest = readInstallation(options.prefix);
    if (manifest.profile !== options.profile || manifest.mode !== options.mode) throw new Error('Existing installation mode/profile mismatch');
    if (options.transport !== (manifest.transport ?? 'stdio') || options.port !== (manifest.port ?? 8080)) throw new Error('Reconfiguration cannot change transport/port; rerun installation with the new settings');
    const { checkInstallation } = await import('./doctor-installation.mjs');
    if ((await checkInstallation(options.prefix)).status !== 'READY') throw new Error('Existing installation is not ready; run doctor');
    await generateFragment(options, manifest);
    return;
  }
  assertPrefix(options.prefix);
  const lock = path.join(options.prefix, '.hela-install.lock');
  const descriptor = fs.openSync(lock, 'wx', 0o600);
  try {
    atomicJson(path.join(options.prefix, '.hela-install.pending.json'), { managedBy: 'hela-installer', format: 1, profile: options.profile, mode: options.mode });
    fs.mkdirSync(options.workspace, { recursive: true });
    copyMetadata(plan.ecosystemRoot, plan);
    const installed = options.mode.startsWith('docker') ? await installDocker(options, plan) : await installSources(options, plan);
    const persona = scaffoldPersonaIfMissing({ profile: options.profile, workspaceDir: options.workspace, root: plan.metadataRoot });
    logPersona(persona);
    for (const server of installed.servers) fs.mkdirSync(path.join(options.prefix, 'data', server.id), { recursive: true, mode: 0o700 });
    const manifest = { managedBy: 'hela-installer', format: 1, mode: options.mode, profile: options.profile,
      snapshot: plan.snapshot.snapshot_version, dev: options.dev, ecosystemRoot: plan.ecosystemRoot, prefix: options.prefix,
      workspace: options.workspace, transport: options.transport, port: options.port, withoutModel: Boolean(options.withoutModel), persona, createdAt: new Date().toISOString(), node: process.execPath, ...installed };
    atomicJson(path.join(options.prefix, '.hela-install.json'), manifest);
    await generateFragment(options, manifest);
    fs.unlinkSync(path.join(options.prefix, '.hela-install.pending.json'));
    log(`READY ${options.mode}/${options.profile}. Doctor: node setup.mjs doctor --prefix ${JSON.stringify(options.prefix)}`);
    if (options.transport === 'http') log(`HTTP listener is not auto-started. Start: ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(plan.ecosystemRoot, 'scripts/launch.mjs'))} hela-runtime`);
  } finally { fs.closeSync(descriptor); fs.unlinkSync(lock); }
}

main().catch(error => { console.error(`[hela-install] ERROR: ${error.message}`); process.exitCode = 1; });
