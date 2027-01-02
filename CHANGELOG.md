## [1.19.0] - 2027-01-02

### Changed
- Security audit fixes and gateway removal across all HeLa cells. Membrane 3.2.0 and Nucleus 3.1.0 enforce workspace containment, HTTP authentication and SSH host-key verification; Mitosis 3.4.0 gates workspace config servers and constrains policy; Genome 3.4.0 hardens HTTP, SQL writes and redaction; Cytosol 3.4.0 adds egress SSRF guards and upload/session isolation; Enzyme 4.4.0 centralizes SSRF-safe fetching; Phenotype 3.4.2 and Plastid 3.0.6 validate client paths; Receptor 3.0.7 blocks device shell injection and clipboard logging; Runtime 1.8.0 holds concurrency leases and propagates cancellation; the unused gateway is removed and scripts write secrets safely.
- Pins: hela-mitosis 3.4.0 (d20e526); hela-genome 3.4.0 (790cf43); hela-membrane 3.2.0 (4160f3c); hela-nucleus 3.1.0 (47d4a33); hela-enzyme 4.4.0 (b1f746e); hela-cytosol 3.4.0 (a618d9c); hela-phenotype 3.4.2 (586eb4e); hela-receptor 3.0.7 (63520ea); hela-plastid 3.0.6 (5240a85); hela-runtime 1.8.0 (a248fe4).

### Removed
- The legacy `gateway/` HTTP proxy. It was unused, listened on every interface and allowed unauthenticated access when no key was set. `hela-runtime --transport http` serves the cells with per-client tokens. (`hela-mcp-ecosystem#20`)

### Security
- Scripts that write credentials create new 0600 files and never write through a link or over an existing file. (`hela-mcp-ecosystem#21`)
  - `generate-config.mjs --out` refuses an existing path; the new `--force` replaces it and keeps a 0600 backup.
  - `migrate-to-runtime.mjs` refuses an existing output, including its own input.
  - `scaffold-persona.mjs` keeps existing links, also dangling ones; `--force` backs up files and links before replacing them.
  - `register-client.mjs` creates its backup 0600 instead of tightening it after the copy.
- `host-entry.sh` refuses to start when `mcp.env` is not a private regular file owned by the user, or its directory is writable by others. It used to warn and source the file. Installed launchers change only when the script is copied again.
- `consolidate-memory.py` copies remote databases to a private temporary directory that is removed after reading, instead of a fixed path under `/tmp`.

## [1.18.0] - 2027-01-02

### Changed
- Deterministic dataset-integrity gate across runtime, membrane and nucleus. Membrane 3.1.0 adds verify_dataset_integrity for JSON, JSONL, CSV, TSV and FASTA with structured ok/failed results that halt hela.pipe. Nucleus 3.0.9 reports honest command status, truncation metadata (truncated, originalBytes, outputComplete, captureMode) and applies useRtk:false to error output. Runtime 1.7.1 treats status:failed as failure, forwards tool annotations, fixes the onError schema, and adds the Workflow G high-integrity data pipeline documentation.
- Pins: hela-membrane 3.1.0 (35977b4); hela-nucleus 3.0.9 (9a57b65); hela-runtime 1.7.1 (6f919fb).

## [1.17.2] - 2027-01-02

### Changed
- Windows nucleus installs no longer hang or stall. Nucleus installs with --ignore-scripts on Windows and uses the ssh2 JavaScript fallback, tmux is reported unsupported without spawning, Git never prompts and stages have deadlines, RTK bootstrap runs in a worker with a 120s total limit, and RTK extraction uses only the absolute System32 tar. Nucleus 3.0.8 also rejects Windows batch shims and enforces the download size limit while streaming.
- Pins: hela-nucleus 3.0.8 (51be65e).

## [1.17.1] - 2026-12-28

### Changed
- Runtime 1.7.0: scoped tokens can no longer escape through Mitosis, read-only tokens, default-deny confirmation gate, clean shutdown with open log streams.
- Pins: hela-runtime 1.7.0 (5d698a4).

## [1.17.0] - 2026-12-28

### Changed
- Mitosis 3.3.0: works without Needle and picks tools far better with it. Behaviour change: unattended agent runs now execute only read-only tools; writes, deletes and commands are proposed unless HELA_AGENT_ALLOW_WRITES=true.
- Pins: hela-mitosis 3.3.0 (6df5701).
- Docker installs forward `HELA_AGENT_ALLOW_WRITES` to the containers, so the opt-in works there too.

## [1.16.8] - 2026-12-24

### Changed
- Runtime 1.6.3: tools/call timeouts cancel and ping-probe instead of killing cells; schema-gated timeout honouring on direct/pipe/agent calls; successful calls reset the restart budget; routes persist and restartCell revives dead cells; agent no longer retries timed-out shell tools.
- Pins: hela-runtime 1.6.3 (defa0b6).

## [1.16.7] - 2026-12-22

### Changed
- Release documentation opts into the full optional Phenotype Stitch schema set; installation-time catalogs probe the actual host instead.
- Normalize isolated probe temporary roots so macOS and symlinked temporary directories agree with the child process working directory.
- Phenotype 3.4.1 adds an accessible pointer-intent submenu recipe and fixes trigger history and demo server handling.
- Pins: hela-phenotype 3.4.1 (47a8443).

## [1.16.6] - 2026-12-20

### Changed
- Runtime 1.6.2: refresh flake.nix npmDepsHash for the 1.6.x lockfile so pinned Nix builds pass in CI and installations.
- Pins: hela-runtime 1.6.2 (477a3a8).

## [1.16.5] - 2026-12-20

No cell or runtime pin changes.

### Changed
- Document the hosted control plane and HeLa Console: new docs/hosted-control-plane.md (tokens, scopes, limits, admin API, Compose + Caddy), links from README, installation guide, site overview (EN/ID) and llms.txt; prose-fact checker recognises the hela-console repository.

## [1.16.4] - 2026-12-20

### Changed
- Runtime 1.6.1: busy admin ports no longer abort HTTP startup; installer/doctor HTTP probes launch with --no-auth/--admin-port 0 on loopback, explicit --allow-insecure-no-auth off loopback, generated HTTP launches keep compatibility, and live HTTP probes accept HELA_HTTP_TOKEN.
- Pins: hela-runtime 1.6.1 (2fb566e).

## [1.16.3] - 2026-12-20

### Changed
- Runtime 1.6.0: hosted control plane with bearer auth, scoped tokens, rate/body limits, admin API and console dashboard.
- Pins: hela-runtime 1.6.0 (b45d0f0).

## [1.16.2] - 2026-12-15

### Changed
- Genome 3.3.1: explicit GUARDIAN_CENTRAL_DB is authoritative and no longer seeded from legacy except the default path (INS-29).
- Pins: hela-genome 3.3.1 (9c45730).

## [1.16.1] - 2026-12-14

### Changed
- Runtime 1.5.4: catalog search scopes cell ids, stdio shuts down when the client closes stdin, linear domain scan, explicit ./ paths stay in cwd, HTTP transport owns HELA_HTTP_PORT (RT-14, RT-15, RT-20, RT-21, ISS-50).
- Pins: hela-runtime 1.5.4 (27c114d).

## [1.16.0] - 2026-12-15

No cell or runtime pin changes.

### Added
- `npm run release:publish` (`scripts/release-publish.mjs`): tags the release commit and creates the GitHub Release from the current version's `CHANGELOG.md` section. It is idempotent (an existing tag or release is verified, never recreated), refuses a dirty worktree or a tag pointing at another commit, scrubs nothing it does not own, supports `--dry-run` and `--json`, and is covered by `test:release` (INS-33).
- `check-release-consistency` now checks cell checkouts when they are present: `package.json`/`package-lock.json` versions, changelog leading section, section order and absence of a stale `[Unreleased]` block, plus `generate-docs --check --servers` for cell README banners and `docs/TOOLS.md`. CI without cell checkouts skips that block with a note in the success line (INS-33).
- `pin-release` hardening (INS-36): a tree or other non-commit object is rejected by `verifyCommit`; untouched pins that disagree between snapshot and inventory are refused before planning; a release with no pin change is allowed with `--note`; dated `verification` counts and `verified_*` lists are no longer carried into a new snapshot; a verified pin now stores its reviewed `installScripts` in the snapshot, and the installer prefers that pinned list with the current inventory as fallback (INS-37 part 2).
- `generate-docs` handles prerelease runtime versions (`9.9.9-rc.1`): runtime prose, the README line and the `llms.txt` discovery line regenerate twice without stale or doubled suffixes, with a regression test.
- Quickstart/Pages hardening (INS-36): profile roles are Markdown-escaped in generated tables, the secret-request guard catches provider-qualified asks (`Send your OpenAI API key`) while keeping negations safe, code-block collection treats indented code directly after a fence as code, link destinations decode HTML entities before the own-host check, and the Pages workflow is split into a read-only `validate` job that uploads the built site and a write-scoped `deploy` job that only downloads and publishes it.

### Fixed
- `npm run update:cells` (`scripts/update.mjs`) now applies the same npm 12 install-script policy as the installer (INS-37): one private 0700 build home, `isolatedBuildEnvironment`, `npmMajor`, and `cellNpmEnvironment` with the cell's reviewed `installScripts` for both the install and the build. A cell whose pulled lockfile adds an unreviewed install script is refused before npm runs, with the packages named (codex, INS-37 part 1).

## [1.15.2] - 2026-12-15

No cell or runtime pin changes.

### Fixed
- Dependency setup behind a proxy or custom CA (#13): `isolatedBuildEnvironment()` now forwards `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` and `ALL_PROXY` in both cases, plus `NODE_EXTRA_CA_CERTS`, to the Git and npm subprocesses. `NODE_TLS_REJECT_UNAUTHORIZED`, provider keys and unrelated host secrets stay excluded, `HOME`/npm-cache isolation is unchanged, TLS verification stays on, and `run()` scrubs `scheme://user:pass@` credentials from command output before an error is printed.
- Documentation and regression tests for #13: README Quick Start, `docs/installation.md` requirements and `llms.txt` list the supported variables and where to set them; tests assert the forwarded/withheld variables, that a child process receives them unchanged, and that credential-bearing proxy URLs never appear in a thrown error.
- Refs #14: the Windows `npm failed: ENOENT` failure was already fixed in 1.11.33 (`runNpm` spawns `npm.cmd` through the shell on Windows, matching `npmMajor`); this release is the first with both fixes published together.

## [1.15.1] - 2026-12-15

No cell or runtime pin changes.

### Fixed
- `config/inventory.json` still declared ecosystem version `1.9.0`, which leaked into the standalone Docker fallback tag (`hela-ecosystem:<profile>-1.9.0`). It now matches `package.json` (`1.15.1`), and `check-release-consistency` fails when the two disagree, listing `config/inventory.json version` beside the other release surfaces.
- Published the GitHub tags and releases that were missing for `v1.11.33`, `v1.12.0`, `v1.13.0`, `v1.14.0` and `v1.15.0`, so the Releases page matches the repository version again.

## [1.15.0] - 2026-12-15

No cell or runtime pin changes.

### Added
- Multi-client installs: `--client` accepts a comma list or repeated flags (`--client cursor,claude,hermes,openclaw`), and `--client auto` expands to every client whose config file or CLI exists on the machine (`~/.cursor/mcp.json`, `~/.claude.json`, `~/.config/{opencode,kilo,zed}`, `~/.gemini/...`, `$CODEX_HOME/config.toml`, `$HERMES_HOME/config.yaml`, `$OPENCLAW_CONFIG_PATH`, or a `hermes`/`openclaw` binary on `PATH`) and fails when nothing is detected. `skip` is dropped when combined with real targets, and `--out` stays single-client. One run writes one fragment per selected client and logs each target separately.
- `scripts/clients.mjs`: one registry for all ten host configs (cursor, claude, gemini, antigravity, opencode, kilo, zed, codex, hermes, openclaw; docker/skip stay manual-only), shared by detection, `--register`, and `doctor --hosts`. `doctor --hosts` now reads nine client applications / ten config files (Gemini's second path plus Cursor, Zed, Kilo and Antigravity) and keeps the advisory `harness:hermes` / `harness:openclaw` CLI rows.
- `--register` covers every selected client, not only the two harnesses: native CLI writers for `hermes mcp add` (stdin-answered prompts), `openclaw mcp set`, `claude mcp add -s user` and `codex mcp add`; strict-JSON merges for `cursor`, `gemini`, `antigravity`, `opencode`, `kilo` and `zed` that preserve unrelated keys, refuse commented/JSONC files (falling back to the fragment), write a 0600 backup and read the entry back. Each client reports its own `registered` / `unverified` / `skipped` status; a CLI rejection fails the run after the installation and fragments are written.

### Changed
- Registration status lines are per client (`Registration (cursor): registered`), the printed host-side commands include `claude mcp add -s user …` and `codex mcp add …` forms, and `--client` help text/quickstarts describe the list and `auto` forms.
- Tests: `--client auto` detection with a temporary HOME/PATH, a two-client install (`cursor,openclaw`) asserting both fragments and registrations while preserving unrelated Cursor settings, JSON merge/JSONC-refusal cases, and fake-CLI coverage for Claude and Codex.

## [1.14.0] - 2026-12-15

No cell or runtime pin changes.

### Added
- HTTP fragments for Hermes Agent and OpenClaw. Hermes gets a bare `url` entry (Streamable HTTP is its default); OpenClaw gets `url` plus `transport: "streamable-http"` because a bare `url` there selects SSE. `--transport http --client hermes|openclaw` is accepted; the other unverified HTTP backends still fail clearly.
- `--register` (Hermes and OpenClaw, `--mode runtime` or `--mode nix`): the installer asks the harness's own writer (`hermes mcp add …` with its prompts answered on stdin, `openclaw mcp set hela-runtime …`), copies the existing config to a 0600 `*.hela-<timestamp>.bak`, and verifies the entry by reading it back (`hermes mcp get` / `hermes config get`, `openclaw mcp show`). It reports `registered`, `unverified` (including when the harness saved the entry disabled after a failed probe), or fails the command when the harness rejects the entry. `hermes config set mcp_servers.<name> '<json>'` looked like the obvious writer but stores the payload as a YAML string; the live CLI then cannot start the server, so it is not used. No config is edited directly, no provider key reaches the command line, and the HTTP prompt is answered "no authentication" so no bearer token is invented from stdin. Native Windows harness CLIs are `.cmd` shims with unsafe argument quoting, so `--register` skips there and prints the command.
- Live acceptance on 2026-12-15 replaced the documented-only claim: OpenClaw 2026.12.11 (Node 24) and Hermes Agent 0.19 with its MCP extra registered the managed launcher through their real CLIs, read it back, and completed an `initialize`/`tools/list` probe for both stdio and Streamable HTTP (`openclaw mcp doctor --probe`, `hermes mcp test`), against a fixture MCP server behind the installed launcher. The full HeLa runtime is not part of that fixture; it is exercised separately by doctor.
- `doctor --hosts` gains advisory `harness:hermes` / `harness:openclaw` rows: it asks each CLI whether `hela-runtime` is registered and reports `WARN` (never a core failure) when the CLI is missing or does not confirm. The host doctor still does not parse either harness config itself.

### Changed
- `docs/installation.md`, `docs/integration.md`, `docs/reliability.md`, the troubleshooting entry, README, `llms.txt`, the site install prompts and the generated quickstarts describe registration, the read-back contract and the two HTTP shapes.
- Tests: a new `test-register-client` suite covers stdio/HTTP payloads, backups, read-back, rejection, an unverified read-back, a missing CLI and native Windows; `test:install` now includes an end-to-end `--register` install against a fake harness CLI and asserts the HTTP fragment shapes.

## [1.13.0] - 2026-12-14

No cell or runtime pin changes.

### Added
- Hermes Agent (`--client hermes`) and OpenClaw (`--client openclaw`) are first-class clients. The fragment uses the format each harness reads: YAML `mcp_servers` for `$HERMES_HOME/config.yaml` (default `~/.hermes/config.yaml`, `%LOCALAPPDATA%\hermes` on native Windows) and JSON `mcp.servers` for `$OPENCLAW_CONFIG_PATH` (default `~/.openclaw/openclaw.json`, moved by `OPENCLAW_HOME`/`OPENCLAW_PROFILE`). Both are stdio-only: HTTP fragments still fail rather than emit unverified syntax. `config/hermes-example.yaml` and `config/openclaw-example.json` document the shapes.
- The installer reports what a harness install needs to survive a cleared session: the fragment path, the persistent target and key path, the host-side `hermes mcp add` / `openclaw mcp add` form, and a durability line naming the prefix and workspace. It still never writes a live client config.
- `docs/installation.md` documents the session-scope traps that make a registration look durable when it is not: OpenClaw's composer "This session" scope (server saved disabled globally with a session-only override) and memory-only `/debug set`, Hermes' non-TTY `mcp add` answering its own prompt with "Cancelled." and saving nothing, per-profile config homes, and Dockerized harnesses mounted without their state volume.

### Changed
- The client matrix derives its client list from `scripts/installation.mjs` instead of a copy, so it now covers 12 clients × 8 profiles (96 combinations). The mode-switch acceptance fixture, browser configurator, generated quickstarts, README and troubleshooting targets include both harnesses.
- The numbers that drift with a catalog or client change are now derived by `generate-docs` instead of typed: the default cell tool count (295) and the profile × client matrix (96) in README, CONTRIBUTING, the beginner guide, troubleshooting, the runtime page and the docs site (hero badges, meta descriptions, configurator leads, showcase). `docs:check` fails, naming the file, when one of those sentences stops matching.

## [1.12.0] - 2026-12-12

No cell or runtime pin changes.

### Added
- Profiles containing Nucleus bootstrap RTK during installation, for the same reason tmux is checked: `READY` used to mean the persona told the agent to prefix commands with a binary that only appeared on the first rewritten command. The installer imports the pinned cell's own `build/rtk.js`, so the RTK version, checksums, managed directory (`$XDG_DATA_HOME/hela/rtk/bin`, `%LOCALAPPDATA%\Hela\rtk\bin` on Windows) and `RTK_BIN`/`RTK_INSTALL_DIR`/`RTK_EDITION` handling stay owned by `terminal-mcp` instead of being copied into the ecosystem. The result is recorded as `rtk` in the installation manifest.
- `doctor` reports the RTK row for host installations and names drift when a binary recorded at install time disappears or changes version. A failed download never fails the install: it is recorded as `skipped` and commands stay unoptimised.
- `HELA_RTK_INSTALL=1` runs the bootstrap under CI; `--without-system-deps` skips it, since RTK writes to the user's data directory rather than the prefix.

### Changed
- `docs/installation.md` documents the RTK capability and states the single npm mapping the installer, rollback, build, test, clean and update runners share.

## [1.11.33] - 2026-12-12

No cell or runtime pin changes.

### Fixed
- A fresh install works on Windows. npm there is only `npm.cmd`, and Node refuses to spawn a `.cmd` file without a shell (`EINVAL` since 18.20.2/20.12.2), so the installer failed at the first cell's `npm ci`. Every npm call now goes through `runNpm`, which runs `npm.cmd` through the shell on Windows and `npm` directly elsewhere; the same missing shell also broke `build:all`, `clean:all`, `test:all` and `update:cells`. A regression test pins the Windows mapping.

## [1.11.32] - 2026-12-05

No cell or runtime pin changes.

### Fixed
- Installs and rollbacks work under npm 12, which blocks dependency install scripts by default and left `sqlite3` (genome), `node-pty` (ribosome), `ssh2` (nucleus) and `ffmpeg-static` (receptor) without binaries (INS-32, #12). `config/inventory.json` lists the reviewed install-script packages per cell (`installScripts`). The installer refuses unreviewed ones on any npm version, and under npm 12 allows exactly that list through an npmrc in the isolated build home, with `strict-allow-scripts` set.
- Rollback uses the installer's isolated build environment and probes every restored cell before it reports `rolled-back`; a failed probe reports `rollback-failed`.
- `release:pin` refuses a pin whose lockfile adds an unreviewed install script, and trims cut release-note titles.

### Upgrade note
- `update-controller apply` runs the rollback code already installed, so the first update to 1.11.32 still has the old rollback. Run it from an npm 11 shell.

## [1.11.31] - 2026-12-04

### Changed
- Runtime 1.5.3: memory_edit deletes only what the task orders deleted, and every entity it touches must be named in the task; "Remember …" never deletes (RT-19, hela-runtime#16). Enzyme 4.3.6: cross-spawn 7.1.2 (researcher-mcp#47).
- Pins: hela-runtime 1.5.3 (3be1006); hela-enzyme 4.3.6 (04b41a7).

## [1.11.30] - 2026-12-03

### Changed
- Runtime 1.5.2 and Enzyme 4.3.5: hela.pipe fails a step whose tool the cell does not expose, or whose cell is unavailable, instead of reporting ok; a cell-local name on a namespaced endpoint is refused with the advertised name in the error; unknown names are logged; the cell loader reads every tools/list page; Enzyme marks unknown-tool and failure replies as errors (hela-mcp-ecosystem#11).
- Pins: hela-runtime 1.5.2 (7e5cb1e); hela-enzyme 4.3.5 (bfb4adb).

## [1.11.29] - 2026-12-03

### Changed
- Runtime 1.5.1: the native agent runs no model-written shell command unless the task opens with a run order, refuses to overwrite an existing path when the task protects its original input, and extracts paths and search terms correctly (hela-runtime#14, #11, #12).
- Pins: hela-runtime 1.5.1 (2344c7d).

## [1.11.28] - 2026-12-01

No cell or runtime pin changes.

### Added
- Agent quickstart pages at https://hela.my.id/agents.md and https://hela.my.id/id/agents.md (#10), generated from the inventory, profiles, installer client list and latest snapshot. `docs:check` fails when they are stale.
- `npm run release:status` compares every pin with its branch tip; `npm run release:pin` writes a release pin as one unit and restores the release files if a step fails (#9). A pin of a cell other than the runtime rebuilds the tool catalog, so each cell must be checked out at its pinned commit and built.

### Fixed
- `llms.txt` states the current release, runtime version and tool totals; they are generated instead of typed by hand.

### Security
- The Pages job pins its deploy action to a commit and no longer persists checkout credentials.

## [1.11.27] - 2026-11-27

### Added
- Passive mode for external DAG coordinators (chaining-mcp#30), in Mitosis 3.2.0 and runtime 1.5.0. `MITOSIS_EXTERNAL_ORCHESTRATOR` hides and refuses the orchestration tools, including `hela.agent.run` and `hela.pipe`; no agent or Needle process starts, no configured MCP server is launched, run state stays in memory and writes into coordinator-owned directories are refused. Unset, the tool surface is unchanged.

### Fixed
- Mitosis waits for a locked run database instead of failing.

## [1.11.26] - 2026-11-27

### Changed
- Version housekeeping, no cell version changes. Nucleus and Receptor lockfiles state their package versions; Cytosol, Mitosis, Ribosome and Genome changelogs drop `[Unreleased]` blocks that had already shipped; Membrane, Nucleus and Receptor changelogs are ordered by version; the Membrane, Genome and Ribosome tool documents match the catalog; the runtime README names 1.4.5. Phenotype pins the zod advisory fix in its Remotion test fixture.

## [1.11.25] - 2026-11-26

### Security
- `hela-runtime` 1.4.5: one permission gate covers retrieval, planning and dispatch in `hela.agent.run`; write-banned and lookup-only tasks get read-only tools, banned page actions are refused, and paths or filenames no longer pull destructive tools into the shortlist (hela-runtime#9). Ban detection understands English only; other limits are listed in the runtime changelog.

### Fixed
- Namespaced catalogs plan and execute, and the model's tool picks no longer depend on the naming mode (hela-runtime#8). A time question opens with the clock tool (hela-runtime#4). Catalog search matches cell names.

## [1.11.24] - 2026-11-25

### Fixed
- `hela-runtime` 1.4.4: `hela.agent.run` no longer ends "single action complete" after one non-failing call to a tool that does not address the task; unanswered runs end `degraded` (hela-runtime#4, RT-07). A write ban scoped to the task's own input keeps a permitted copy (RT-03), a timed-out read is retried once (RT-04), a plan cut short by `maxToolCalls` is `degraded` with `pendingSteps` (RT-05) and early exits return `status: "failed"` (RT-06). A ban naming a concrete file or path stays a full write ban.

## [1.11.23] - 2026-11-25

### Fixed
- `hela-runtime` 1.4.3 gives the Mitosis cell `HELA_RUNTIME_URL`: a loopback-only endpoint on an ephemeral port behind a random capability path, so cross-cell workflow steps no longer fail with `No runtime transport bound`. An operator-set value still wins (chaining-mcp#28, ISS-61).
- `hela-mitosis` 3.1.3: the three LLM planners share the model-backed time budget instead of the 10 s cap, `get_skill` distinguishes unknown skill, file not in skill and path not allowed, `maxChars` counts the body, `search_prompts` reports an empty category match, and prompt `expectedTools` use real tool names (ISS-62, ISS-63).
- `hela-ribosome` 3.2.4: a server from `opencode_server_spawn` keeps its generated password inside the cell and passes it to attached agents, a startup failure is reported, `opencode_import` is `ok:false` when nothing imported and takes `cwd`, and follow-up runs get unique names (menager-mcp#23, ISS-64…66).
- `hela-genome` 3.3.0: tombstones carry `deleted_at` and report their age, `restore:true` re-creates a deleted name, a stale edited copy cannot resurrect a deleted entity, `delete_entities` reaches central-only entities, `read_graph` pages stop at about 100 KB with `truncated` and `nextCursor`, and the year-32971 repair is an explicit `repair_timestamps` action (project-mcp#41, ISS-67, 68, 70, 71).
- `hela-enzyme` 4.3.4: `news_monitor` and the `google_search` news fallback mark publisher-home links, `fact_checker` judges each source against the claim (supports, refutes or unclear), and CSV export keeps plain numbers unquoted and includes columns that only later rows have (researcher-mcp#44, ISS-72…74; the alphabetical column order did not reproduce in the cell).

## [1.11.22] - 2026-11-25

### Fixed
- `hela-cytosol` 3.3.8 repairs the cookie handling reopened in browser-mcp#22. `browser_save_session` keeps real cookie values in its owner-only, page-scoped file, so `browser_load_session` no longer overwrites a live cookie with the text `[redacted]`; masked cookies from older saves are skipped and counted.
- `browser_upload` refuses credential and system paths (`.ssh`, `.aws`, `.gnupg`, `.config`, every `.env*`, `/etc`, …) by real path even when `HELA_ALLOWED_ROOTS` is `/` or `$HOME`; `HELA_BROWSER_UPLOAD_ANY=true` still overrides.
- `browser_export_state` and `browser_save_session` write 0600 atomically (temp file + rename), replacing an existing world-readable file instead of chmod'ing it by path.
- Cytosol pin moved to the merge commit `93681e7`; `latest-stable` and the `v1.11.22` snapshot pair carry it.

## [1.11.21] - 2026-11-25

### Fixed
- `hela-runtime` 1.4.2 stops reporting a clean success when the tool it called failed. Failed payloads and thrown errors are recorded as failed, an identical failing call is skipped instead of retried verbatim, and the result carries `ok`, `status`, `failedCalls`, `degraded` and `decision.action: "failed"` (hela-runtime#4).
- A task that forbids modification is enforced on the final tool selection: "Read notes.txt. Do not edit any files." executes `read_file` instead of writing, and a run with no permitted tool stops with `no permitted tools` (hela-runtime#5, RT-01).
- `classifyToolResult` honours `isError` on results that carry `structuredContent` but no `content` array and reads failure/degradation from `structuredContent` first, so `hela.pipe` is fail-closed again for that shape. The classifier is shared by the pipe and the native agent (hela-runtime#5, RT-02; hela-mcp-ecosystem#8).
- Runtime pin and `latest-stable` snapshot now point at the 1.4.2 merge commit; the runtime suite is 74/74.

## [1.11.20] - 2026-11-24

### Fixed
- `doctor.mjs --hosts` no longer counts the runtime's aggregate tool entry on top of the cells. A `HELA_NAMESPACE_TOOLS=0` host showed "287 declared tools shadowed by bare-name collisions" and recommended enabling namespacing, when the real gap was zero: 593 declared was 295 cell tools plus the runtime's 298 already-aggregated names. The check now compares live tools against the cells only and reports 9 ok, 0 warn on lappy.

## [1.11.19] - 2026-11-24

### Fixed
- The apply result now uses the same profile-aware comparison as the check. 1.11.18 filtered snapshot additions in the check and the pre-apply decision but left the post-apply summary comparing the whole snapshot, so a `dev-workspace` update still printed `hela-receptor` and `hela-plastid` as added. All four `compareRelease` call sites now pass the profile's cell set.

## [1.11.18] - 2026-11-24

### Fixed
- The update controller no longer reports a permanent update for profile installations. `compareRelease` compared every snapshot cell against the installed profile subset, so a `dev-workspace` install treated `hela-receptor` and `hela-plastid` as "added" on every check and kept `update-available` true even at the latest snapshot. It now filters snapshot additions to the profile's own cells; removals are still reported. (`scripts/update-controller.mjs`, one regression test)

## [1.11.17] - 2026-11-24

### Fixed
- `hela-phenotype` 3.3.0 returns every Ellis UI page (index, letter, note, slideshow) and accepts a `page` selector, so the links inside the returned templates resolve. The list tool is a compact JSON index instead of 24 full design documents, both tools emit real newlines instead of literal `\n`, and the false "Zero Dependencies" claim now states the actual Tailwind CDN, Google Fonts and icon dependencies. (`designer-mcp#41`)

## [1.11.16] - 2026-11-23

### Fixed
- `hela-enzyme` 4.3.3: summarizer drops page chrome, dedup returns survivors with URL canonicalisation, fact_checker reports stances and a verdict, research_assistant dedups across queries, wikipedia loses the empty parentheses, and multi_site_search reports per-site counts.

## [1.11.15] - 2026-11-23

### Fixed
- `hela-cytosol` 3.3.7 marks mock-served requests so synthetic traffic is distinguishable from real traffic, with filters and an exposed mock count.

## [1.11.14] - 2026-11-23

### Fixed
- `hela-ribosome` 3.2.3: the trigger-echo strip no longer lets a bare newline consume the pending echo, removing a race that flaked the hook regression under CI.

## [1.11.13] - 2026-11-23

### Fixed
- `hela-ribosome` 3.2.2: `session_read` lines mode replays carriage-return redraws, removing interleaved prompt echoes.
- `hela-cytosol` 3.3.6: `extract_schema` reads JSON-LD/microdata/tables, `emulate` sets language and Accept-Language, `get_state` exposes checked/name/textBlocks, captcha verify is honest, and intercept/switch_tab/cache are diagnosed.
- `hela-mitosis` 3.1.2: prompt `expectedTools` map to real HeLa tools with a catalog test, the category enum is derived from data, the local instruction fallback is marked degraded, and `execute:false` records a proposed call.

## [1.11.12] - 2026-11-23

### Fixed
- `hela-phenotype` 3.2.3 removes the local `docs/TOOLS.md` generator that 3.2.2 added; the file stays owned by `npm run docs:generate -- --servers`. The consistency test keeps its live `tools/list` count checks.

## [1.11.11] - 2026-11-23

### Fixed
- Tool references in phenotype, cytosol, genome, enzyme, mitosis and ribosome are regenerated from the schema catalog. Several had drifted (missing tools, stale descriptions) because the file is not regenerated by the cell release, only by `npm run docs:generate -- --servers`.

## [1.11.10] - 2026-11-23

### Fixed
- `hela-phenotype` 3.2.2 publishes only derived numbers: 37 slop gates, 68 brands in 9 categories, 14 motion categories, 19 themes, 18 systems, and the tool count from `tools/list`. Two rules that contradicted the code are removed, `get_reference` no longer leaks its absolute path, and a consistency test fails when a claim drifts.

## [1.11.9] - 2026-11-23

### Changed
- `hela-genome` 3.2.0 requires `HELA_GENOME_ALLOW_DESTRUCTIVE=true` for `insert_data`, `update_data` and `import_data`, matching `delete_data`; `read_graph` is paged with `nextCursor`. **Breaking for bulk writes.**

### Fixed
- Genome: AKIA keys detected with named finding types, one-commit repositories report modified and untracked files, the pre-commit hook cannot delete after a failed merge, `bug:` guidance matches `openBugs`, and empty conditions are rejected explicitly.

## [1.11.8] - 2026-11-22

### Fixed
- `hela-cytosol` 3.3.5 returns vision boxes with explicit units: `bbox` normalised 0-1, `bboxPx` in source pixels, `image` dimensions and `coordinateSpace`. The preprocessed OCR image moved to `imageBase64` so `image` means dimensions.

## [1.11.7] - 2026-11-22

### Fixed
- `hela-cytosol` 3.3.4 restores the restricted wording on `browser_search` that 3.3.3 dropped while documenting its tools scope; the canonical-boundary check asserts it.

## [1.11.6] - 2026-11-22

### Fixed
- `hela-cytosol` 3.3.3: `browser_switch_to_new_tab` no longer throws, quiz batches report real counts, macro export honours format and save, generated tests run, and catalogue search finds tool names.
- `hela-genome` 3.1.3: harness sync cannot store a fabricated year (zero and seconds timestamps are normalised or skipped with a reason, existing bogus rows repaired), `get_timeline` uses real timestamps with numeric `since` and sorts, and the dry run honours watermarks.

## [1.11.5] - 2026-11-22

### Fixed
- The Cytosol tool count in the site and `llms.txt` is derived from the generated catalog instead of a hand-written number, and the docs test compares against the catalog rather than the literal `75`. Adding `browser_list_dialogs` in cytosol 3.3.2 made the stale literal fail the gh-pages verification job.

## [1.11.4] - 2026-11-22

### Fixed
- `hela-genome` 3.1.2: mission transitions are guarded (queued → claimed → in_progress → completed/failed, cancel from any state, explicit requeue), lifecycle updates must name the claimant, and claims carry a 30-minute lease.
- `hela-enzyme` 4.3.2: citations keep every author, invert names per style, use et al. for MLA, and warn instead of dropping an unparseable name.
- `hela-cytosol` 3.3.2: dialogs are dismissed by default instead of auto-accepted, `browser_dialog` sets the next action and prompt text, `browser_list_dialogs` records them, and popup dismissal never clicks an affirmative control.

## [1.11.3] - 2026-11-22

### Fixed
- Runtime 1.4.1 repinned at `14cc13e`: the version bump changed the npm deps derivation input, so the fixed-output `npmDepsHash` no longer matched and the Nix verify job failed. Hash refreshed (`sha256-VlP6gbWoi6TTkbk4FSSKey/bTw/rNT40H+99k7J4A7c=`); no functional change from 1.11.2.

## [1.11.2] - 2026-11-22

### Added
- **Response contract for degraded results.** `hela.runtime` 1.4.1 reports `status: ok | degraded | failed` on `hela.pipe`, per-step status, and a `degraded` array naming the step and reasons. A step that marks itself `degraded`, `partial`, `truncated`, `status: "degraded"` or `warnings` makes the pipe degraded while `ok` stays true. Contract documented in `hela-runtime/docs/response-contract.md`.
- `hela.mitosis` 3.1.1 adopts it: `get_skill` marks a truncated or file-omitted answer `status: "degraded"` with a reason.

### Fixed
- The nine instances tracked by #8 were fixed individually; this release makes the convention enforceable rather than per-tool.

## [1.11.1] - 2026-11-22

### Fixed
- `hela-genome` 3.1.1: entity deletions are reconciled across project and central sync, sync reports what it deleted or skipped, and a root switch no longer imports another project into a fresh root.
- `hela-enzyme` 4.3.1: sentiment applies negation across a window, so "never recommend" and "hardly a success" score negative; the negations found and the lexicon caveat are reported.
- `hela-cytosol` 3.3.1: seventeen handlers expose their payload through `structuredContent` with a bounded text summary, and failures set `isError`.
- `hela-phenotype` 3.2.1: React components use their declared props and derive classes from the requested style and palette; the snippet is typechecked and rendered in tests.

## [1.11.0] - 2026-11-22

### Fixed
- `hela-phenotype` 3.2.0: theme colours and every derived token are inside sRGB (0 of 342 emitted values out of gamut); `stitch_sync_design_system` writes one accent; browser templates apply their palette; the 8-state component renders 8 distinct states; logo search matches catalogue facets; the export covers `index.html`.
- `hela-enzyme` 4.3.0: trends report a window and never page counts as interest; CSV escapes quotes and guards formulas; research sessions persist to disk; `news_monitor` enforces `dateRestrict` and resolves redirects.
- `hela-mitosis` 3.1.0: `workflow_orchestrator` dispatches to named cells and marks failed steps failed; planners name a tool or say why not; analysis tools stop inventing metrics; skill frontmatter parses properly and the response is bounded.
- `hela-ribosome` 3.2.1: opencode v2 CLI alignment; follow-ups resume the addressed session; the managed-server password is redacted from session output; hooks wait for output rather than their own echo.
- `hela-cytosol` 3.3.0: cookies are page-scoped and redacted with explicit widening; uploads are contained to workspace roots; `browser_extract_table` honours `header` without eating a data row.
- `hela-genome` 3.1.0: deletes are durable across central sync; the secret scan no longer opens live SQLite files, so WAL locks and post-scan writes survive.

## [1.10.10] - 2026-11-22

### Fixed
- `designer-mcp` 3.1.0: inline contrast is computed (WCAG 2.x) rather than string-matched, so white-on-white at 1.01:1 now fails and the sample page grades B/75 instead of A/96; palette variants pass achromatic inputs through unchanged; the High Contrast label names the surface it was measured against; derived `--color-focus` chroma is clamped into sRGB; and the five Stitch CLI tools are advertised only when the CLI is present (23 vs 28 tools, `HELA_PHENOTYPE_STITCH` overrides).

## [1.10.9] - 2026-11-22

### Fixed
- Repin the runtime to the commit that refreshes `npmDepsHash`. The 1.4.0 version bump changed the npm-deps derivation input, so the Nix verification job failed at build time on a fixed-output hash mismatch — the installer and CI both build from the pinned revision, which still carried the stale hash. No runtime behaviour change.

## [1.10.8] - 2026-11-22

### Fixed
- `researcher-mcp` 4.2.2: the IDF half of the scorer was inert in production because `research_brief` passed no candidate corpus. Terms are now weighted by how much they discriminate among the returned pages, so a common term contributes little and a rare one carries the match.

## [1.10.7] - 2026-11-22

### Fixed
- `researcher-mcp` 4.2.1: the enzyme fixes from 4.1.0/4.2.0 were compiled into a module the shipped entry never loads. The real `research_brief` (root `research-server.ts`) now backs off once on an empty ranked result, discloses it, returns the feedback handle, and appends spool signals from `extract_content`. Found by post-deploy verification: the pinned 4.2.0 cell still behaved like 4.0.9.

## [1.10.6] - 2026-11-22

### Changed
- **`hela.pipe` fails closed.** A chain whose middle step failed returned `ok: true` and piped the error text into the next step, which produced a confident result computed from `ENOENT`. `ok` now reflects every step, `failedStep` names the first failure, `onError` defaults to `stop`, and each result carries its own `ok`. This is a breaking default by intent: callers that checked `ok` were getting a wrong answer. Runtime 1.4.0.

## [1.10.5] - 2026-11-22

### Fixed
- `filesystem-mcp` 3.0.6: four responses promised what the implementation did not deliver. Ranged `read_file` now snaps to character boundaries and reports `startByte`/`endByte` (chunked reads of non-ASCII files no longer lose a character per boundary); `extract_archive` reports `extracted`/`entries`/`skipped` with a reason instead of a silent partial success; `watch_file` buffers events and returns them on the next call (plus waits for chokidar's initial scan); `compare_files` reports `size` in bytes with a separate `characters` field and a correct line count.

## [1.10.4] - 2026-11-22

### Added
- The adaptive search priors can now learn. Enzyme observes when a caller follows up on a URL a brief returned and appends a used=true record (with display rank) to `~/.local/state/hela/search-feedback.jsonl`; genome drains that spool into `source_feedback` whenever `search_feedback` or `search_priors` is called. One writer keeps the table honest, the file is claimed by rename so nothing imports twice, and failed inserts are preserved for a retry. `hela-enzyme` 4.2.0, `hela-genome` 3.0.7.

## [1.10.3] - 2026-11-22

### Fixed
- `chaining-mcp` 3.0.9: peer discovery reads the runtime's generated tool catalog, so Mitosis sees the ten cells it orchestrates when they are multiplexed behind one endpoint. `validate_tool_chain` no longer reports every real tool as unavailable (`read_file` on `hela-membrane` included), and availability now distinguishes an absent tool (error) from an undiscovered server or missing catalog (warning) — the direction that had been discarding correct plans. Verified against the installed catalog: 10 cells, 299 tools.

## [1.10.2] - 2026-11-22

### Fixed
- `terminal-mcp` 3.0.7: local commands run from a temporary script instead of `sh -c`, so `pkill -f` no longer matches and kills the wrapper shell, and `pgrep -f` no longer reports it as a live process. RTK summarisation rejects summaries below 5% of the source, retains and names the original output, and anchors its log heuristic to line starts. Two defects that both made a failed step look successful.
- `researcher-mcp` 4.1.0: `research_brief` retries once with a reduced query when every source returns nothing and discloses it (`backoff: "…"`); scoring folds morphological variants and weights terms by how much they discriminate among the candidates; the brief returns a feedback handle plus the exact `genome search_feedback` call, and a follow-up tool on a brief URL appends it with `used=true`.

## [1.10.1] - 2026-11-22

### Fixed
- Running `doctor` against a bare checkout printed ten rows of `missing*` / `Not checked` without naming a path or a next step, which is indistinguishable from a broken install — and reads as a platform bug when it happens on Windows. Rows now say `not installed`, and when every component is missing the report lists the paths it resolved plus the two commands that fix it (install, then `doctor --prefix`).
- A profile can be installed under any mode, but doctor only looked at `<profile>-individual` unless `--prefix` was passed. Installing with `--runtime` therefore made a healthy host report every component missing. When the default prefix has no manifest, doctor now scans for sibling `<profile>-*` installations and prints each one with the `--mode` or `--prefix` that would diagnose it; JSON output carries the same list under `installationCandidates`.

## [1.10.0] - 2026-11-21

### Added
- `doctor.mjs --hosts` inspects the layer the doctor previously ignored: the wiring between client applications and the runtime. It checks the interpreter floor derived from cell `engines`, whether `nodejs` is still marked manual for apt, the gate file the launcher reads, credential-file modes and key presence, all six client configs, backup exposure, and a live `initialize`/`tools/list` handshake. `--repair` reinstalls the pinned node package, re-asserts the manual mark and fixes credential/backup modes; exit codes remain 0/1/2.
- `scripts/host-entry.sh` is the canonical client entry point, installed as `~/.local/bin/hela-runtime-mcp`. It resolves the interpreter at spawn time, refuses to start below the required major, sources one 0600 credentials file, and logs failures because MCP hosts swallow child stderr. It is PATH-independent: every external command is absolute, so it reports a stripped environment instead of failing inside it.
- `docs/reliability.md` documents the host-to-cell failure model with eight diagrams. Sources are Mermaid under `assets/diagrams/`, renders are SVG beside them, because the document renderer carries `markdown-it` without Mermaid and escapes raw HTML.

### Changed
- Credentials found in client-config backups were copied into mema-vault before those backups were deleted, so the host doctor reports a clean backup surface instead of a permanent warning. `docs/reliability.md` documents vault-based recovery.

## [1.9.27] - 2026-11-19

### Fixed
- The Docker doctor reported `DEGRADED` with an empty `[]` on a clean image because it compared the runtime catalog against bare cell tool names. The container never receives `HELA_NAMESPACE_TOOLS`, so the runtime applies its new default and advertises `hela_membrane_read_file`; 23 of 24 expected names therefore looked missing. Coverage now accepts the runtime's namespaced name or the bare one, and a real gap names the cell and tool instead of printing an empty array. Unit tests cover both surfaces and a genuinely missing tool.
- Enzyme `4.0.9` runs its priors suite on Node 20 instead of failing at import: `node:sqlite` only exists from 22.5, so the database cases are gated on the runtime version while the resolution and collapse-guard tests still run. The package claims Node 20, where learned priors deliberately degrade to the static table.

## [1.9.26] - 2026-11-19

### Fixed
- Learned search priors never applied on a host whose genome still uses the legacy central store. Enzyme resolved `~/memory/memory.db` only, while genome keeps writing `~/memory.db` when its migration did not run — so every brief reported `priors: static` and the recorded decisions sat in a file nobody read. Enzyme now resolves the way genome does: the migrated path when it exists, otherwise the legacy file. Verified end to end with an isolated HOME: ten decisions land in the file the brief reads and it reports `priors: learned (10 samples)`.

## [1.9.25] - 2026-11-19

### Added
- The search loop closes through Genome. Genome `3.0.6` records which source produced the result a caller actually used in a `source_feedback` table in the central memory database, exposed as `search_feedback` (record) and `search_priors` (read). Enzyme `4.0.7` reads that table read-only with `node:sqlite` — no new dependency — and ranks `research_brief` / `multi_site_search` with the derived multipliers instead of constants, stating which table it used (`priors: static` or `priors: learned (N)`).
- The priors carry a collapse guard, because a feedback loop can starve itself: one unlucky run lowers a source's multiplier, the lower multiplier keeps its results under the relevance floor, no further samples arrive, and the mistake becomes permanent. A source with no samples in an active class, or whose newest sample is over 30 days old, is floored at 1.0 and lifted by 0.15 so it stays reachable. Three tests in each repo fail if the guard is removed.
- `scripts/check-prose-facts.mjs` now fails `docs:check` when hand-written prose restates a fact the build knows: an unknown Hela repository name, a live version literal, a roster claim that disagrees with the inventory or profile set, a licence no cell uses, or a per-profile server count that drifted. Ten tests prove each rule fires. It found two real drifts on its first run (a page claiming runtime 1.3.6 after the runtime moved, and a setup page pinning Phenotype 3.0.3 against an inventory at 3.0.5).

### Changed
- Runtime `1.3.7` namespaces cell tools by default: `hela_nucleus_execute_command` instead of `execute_command`. A bare name shadows whatever the host already exposes and the collision is settled by whichever server connected last. `HELA_NAMESPACE_TOOLS=0` restores the previous surface; this is breaking for clients that pin bare tool names, and the manifest cache key already covers the mode so a switching client rebuilds its fingerprints once.
- Genome creates the parent directory of a configured database path. `GUARDIAN_CENTRAL_DB` pointing into a directory that did not exist yet used to die with `SQLITE_CANTOPEN` on the first query.

### Closed
- Four Dependabot pull requests (chaining `#13`, `#18`; filesystem `#17`, `#16`) were closed as already satisfied: both default branches resolve zod 4.6.7, glob 14.0.6 and minimatch 11.0.9.
- `filesystem-mcp#15` (signed receipts) was answered: no signing keys in the server, but populated `artifacts[].sha256` digests for produced files are a change worth taking.

## [1.9.24] - 2026-11-19

### Fixed
- Cytosol `3.2.6` accepts what `browser_observe` actually reports. `browser_fill_form` keys resolve in order — a ref number from the last observe/get_state, a bare name or id, then the key as a CSS selector — so the observe → fill path no longer misses and every existing selector caller keeps working. Attribute values are quoted, so a field name containing a quote cannot break out of the selector. An unmatched key now aborts the call and names what it tried instead of reaching `page.fill` and blocking for the full 30-second locator timeout; a miss resolves in milliseconds.

## [1.9.23] - 2026-11-19

### Fixed
- Enzyme `4.0.6` scores every search result on query-term coverage with a phrase bonus, title weighted above snippet, and drops results below a named floor. Wikipedia's floor is higher (0.4) than Google's (0.16) because its OR-matched recall is cheap and its precision is not: the scatter query that returned Smalltalk and XML now returns nothing, while a precise query still returns five pages. `research_brief` and `multi_site_search` apply cheap query-class priors, every result line carries its score, and `academic_search` enforces `dateRange` on arXiv with a submittedDate window plus a published-date post-filter — a 2021 paper can no longer answer a `y2` query.
- Nucleus `3.0.6` passes any command containing `;`, `&` or `|` to the shell instead of treating the whole string as a working directory, so `cd /tmp && echo marker-ok` runs; only a standalone `cd` updates the session directory, and it takes its first path argument so a trailing option is not swallowed.
- Runtime `1.3.6` types the cell RPC boundary: `callTool` resolves a validated MCP tool result and raises `CellProtocolError` on a JSON-RPC error or an unexpected shape instead of forwarding `undefined`; cell directory resolution no longer consults `process.cwd()` and names the root and every path tried when a cell is missing; and a malformed JSON-RPC frame rejects its request immediately rather than costing a full timeout.

### Changed
- One agent tool: Mitosis's cell-local `agent_run` was advertised next to the runtime-native `hela.agent.run` and carried the runtime description, so callers could not tell which one ran. Only `hela.agent.run` is exposed now.
- Genome `3.0.5` adds `npm run vault:conflicts`, which archives frontmatter-only sync conflicts without rewriting the note and lists body-divergent ones for a per-note decision. First pass: 641 conflicts archived, 615 left across 302 notes.

## [1.9.22] - 2026-11-19

### Fixed
- The licence wording in the legal pages, `llms.txt` and the JSON-LD licence list was hand-written, so a seventh copyleft cell would have left those statements stale — the same failure mode as the old runtime prose. They are now generated from `config/inventory.json`: counts, cell names, the always-installed set, the structured-data licence URLs and the machine-readable line all follow the inventory, and meta descriptions no longer encode a count that can drift.
- A test recomputes those strings from the inventory and fails on any divergence; `docs:check` also rejects a stale page, verified by flipping one cell's licence.

## [1.9.21] - 2026-11-19

### Fixed
- Runtime `1.3.4` no longer hides a cell whose catalog manifest went stale: each cell's manifest source is logged with the regeneration command, only stale cells are probed once so their tools stay advertised, and the sources are exposed on `/readyz`. On servy this had silently reduced the surface from 240 to 209 tools.
- Cytosol `3.2.5` reconnects once when the browser context was closed under it; a blank page is reported instead of retried, because the previous call may already have acted.
- Plastid `3.0.5` fails honestly when a headless Blender render writes no file, instead of returning a path to nothing.
- Mitosis `3.0.8` and Membrane `3.0.5` complete the zod 4 / glob 14 migration; `npm audit --omit=dev` now reports zero vulnerabilities in every cell and the runtime.

### Added
- Genome `3.0.4` stamps `PRAGMA user_version` after creating its schema, treats a rerun as a no-op and refuses a database written by a newer build.
- `npm run nix:hash` in the runtime refreshes the flake's npm dependency hash and rebuilds to confirm, so a version bump no longer costs a CI round trip.

## [1.9.20] - 2026-11-19

### Added
- `docs/deployment-2026-11-19.md`: the servy rollout record for 1.9.19 / runtime 1.3.3 — eight-cell `dev-workspace` roster, Nix package, staged wrapper, drop-in switch, backups and rollback, plus the stale-digest failure that hid two cells until the catalog was regenerated on the host.

## [1.9.19] - 2026-11-19

### Fixed
- The legal pages still claimed the whole ecosystem was MIT and granted sublicensing and sale over code that is GPL-3.0-or-later. Terms (EN and ID), their meta and JSON-LD descriptions, `llms.txt` and the `SoftwareApplication` structured data now state the split: MIT repository, six GPL-3.0-or-later cells named explicitly, per-cell terms govern redistribution. A test fails if the blanket claim returns.

### Added
- Documented the runtime update tools (`hela.update.check`, `hela.update.apply`) in the README, the on-demand guide and `llms.txt`. They already shipped with runtime 1.3.x; the docs now name them so agents can find them.

## [1.9.18] - 2026-11-19

### Changed
- `npm audit fix` across nine cells and the runtime cleared a critical advisory in Mitosis and Cytosol plus twenty others: mitosis 11 to 3, cytosol 9 to 0, nucleus 8 to 0, membrane 10 to 3, genome/ribosome/enzyme/phenotype/runtime 2 to 0, receptor 1 to 0. The remaining findings need breaking majors (zod 4, glob 14) and stay with their open dependabot PRs.
- Runtime `1.3.3` refreshed its Nix fixed-output dependency hash, verified with a local `nix build` before release.
- No tool surfaces changed (292 base tools); the version guards kept every `ServerInfo` in step.

## [1.9.17] - 2026-11-19

### Added
- Per-cell licence disclosure (PR #7): `config/inventory.json` now carries each cell's licence, the library footer and page headers derive the real blend (MIT suite + six GPL-3.0-or-later cells) instead of a blanket MIT claim, and the architecture reference states which copyleft cells every profile installs. Derived from the inventory and covered by tests.

### Fixed
- `update --json` (PR #6) emits one compact document, so a caller reading the last stdout line cannot be defeated by installer output.

## [1.9.16] - 2026-11-19

### Fixed
- Runtime prose sat outside the single-sourcing pipeline: the architecture cards (EN and ID) and the on-demand guide said `1.2.1` while the inventory said `1.3.2`, and CI stayed green because the generator skipped the `hela-runtime` prose entirely. `generate-docs` now rewrites those sentences from the inventory, `docs:check` fails on drift (verified by deliberately reverting a mention), and a test covers both languages while keeping the dated Servy rollout record at the version it actually deployed.

## [1.9.15] - 2026-11-18

### Fixed
- The tmux provisioning tests inherited `CI` from `process.env`, so on GitHub Actions provisioning short-circuited to `skipped`/`ci` before any assertion: eight failures that only existed on CI. The fixtures now strip CI variables, and the CI-disable case keeps its own explicit test.

## [1.9.14] - 2026-11-18

### Added
- Mitosis `3.0.6` bundles the registry `pcb` skill (KiCad workflow, verification scripts, JLCPCB preparation, MIT licence preserved). The staged copy contained a duplicate of itself under `skills/pcb/pcb`; 3.3 MB removed so discovery sees one definition.

### Fixed
- Cytosol `3.2.3`: `BROWSER_HEADLESS` defaults to auto — headless without `DISPLAY`, headful with one, explicit values still winning. Display-less service processes could not launch Chromium before. `resolveHeadless` is exported and tested.
- Browser CI pins `ubuntu-24.04`; `ubuntu-latest` moved to 26.04 where `playwright install --with-deps` exits without a Chromium build.
- Runtime `1.3.2` refreshes the Nix `npmDepsHash` after the version bump.

## [1.9.13] - 2026-11-18

### Fixed
- Every cell and the runtime now single-source the advertised MCP version in one module, guarded by a test against `package.json`. Six cells had shipped a stale `ServerInfo` this way (nucleus, enzyme, phenotype, receptor, cytosol, plastid), and a deliberate drift in mitosis was verified to fail its suite.

## [1.9.12] - 2026-11-18

### Added
- Hardware and live-service validation: receptor `3.0.4` makes the device integration suite runnable (it spawned a non-existent entrypoint) and passes 18 checks on a Pixel 8 — UI hierarchy, element discovery, app lifecycle, rotation, screen recording, session, screenshot, tap/swipe, clipboard.
- `npm run test:browserless` validates a remote Browserless instance with local fallback disabled; `npm run test:blender` drives the Blender bridge (scene, in-Blender code execution, object details); `npm run test:fallback` proves the search degradation chain with an invalid provider key.
- Scrcpy parses the `SET_CLIPBOARD` acknowledgement frame instead of resetting the buffer on it.

### Known limitations
- The remote Browserless context can be closed between calls; `browser_health` reports it but there is no automatic reconnect.
- Headless Blender reports a render path without writing a file; rendering still needs a GUI session.

## [1.9.11] - 2026-11-18

### Fixed
- Receptor `3.0.3`: the hardware integration harness spawned a non-existent entrypoint, so `npm run test:integration` could never pass; it now runs 18 checks against a real Pixel 8 (UI hierarchy, element discovery, app lifecycle, rotation, screen recording, session, screenshot, tap/swipe, clipboard).

### Changed
- Repins Receptor and publishes the `v1.9.11` snapshot.

## [1.9.10] - 2026-11-18

### Added
- `npm run test:acp` drives the Zed Codex adapter over ACP (`initialize` → `session/new` → `session/prompt`) and passes only on a real text reply, so the authenticated ACP session is verified without the GUI.

### Fixed
- Documented why the registry Codex adapter failed with `model_not_found` for every model: the bundled adapter (`codex-acp` 0.11.1) carries a Codex core older than the account's model list. `@agentclientprotocol/codex-acp` 2.7.0 works with the same ChatGPT login; the guide shows the custom `agent_servers.codex-acp` entry and the manual troubleshooting signature.

## [1.9.9] - 2026-11-18

### Added
- Mitosis `3.0.4` splits `terminal.execute` into one-shot execution (Nucleus) and `terminal.session` (Ribosome), so planning can tell "run pytest" from "drive a tmux session".
- Runtime `1.3.1` adds structured per-cell logs, per-cell start/restart/failure/tool counters on `/healthz`, and separate `/livez` and `/readyz` endpoints.

### Changed
- Ribosome `3.1.0` gains `npm run test:remote`, a live integration test for the ssh transport (spawn, tmux, reattach, kill on close, transport exit kind) verified against `servy`.
- Repins the coordinated `v1.9.9` snapshot; `latest-stable` moves to it.

## [1.9.8] - 2026-11-18

### Changed
- Repin every changed cell in `config/inventory.json` and publish the coordinated `v1.9.8` snapshot: Nucleus `3.0.3`, Ribosome `3.1.0`, Membrane `3.0.2`, Enzyme `4.0.2`, Receptor `3.0.2`, Plastid `3.0.2`, Phenotype `3.0.3`, and Mitosis at the mema-vault backup commit.
- Regenerate `config/tool-catalog.json` and the per-cell canonical tool references from the new pins; the catalog still advertises 292 base tools across ten cells.
- Sharpen the advertised versions that had drifted from `package.json`: Nucleus reported `3.0.2`, Enzyme's legacy entrypoint reported `4.0.1`, and Phenotype reported `3.0.2` from both the MCP server and export metadata.

# Changelog

All notable changes to this project.

## [1.9.7] - 2026-11-18

- Provision tmux for Nucleus/Ribosome profiles with `HELA_SYSTEM_DEPS_INSTALL=1` as an explicit noninteractive opt-in, still blocked by CI, failed sudo checks, and `--without-system-deps`.
- Report optional tmux readiness as a doctor warning and cover a Nucleus profile install plus doctor run in CI without changing system packages.
- Sweep runtime facades, pin the 292 cell-schema metric definition, generate the installer flag reference, and add a reproducible persona/discovery payload measurement script.

## [1.9.6] - 2026-11-15

### Added
- Bundle Google Chrome's Modern Web Guidance skill in Phenotype 3.0.3, pinned to upstream release `v1.0.0`, CLI package `1.0.0`, and corpus `2026_11_09-5bcc021b`.
- Add a dedicated prebuilt-skills catalog showing server ownership, availability in all eight profiles, and the install/sync lifecycle.
- Publish the coordinated `v1.9.6` snapshot and advance `latest-stable` to the new Phenotype revision.

## [1.9.5] - 2026-11-15

- Clarify that Frea and Mema are Azzar's personal AI assistant personas and that the distributable HeLa persona carries their documented operating principles without copying private state.

## [1.9.4] - 2026-11-15

- Install a complete profile-aware HeLa persona on a clean workspace, blending Frea's autonomous execution with Mema's security and operational discipline.
- Preserve existing `agent_persona/`, `AGENTS.md`, `CLAUDE.md`, and `GEMINI.md` files instead of overwriting a user's persona.

## [1.9.3] - 2026-11-15

- Bundle the registry `pcb` skill through HeLa Mitosis so selected profiles receive KiCad schematic, layout, routing, independent verification, and fabrication-preparation guidance through the normal skill-sync path.
- Document the recommended PCB workflow across Mitosis, Genome, Membrane, Nucleus, Cytosol, and Enzyme; no PCB project files, credentials, browser state, or personal paths are distributed.
- Publish Phenotype `3.0.2` with the research-backed `brand-architecture` skill and refresh the reproducible `latest-stable` pin to its new commit.

## [1.9.2] - 2026-11-14

### Added
- Make Needle and Mirage installer capabilities profile-aware: every canonical profile provisions Needle through Mitosis, while profiles containing Cytosol provision the managed Mirage Python bridge automatically.
- Add checksum-verified Windows x64/ARM64 Needle assets so native Windows profiles receive the same local agent capability without manual path configuration.
- Pass the managed Mirage and Windows-compatible Needle paths through launchers and generated configurations, and validate Mirage readiness in `doctor`.
- Publish Terminal/Nucleus `3.0.2` with checksum-verified user-local RTK bootstrap on Linux, macOS, Windows, and Windows ARM64.
- Move `latest-stable` to the coordinated `v1.9.2` snapshot while retaining `v1.9.1` unchanged.

### Fixed
- Align the mutable `latest-stable` metadata and generated Cytosol catalog with the current post-release documentation commit without rewriting the immutable `v1.8.0` snapshot.

## [1.9.1] - 2026-11-14

### Fixed
- Refresh every canonical cell and runtime revision to the latest validated default-branch commit.
- Publish the coordinated `v1.9.1` snapshot while retaining the immutable `v1.9.0` release.

## [1.9.0] - 2026-11-14

### Added
- Add a cross-platform Node update controller with read-only snapshot checks, explicit confirmation for apply, rollback records, and doctor verification.
- Add opt-in check-only schedules for systemd user timers, launchd agents, and Windows Task Scheduler; automatic checks never apply updates.
- Expose `hela.update.check` and confirmation-gated `hela.update.apply` through the profile-aware runtime agent catalog.
- Publish the immutable `v1.9.0` snapshot with runtime `1.3.0`.

## [1.8.0] - 2026-11-13

### Added
- Upgraded HeLa Cytosol to `3.2.0` with dedicated image analysis through local paths, safe HTTP(S) URLs, and base64 image input.
- Added the full Mirage VLM pipeline to the catalog: scene understanding, OCR, object detection, segmentation, spatial relations, and schema-based decisions.
- Published the reproducible `v1.8.0` snapshot and moved `latest-stable` to the dedicated-image release.

## [1.7.0] - 2026-11-13

### Added
- Upgraded HeLa Cytosol to `3.1.0` with first-class Mirage visual intelligence.
- Added lazy local model acquisition, managed Cactus runtime setup, and the `browser_visual_analyze` capability to the canonical catalog.
- Published the reproducible `v1.7.0` snapshot and moved `latest-stable` to the new Cytosol release.

## [1.6.4] - 2026-11-13

### Fixed
- Updated the `latest-stable` snapshot alias to the coordinated 1.6.3 cell and runtime release pins.

## [1.6.3] - 2026-11-13

- Add Node-first and PowerShell/CMD installer, updater, build, test, and clean entrypoints; retain Bash files as compatibility shims.
- Allow unsupported pinned Needle platforms to complete installation with an explicit runtime fallback instead of aborting the whole ecosystem install.

## [1.6.2] - 2026-11-08

- Adopt the Dependabot-updated Plastid and Receptor lockfiles, clearing the open MCP SDK and `@hono/node-server` advisories.
- Replace Plastid's `"@modelcontextprotocol/sdk": "latest"` with a caret range so future lock refreshes are reviewable instead of silent.
- Plastid keeps 12 passing regressions and `npm audit` reports zero vulnerabilities; Receptor keeps 123 passing tests.
- Cell versions and every other pin are unchanged from 1.6.1.

## [1.6.1] - 2026-11-08

- Add `setup.sh mode` to convert an existing managed installation between `individual`, `runtime`, `docker`, `docker-runtime`, and `nix` in place.
- Reuse cells already built at the pinned revision, preserve `data/` and the profile/snapshot, and verify the converted installation with doctor before reporting success.
- Restore the previous manifest and leave a pending marker when verification fails; refuse pending, unmanaged, or unchanged targets.
- Cover host-family switching, transport guards, pending markers, and Docker round-trips in tests and CI. Enzyme, runtime, and other cell pins are unchanged from 1.6.0.

## [1.6.0] - 2026-11-08

- Pin Enzyme 4.0.0, whose `google_search` now requires `query`. The old `q` argument is rejected rather than translated; batch tools keep `queries`.
- Share one strict search schema between Enzyme's shipped and modular entrypoints: trimmed non-empty queries, integer result counts from 1 to 10, unknown fields refused before any provider request.
- Add `setup.sh mode` to convert a managed installation between individual, runtime, Docker, Docker-runtime, and Nix in place, reusing verified builds and preserving data directories.
- Regenerate the canonical tool catalog and documentation from the new Enzyme schema. Tool counts and all other cell/runtime pins are unchanged.
- Preserve every historical snapshot from v1.0.0 through v1.5.3.

## [1.5.3] - 2026-11-07

- Render Genome relation links in canonical order so replicas with different SQLite insertion orders produce identical notes.
- Add an insertion-order regression; all 19 suites / 264 tests, the TypeScript build and zero-warning source lint pass.
- Preserve the published 1.5.2 snapshot and all other cell/runtime pins.

## [1.5.2] - 2026-11-07

- Pin Genome's replicated vault timestamp/order convergence fix and explicit archived repair API; ordinary CLI sync still leaves divergent notes unresolved.
- Replace Genome's unsafe `any` types with typed database results and validated request/import boundaries. Source lint now covers top-level files and fails on warnings; 19 suites / 263 tests and the TypeScript build pass.
- Retain the managed individual/runtime/Docker/Nix installer and doctor shipped after 1.5.1; its mechanism acceptance remains documented separately.
- Keep all other cell/runtime pins and historical versioned snapshots unchanged. No vault content, credentials, or operational backups are included in this source snapshot.

## [1.5.1] - 2026-11-06

- Refresh current EN/ID web pages, setup/integration/troubleshooting guides, and all ten cells' version/tool references from canonical metadata.
- Validate generated documentation, local links/anchors, and browser configuration previews before Pages publication.
- Refresh sanitized client examples and document deferred security, provider/hardware validation, SQLite safety, and optional Obsidian mirroring accurately.
- Pin documentation-only cell commits in a new immutable snapshot. Cells remain 3.0.0; runtime remains 1.2.0. Historical snapshots, vendor versions, and live services are unchanged.

## [1.5.0] - 2026-11-06

- Pin runtime 1.2.0 with true first-call startup and profile/build/config-aware schema caching.
- Generate standalone schema catalogs and documentation counts from canonical inventory metadata and isolated feature-variant probes.
- Share inventory validation/path resolution across config, doctor, version, profile, and integration tooling; verify runtime catalog parity without child startup.
- Measure cold/warm routing across all profiles; retain standalone compatibility and machine selections.

## [1.4.0] - 2026-11-06

- Pin current published cell/runtime revisions in a new snapshot; retain v1.0.0–v1.3.0 unchanged and correct runtime snapshot metadata to 1.1.0.
- Include Genome memory safety, atomic claims, runtime timeout recovery, and clean-install Zod 4 compatibility fixes.
- Replace process-alive smoke checks with isolated MCP initialize/tool discovery and strict version/pin agreement.
- Correct Codex TOML to `mcp_servers`, escape generated values, and verify the 80-combination configuration matrix.
- Record native x86_64/aarch64 Linux Nix builds separately from client authentication, hardware testing, and unresolved vault conflicts.

## [3.0.0] - 2026-10-31

### Changed
- **Version reset to 3.0.0** — per-server version metadata baseline reset (Phase 7). All `package.json`, MCP `ServerInfo.version`, and HTTP metadata now report `3.0.0`. This is a metadata/interface baseline reset; for `hela-plastid` it is not an upgrade from the previous `4.2.0` advert.
