# Installation modes and doctor

![Blotcat assembling a selected profile into a managed runtime](../assets/blotcat-installation.png)

The installer supports eight profiles through five modes: `individual`, `runtime`, `docker`, `docker-runtime`, and `nix`. Runtime-based modes support stdio and Streamable HTTP. A mode selects the execution mechanism; a profile selects eligible cells.

On a clean selected workspace, installation creates a profile-aware HeLa persona under `agent_persona/` and links `AGENTS.md`, `CLAUDE.md`, and `GEMINI.md` to its session entrypoint. Frea and Mema are Azzar's personal AI assistant personas: Frea contributes autonomous technical execution and adaptive judgment, while Mema contributes security, credential boundaries, reproducibility, and continuity. HeLa is a distributable synthesis of those operating principles; it does not copy their private persona files, memories, biography, credentials, paths, or identifiers. Existing `agent_persona/`, `AGENTS.md`, `CLAUDE.md`, or `GEMINI.md` files are preserved and never overwritten automatically.

Capability setup follows the selected profile. Every canonical profile includes Mitosis, so Needle 3 is provisioned unless `--without-model` is explicitly passed. Profiles containing Cytosol (`dev-workspace`, `research`, `web-devops`, and `all`) also provision the managed Mirage Python bridge and its `cactus-compute[vision]` dependency. Profiles containing Nucleus or Ribosome check for tmux; when missing, the installer asks before installing it through the platform package manager. `HELA_SYSTEM_DEPS_INSTALL=1` opts into that install without a prompt, including with `--non-interactive`, after the sudo availability check. CI always skips system dependency installation, and `--without-system-deps` overrides the opt-in. Existing tmux versions are never upgraded; versions older than 1.8 are reported as incompatible. Docker images and the Nix devShell provide tmux themselves. Native Windows has no supported tmux build, so the installer records `unsupported` there without running any probe.

Profiles containing Nucleus also bootstrap RTK during installation, instead of waiting for the first command that Nucleus would rewrite. The installer imports the pinned cell's own `build/rtk.js` in a separate worker process, so the version, checksums, and managed directory stay owned by that cell: `terminal-mcp` pins one RTK release per platform, verifies its SHA-256, and installs it under `$XDG_DATA_HOME/hela/rtk/bin` on POSIX or `%LOCALAPPDATA%\Hela\rtk\bin` on Windows. `RTK_BIN` and `RTK_INSTALL_DIR` are honoured, `HELA_RTK_INSTALL=1` runs the bootstrap under CI, and `--without-system-deps` skips it. The whole bootstrap has a 120-second limit, after which the worker and everything it started are stopped. A failed download or an expired limit never fails the installation: it is recorded as `skipped`, commands stay unoptimised, and `doctor` reports the state it found.

On native Windows, Nucleus is installed with `npm ci --ignore-scripts` and then built once. Its only dependency install scripts compile optional accelerators for `ssh2` (`cpu-features` and the `ssh2` crypto binding), and that step searches for Visual Studio and Node headers without a timeout. `ssh2` uses its JavaScript implementation instead: SSH works, though large encrypted transfers may be slower. The reviewed install-script check still runs first, and other cells and platforms keep their install scripts.

Each long stage logs when it starts and how long it took; Git, npm, RTK, catalog and verification stages also report every 30 seconds while they run. The Mirage setup does not, because it runs Python synchronously. Source, dependency and build stages have a deadline; on expiry or Ctrl-C the installer stops the whole process tree before it exits. Managed Git never prompts and does not use credential helpers, and a transfer that stays below 1 kB/s for a minute is abandoned.

See [local acceptance evidence](installation-acceptance.md) for the tested mechanisms, real client connections, persistence checks, and platform/integration boundaries.

## Requirements and boundaries

- Use Node 22+ and Git. Native modules need Python, make, a C/C++ compiler, and platform headers. `--mode nix` supplies a pinned development toolchain and packages the runtime with Nix.
- Dependency setup runs behind an HTTPS proxy when `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` or `ALL_PROXY` (lowercase forms included) and `NODE_EXTRA_CA_CERTS` are set before `setup.mjs` starts. Those variables are forwarded unchanged to the Git and npm subprocesses; `NODE_TLS_REJECT_UNAUTHORIZED` and unrelated host secrets are never inherited, and credential-bearing URLs are scrubbed from failure output.
- Docker modes require a working Docker daemon and Compose v2. Their images build the selected cells from pinned source; they do not require host npm dependencies or per-cell Dockerfiles.
- The installer and maintenance commands are Node-first and run on Linux, macOS, and native Windows. Use `node setup.mjs` on Unix-like systems, `.\setup.ps1` in PowerShell, or `setup.cmd` in Command Prompt. The Bash files remain compatibility shims; Nix mode still requires a Unix-compatible Nix environment such as WSL.
- The repository build, test, clean, and update runners use Node scripts, including the Windows `npm.cmd` executable where required. The installer, its rollback, and those runners share one mapping: `npm.cmd` through the shell on Windows, `npm` directly elsewhere, because Node refuses to spawn a `.cmd` file without a shell. Native Windows cold-install acceptance is still a separate verification boundary; optional browser, Android, Blender, provider, and client integrations remain platform-specific.
- The pinned local Needle engine/model is installed by default on Linux x86_64/ARM64, macOS ARM64, and Windows x64/ARM64. `--without-model` explicitly selects core MCP without that integration; it remains available for platforms without a pinned engine. Assets are fetched from an immutable upstream revision, checksum-verified, and accompanied by their license.
- Mirage profiles require Python 3.9+ and network access during installation so the installer can create `browser-mcp/user_data/mirage/.venv` and install `cactus-compute[vision]`. The generated launcher passes the managed Mirage Python path to Cytosol and to the runtime when Cytosol is part of the selected profile. Mirage weights are downloaded and cached by Cactus on first image analysis.
- Chromium/browser services, Android devices/ADB, Blender/its bridge, provider credentials, and GUI client authentication remain separate integration requirements. `READY` does not certify those operations or provide an OS sandbox.

Installation does not start a persistent service, replace existing repositories, or rewrite live client settings. For profiles containing Nucleus or Ribosome, tmux installation requires interactive consent or the explicit environment opt-in above. The RTK bootstrap needs no privilege and writes only to the user-local managed directory. Endpoint security and credential rotation are not changed by this installer.

<!-- hela:installer-flags:start -->
<!-- Generated by scripts/generate-docs.mjs from scripts/installation.mjs. -->
| Flag | Description |
| --- | --- |
| `--profile VALUE` | Any of the eight canonical profiles (default minimal) |
| `--mode VALUE` | Select the installation mode. |
| `--client VALUE` | Client list (comma-separated), auto, or skip; writes fragments, never live files (default skip) |
| `--prefix VALUE` | Managed installation directory; existing unmanaged directories are refused |
| `--root VALUE` | Metadata source checkout (default this checkout) |
| `--snapshot VALUE` | Exact snapshot (default latest-stable) |
| `--out VALUE` | Explicit generated fragment destination; refuses existing files |
| `--workspace VALUE` | Workspace exposed to installed tools (default PREFIX/workspace) |
| `--image VALUE` | Docker image tag override |
| `--system VALUE` | Target system hint: `any`, `gui`, or `headless`. |
| `--transport VALUE` | Runtime transport: stdio or HTTP. |
| `--port VALUE` | HTTP listener port (default 8080) |
| `--url VALUE` | Doctor URL for a running HTTP endpoint. |
| `--non-interactive` | No prompts; missing/invalid arguments fail immediately |
| `--runtime` | Alias for runtime, or docker-runtime with --mode docker |
| `--with-runtime` | Also build runtime with an individual installation |
| `--reconfigure` | Generate a new fragment from a verified existing installation |
| `--dev` | Explicitly follow each snapshot's branch instead of its pin |
| `--json` | Emit doctor output as JSON. |
| `--help` | Show help |
| `-h` | Alias for `--help`. |
| `--without-model` | Explicitly omit the local Needle engine/model (core MCP only) |
| `--without-system-deps` | Skip tmux probing/installation and the RTK bootstrap. |
| `--register` | Register hela-runtime with the harness CLI (hermes, openclaw) |
| `--nix` | Alias for `--mode nix`. |
<!-- hela:installer-flags:end -->

## Measure persona and discovery payload size

Run `node scripts/measure-overhead.mjs --profile <id>` to print the generated base persona size and a profile's schema discovery projection in UTF-8 bytes. The projection uses each selected cell's first (default feature) catalog variant, namespace-qualified tool names, and compact JSON; it excludes JSON-RPC framing and runtime-only aliases. The rough token estimate uses `ceil(UTF-8 bytes / 4)`, not a model tokenizer, so treat the byte counts as reproducible and the token counts as an explicit approximation.

## Managed layout

Default prefix: `${XDG_DATA_HOME:-$HOME/.local/share}/hela/installations/<profile>-<mode>`. Use `--prefix /absolute/path` to choose another directory.

Each prefix contains its own ecosystem metadata, sibling source repositories, verified installation manifest, workspace, private data directories, and generated client fragments. Plastid is cloned at the repository root and built from `ll3m-mcp/brain`.

The installer refuses unmanaged nonempty prefixes, dirty repositories, symlinked repositories, origin/pin/version mismatches, failed installs/builds, and existing explicit output files. A failed install retains a pending marker; doctor and launchers will not treat it as ready. Re-running the same installation performs locked dependency installation, rebuilds, and verifies it again. Existing data is not restored, reset, or deleted.

## Individual servers

```bash
node setup.mjs --mode individual --profile dev-workspace --client opencode --non-interactive
node setup.mjs doctor --mode individual --profile dev-workspace
```

Merge the generated private fragment into the client file after review. Native client entries start an installed launcher, which selects the correct executable, workspace, and persistent data directory. Hermes and OpenClaw also need the fragment in their own persistent config; see [installing from an agent harness](#installing-from-an-agent-harness-hermes-openclaw). Unrelated client/provider settings are preserved because the installer never overwrites them.

## Single stdio runtime

```bash
node setup.mjs --mode runtime --profile dev-workspace --client codex --non-interactive
node setup.mjs doctor --mode runtime --profile dev-workspace
```

`--runtime` is an alias for `--mode runtime`. `--with-runtime` additionally builds the daemon for an individual installation without switching its client fragment to one connection.

The selected-profile catalog is generated from fresh probes. Runtime verification checks exact cold catalog parity and zero cell startup, including its HTTP transport. The first actual cell call starts only its target.

## Multiple clients and auto-detection

`--client` accepts one name, a comma list, repeated flags, or `auto`. `--client cursor,hermes,openclaw` writes one private fragment per client in the same install; `--client auto` expands to every client whose config file or CLI exists on this machine (for example `~/.cursor/mcp.json`, `~/.claude.json`, `~/.config/zed/settings.json`, `$CODEX_HOME/config.toml`, `$HERMES_HOME/config.yaml`, or a `hermes`/`openclaw` binary on `PATH`) and fails when nothing is detected. `skip` means "write no fragment" and is dropped when combined with real targets. `--out` stays single-client.

`--register` follows the same selection: with several clients it registers each one and reports a status per client. Clients with a native writer (`hermes`, `openclaw`, `claude`, `codex`) are registered through their own CLI; `cursor`, `gemini`, `antigravity`, `opencode`, `kilo`, and `zed` are strict-JSON merges (next section). `doctor --hosts` now reads the config files of all ten host applications (nine clients plus Gemini's second path) and adds the two harness rows.

## Installing from an agent harness (Hermes, OpenClaw)

`--client hermes` and `--client openclaw` emit the format each harness reads: YAML `mcp_servers` for `$HERMES_HOME/config.yaml` (default `~/.hermes/config.yaml`, `%LOCALAPPDATA%\hermes` on native Windows) and JSON `mcp.servers` for `$OPENCLAW_CONFIG_PATH` (default `~/.openclaw/openclaw.json`; `OPENCLAW_HOME`, `OPENCLAW_PROFILE`/`--profile` move it). Both are stdio-only in this release; HTTP fragments stay rejected until a real harness connection is verified. Like every other client, the installer writes only a private fragment and never edits the live harness file.

Both harnesses spawn MCP servers themselves, so a registration survives only if it lands in the config the harness host reads and if the install it points at survives the session. The installer prints the fragment path, the persistent target, the host-side `hermes mcp add` / `openclaw mcp add` form, and this durability contract. Installs run inside a disposable harness sandbox must use `--prefix` and `--workspace` on a volume that outlives the session, or be repeated from the host; a discarded sandbox takes the prefix, the workspace, and any unmerged fragment with it.

Scope traps make a registration look persistent when it is not: OpenClaw's composer "This session" scope saves the server disabled globally with a session-only override, and `/debug set` is memory-only; use the host CLI or the Gateway config instead, and restart or reload after editing. `hermes mcp add` probes the server and, on a non-TTY agent terminal, answers its own tool prompt with "Cancelled." and saves nothing — register from the harness host shell or edit `config.yaml`, then reload MCP. Hermes profiles (`-p`/`HERMES_HOME`) and an OpenClaw profile keep separate config files, and a Dockerized harness needs its state volume mounted.

```bash
node setup.mjs --mode runtime --profile dev-workspace --client hermes --non-interactive
node setup.mjs --mode runtime --profile dev-workspace --client openclaw --non-interactive
```

Merge one `hela-runtime` entry, not one server per cell; keep the generated fragment private because it can contain supplied provider keys.

`--register` turns the merge into one opt-in step for any client with a persistent config, not only these two. For harnesses it asks the harness's own writer (`hermes mcp add …` with its prompts answered on stdin, `openclaw mcp set hela-runtime …`); for `claude` and `codex` it runs `claude mcp add -s user …` and `codex mcp add …`; for `cursor`, `gemini`, `antigravity`, `opencode`, `kilo`, and `zed` it merges the entry into their strict-JSON config (preserving unrelated keys, refusing commented/JSONC files and falling back to the printed fragment). Every path copies the existing config to a `*.hela-<timestamp>.bak` file first and reads the entry back (`hermes mcp get` or `hermes config get`, `openclaw mcp show`, `claude mcp get`, `codex mcp get`, or the merged JSON). Do not use `hermes config set mcp_servers.<name> '<json>'` by hand: the live CLI stores the payload as a YAML string and cannot start the server from it. It reports `registered` only when the read-back names the managed launcher, `unverified` when the harness wrote but did not confirm, and fails the command when the harness rejects the entry. It registers the single runtime entry, so it requires `--mode runtime` or `--mode nix`; provider keys are not passed on the command line and stay in the harness environment or vault. Native Windows harness CLIs are `.cmd` shims with unsafe argument quoting, so `--register` skips there and prints the command to run instead. `doctor --hosts` asks the same CLIs and reports an advisory row; a missing registration is never treated as an unhealthy core installation.

## Docker: separate cells or runtime

```bash
node setup.mjs --mode docker --profile dev-workspace --client cursor --non-interactive
node setup.mjs doctor --mode docker --profile dev-workspace

node setup.mjs --mode docker-runtime --profile dev-workspace --client opencode --non-interactive
node setup.mjs doctor --mode docker-runtime --profile dev-workspace
```

`--client docker` remains a shortcut for a Docker installation with Compose output. Use `--runtime` with it for the aggregated daemon. Both Docker modes build one profile image; client entries call Docker directly with the immutable image ID, launching separate cell containers or one runtime container. Those stdio clients do not need a host Node runtime after installation. `compose.json` provides the equivalent Compose services.

Filesystem, terminal, and process tools operate inside the container and explicitly mounted workspace. Host SSH keys, device access, external browser engines, and Blender bridges are not silently copied or granted; configure those integrations deliberately.

Stdio needs attached stdin, not published ports. Compose services have `stdin_open: true`, no TTY, and persistent named volumes. Use `docker compose -f /path/to/compose.json run --rm --no-deps -T <service>` for an attached stdio connection; `up -d` alone does not connect an MCP client to stdio.

Doctor starts uniquely named temporary containers with no host data/vault mounts or inherited provider keys, verifies actual MCP replies and image source provenance, and removes those containers. It does not stop existing containers or clean global images/volumes.

## Nix runtime

```bash
node setup.mjs --mode nix --profile dev-workspace --client opencode --non-interactive
node setup.mjs doctor --mode nix --profile dev-workspace
```

Nix supplies the pinned Node/native-build toolchain for cell builds and builds the runtime package. The installation's `nix-runtime` output link is retained as a GC root. This is a packaged runtime plus locked cell builds, not a claim that all ten cells are independent Nix derivations. Keep private files untracked; Git-backed flake references exclude ignored credentials and data from Nix source copies.

## HTTP runtime

```bash
node setup.mjs --mode runtime --profile dev-workspace --transport http --port 8080 --client codex --non-interactive
# Start the installed launcher explicitly; its path is printed by setup:
node /path/to/prefix/hela-mcp-ecosystem/scripts/launch.mjs hela-runtime
node setup.mjs doctor --url http://127.0.0.1:8080/mcp --json
```

The same transport flags work with `--mode nix` and `--mode docker-runtime`. HTTP listeners bind to loopback on the host. Docker publishes only `127.0.0.1:<port>`; `compose.json` includes the HTTP command and port mapping. Explicitly start it with Compose `up -d` if desired.

HTTP fragments are supported for OpenCode, Kilo, Codex, Cursor, Hermes, and OpenClaw. Hermes takes a bare `url` entry (Streamable HTTP is its default); OpenClaw needs `url` plus `transport: "streamable-http"`, because a bare `url` there means SSE. Other client backends fail clearly rather than emit unverified HTTP syntax; use `--client skip` and configure their MCP URL manually. No listener is auto-started during installation. Doctor's private HTTP probe does not substitute for checking the running URL.

## Updates and automatic checks

Managed installations use the immutable `latest-stable` snapshot as their update contract. The controller compares exact cell revisions and declared package versions before changing anything; it does not follow moving cell branches and it never edits live client configuration.

Check an installation without changing it:

```bash
node setup.mjs update check --prefix /path/to/prefix
```

Apply a reviewed update explicitly:

```bash
node setup.mjs update check --prefix /path/to/prefix
node setup.mjs update apply --prefix /path/to/prefix --confirm
node setup.mjs doctor --prefix /path/to/prefix --json
```

An apply stages the release through the same pinned installer used for a clean install, records the previous manifest and release in `<prefix>/.hela-update/rollback-<timestamp>/`, and restores the previous source revisions if verification fails. A successful result includes `restartRequired: true`; restart the runtime and MCP client before using the new build. `--confirm` is mandatory for both the CLI and the runtime agent's `hela.update.apply` tool.

Automatic checks are opt-in and check-only. They do not apply releases, restart services, or alter client files:

```bash
node setup.mjs update auto-check enable --prefix /path/to/prefix --interval-hours 24
node setup.mjs update auto-check status --prefix /path/to/prefix
node setup.mjs update auto-check disable --prefix /path/to/prefix
```

The controller installs a systemd user timer on Linux, a launchd agent on macOS, or a Windows Task Scheduler job on native Windows. The scheduled command only writes the private `.hela-update-check.json` result cache. Network failures are reported as `unknown` and never trigger a mutation. Use `--json` for an agent or monitoring integration; remote metadata must use HTTPS and repository pins remain commit-validated.

## Snapshots, reconfiguration, and failures

```bash
node setup.mjs --mode runtime --profile minimal --snapshot v1.5.1 --client skip --non-interactive
node setup.mjs --reconfigure --prefix /path/to/existing/prefix --client zed --non-interactive
node setup.mjs doctor --prefix /path/to/existing/prefix --json
```

Snapshots must declare exact commits and server versions. Incomplete historical metadata is rejected, not silently ignored. `--dev` follows recorded branches for host modes and records the resolved revisions/versions; Docker requires pinned snapshots. Optional provider keys are read from environment, not command-line secret flags. Generated fragments can contain those supplied credentials and are written with private permissions.

Reconfiguration infers the existing mode/profile/transport from an explicit prefix and only generates another fragment. To change transport or port, rerun installation with the new settings; a stdio fragment must not point at an HTTP-only launcher.

## Switch modes in place

`node setup.mjs mode` converts an existing managed installation to another execution mechanism without creating a second prefix or discarding data:

```bash
node setup.mjs mode --prefix /path/to/existing/prefix --mode runtime --non-interactive
node setup.mjs doctor --prefix /path/to/existing/prefix --json
node setup.mjs mode --prefix /path/to/existing/prefix --mode docker-runtime --client opencode --non-interactive
```

Every mode is a valid target: `individual`, `runtime`, `docker`, `docker-runtime`, and `nix`. The profile, snapshot, workspace, and `data/` directories are preserved; only the artifacts the target mode needs are built. Host-mode switches reuse cells that already sit at the pinned revision with a clean worktree, so repeated conversions take seconds rather than rebuilding every package. Moving into a Docker mode builds the profile image; moving out deletes `compose.json`. Transport and port carry over unless `--transport` or `--port` is passed, and HTTP targets require a runtime mode. Switching to `--mode nix` must run inside Nix, exactly like a fresh Nix install.

The command verifies the converted installation with the same doctor checks used after installation and generates a new client fragment when `--client` is supplied; it never edits live client settings. If verification fails, the previous manifest is restored, a pending marker is written, and the command exits nonzero so doctor reports the degraded state. A pending or unmanaged prefix is refused, and re-selecting the current mode is an error rather than a silent no-op.

Doctor exits nonzero for missing or incomplete installations, modified builds, wrong revisions/versions, missing images, failed MCP replies, and runtime catalog/HTTP failures. A remote `--url` check verifies MCP initialize/discovery and the runtime version, not remote filesystem pins or hardware. Existing standalone sibling/nested checkouts remain diagnosable when no managed installation is selected.

Never overwrite live SQLite files or force vault conflicts to resolve installation warnings. Use validated backups and a deliberate migration if you intend to move existing memory into a new managed prefix.

## Hosted mode: HTTP, bearer tokens and HeLa Console

From runtime 1.6.0, HTTP transport binds `127.0.0.1` by default and requires a bearer token (`Authorization: Bearer hlk_…`) on `/mcp`; `/healthz` reveals only `{"status":"ok"}` without a valid token. `--no-auth` is accepted on loopback; opening a non-loopback listener without auth requires the explicit `--allow-insecure-no-auth` compatibility flag and prints a warning. Generated HTTP-mode launches from the installer keep working through that loopback compatibility path, while public or domain-hosted deployments should use bearer tokens with TLS instead.

The runtime admin API listens on `127.0.0.1:8091` (`--admin-port`, token in `<state>/admin.token`) and the separate [HeLa Console](https://github.com/Hela-Ecosystem/hela-console) dashboard manages tokens, cells, catalog, playground, logs/audit, and updates. See [Hosted control plane](hosted-control-plane.md) for the local quick start, token scopes and presets, limits, the Docker Compose + Caddy deployment, and the admin API summary.
