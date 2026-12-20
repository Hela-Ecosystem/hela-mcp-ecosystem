# Hosted control plane: authenticated runtime and HeLa Console

Since runtime **1.6.0**, one HeLa Runtime can serve as the centralized entry point for every MCP client on a VPS or home server with a domain — protected by scoped bearer tokens and managed from a browser dashboard, **HeLa Console**.

The same runtime binary and console work with any profile: a slim `minimal` install (3 cells), a full `dev-workspace` install (8 cells), or `all` (10 cells). Stdio transport is unchanged and still needs no token.

![Blotcat plugging MCP server cables into the central AI Hub](../assets/blotcat-hero.jpg)

## Components

| Component | Repository | Role |
| --- | --- | --- |
| HeLa Runtime | [Hela-Ecosystem/hela-runtime](https://github.com/Hela-Ecosystem/hela-runtime) | MCP endpoint (`/mcp`), bearer auth, per-token scopes and limits, local admin API |
| HeLa Console | [Hela-Ecosystem/hela-console](https://github.com/Hela-Ecosystem/hela-console) | Browser dashboard + single-admin login; authenticates and proxies to the runtime admin API |
| Deployment recipe | [hela-runtime/deploy](https://github.com/Hela-Ecosystem/hela-runtime/tree/master/deploy) | Docker Compose file, Caddy TLS config, `.env.example`, rollout notes |

The console is a separate process and package. It never talks to MCP clients directly; it calls the runtime's loopback admin API with a shared admin token. You can upgrade or restart it without touching cell processes.

## Topology

```text
MCP clients ── HTTPS ──▶ reverse proxy (Caddy) ── /mcp, /healthz ──▶ runtime 127.0.0.1:8787
operator browser ── HTTPS ── / ─────────────────▶ console 127.0.0.1:8092 ──▶ admin API 127.0.0.1:8091
```

- The reverse proxy is the only public listener (ports 80/443). It terminates TLS and routes `/mcp*` (plus `/healthz`) to the runtime and everything else to the console.
- The admin API (`--admin-port`, default `8091`) binds `127.0.0.1` by default and requires `X-Admin-Token`. `--admin-host` is only for a private container network such as the Compose example; never publish it through the proxy.
- Runtime state lives under `--state-dir` / `HELA_STATE_DIR` (default `~/.local/state/hela-runtime`): `tokens.json`, `audit.jsonl`, and `admin.token`, all mode 0600. Console state lives under `--state-dir` / `HELA_CONSOLE_STATE_DIR` (default `~/.local/state/hela-console`).

## Quick start (local, no Docker)

Build the runtime and console:

```bash
git clone https://github.com/Hela-Ecosystem/hela-runtime.git
cd hela-runtime && npm ci && npm run build

git clone https://github.com/Hela-Ecosystem/hela-console.git
cd ../hela-console && npm ci && npm run build
```

Start the runtime in HTTP mode on loopback with a chosen profile, then start the console:

```bash
# terminal 1 — runtime (auth on by default; 127.0.0.1:8080)
HELA_PROFILE=all node /path/to/hela-runtime/dist/index.js --transport http --port 8090 --admin-port 8091

# terminal 2 — console (reads <state>/admin.token automatically when shared HELA_STATE_DIR)
HELA_ADMIN_URL=http://127.0.0.1:8091 node /path/to/hela-console/dist/index.js --port 8092
```

1. On first start the console prints a one-time bootstrap token to stderr and writes it to `<console-state-dir>/bootstrap.token` (mode 0600). Enter it on `http://127.0.0.1:8092` with a new admin password (12+ characters; optional TOTP).
2. Open **Clients**, create a token (`read-only`, `standard`, `full`, or custom scope), and copy the MCP client configuration snippet shown once. It points clients at `http://127.0.0.1:8090/mcp` with `Authorization: Bearer hlk_…`.
3. For a hosted domain, put a TLS reverse proxy in front or use the Compose recipe below.

If the runtime and console run as different users or on different hosts, set the same secret with `HELA_ADMIN_TOKEN` or point the console at the token file with `HELA_ADMIN_TOKEN_FILE`.

## Docker Compose + Caddy

The runtime repository ships a production-oriented layout under `deploy/` (see [deploy/README.md](https://github.com/Hela-Ecosystem/hela-runtime/blob/master/deploy/README.md)):

```text
hela-mcp-ecosystem/   # mounted read-only at /ecosystem
hela-runtime/         # includes deploy/
hela-console/         # console UI + API
```

```bash
cd hela-runtime/deploy
cp .env.example .env
# set DOMAIN and HELA_ADMIN_TOKEN=$(openssl rand -hex 32), choose HELA_PROFILE
docker compose up -d --build
docker compose logs -f console    # first-run bootstrap token
```

Open `https://$DOMAIN/`, complete setup, and create tokens under **Clients**. Caddy obtains and renews certificates automatically; only ports 80/443 are published. Runtime HTTP `8787`, admin API `8091`, and console `8092` stay on the internal Docker network. To reset a lost console password or TOTP device, stop the console container, remove `<console-state-dir>/console-state.json`, and start it again to issue a new bootstrap token.

The same files work behind an existing nginx/Caddy reverse proxy without Docker: route `/mcp*` to the runtime and `/` to the console, set `HELA_CONSOLE_COOKIE_SECURE=1` (or rely on `X-Forwarded-Proto: https`), and optionally `HELA_CONSOLE_TRUST_PROXY=1` so login rate limiting uses the first `X-Forwarded-For` hop. Leave trust-proxy off when the console port is directly reachable.

## Client tokens and scopes

Tokens use the format `hlk_<keyId>_<secret>`. Only a SHA-256 hash of the secret is stored; the raw token is shown once at creation. Revocation and expiry take effect on the next request.

| Scope | Cells | Runtime tools |
| --- | --- | --- |
| `read-only` | `hela-membrane`, `hela-genome`, `hela-enzyme` | `hela.catalog.list`, `hela.catalog.search` |
| `standard` | read-only plus `hela-cytosol`, `hela-phenotype`, `hela-mitosis`, `hela-plastid` (those present in the profile) | catalog tools + `hela.pipe`, `hela.agent.plan` |
| `full` | every cell in the profile | every runtime tool |
| custom | chosen cell ids (empty = no cell tools) | chosen runtime tools (`hela.pipe`, `hela.agent.run`, `hela.agent.plan`, `hela.catalog.list`, `hela.catalog.search`, `hela.update.check`, `hela.update.apply`) |

Scope is enforced on `tools/list`, direct `tools/call`, every `hela.pipe` step, and every call the native agent dispatches. A token cannot choose a profile wider than the running runtime's `HELA_PROFILE`. `null` means unrestricted within the profile.

Per-token request limits (environment variables on the runtime):

| Variable | Default | Behaviour over limit |
| --- | --- | --- |
| `HELA_MAX_BODY_BYTES` | `1048576` (1 MiB) | `413` |
| `HELA_RATE_PER_MINUTE` | `120` | `429` with `Retry-After` |
| `HELA_MAX_CONCURRENT` | `20` | `429` |

Create a token without the console:

```bash
curl -s -X POST http://127.0.0.1:8091/admin/v1/tokens \
  -H "x-admin-token: $(cat ~/.local/state/hela-runtime/admin.token)" \
  -H 'content-type: application/json' \
  -d '{"label":"laptop","allowedCells":["hela-membrane","hela-genome"],"allowedRuntimeTools":["hela.pipe"]}'
```

The response contains `token` once and a metadata `record`. Use it on `/mcp` with `Authorization: Bearer hlk_…`. Missing, invalid, revoked, or expired tokens receive `401` with `WWW-Authenticate: Bearer`.

## Runtime CLI and environment reference

| Flag | Environment | Default | Notes |
| --- | --- | --- | --- |
| `--transport stdio\|http` | `HELA_TRANSPORT` | `stdio` | Stdio needs no auth |
| `--host <addr>` | `HELA_HTTP_HOST` | `127.0.0.1` | Use `0.0.0.0` only behind a proxy or private network |
| `--port <n>` | `HELA_HTTP_PORT` | `8080` | HTTP MCP listener |
| `--auth` / `--no-auth` | `HELA_AUTH=on\|off` | auth on for HTTP | `--no-auth` is accepted on loopback |
| `--allow-insecure-no-auth` | `HELA_ALLOW_INSECURE_NO_AUTH=1` | off | Explicit warned opt-in for `--no-auth` on a non-loopback host; leaves `/mcp` open to anyone who can reach the port |
| `--admin-port <n>` | `HELA_ADMIN_PORT` | `8091` | `0` disables the admin API |
| `--admin-host <addr>` | `HELA_ADMIN_HOST` | `127.0.0.1` | Only for a private container network |
| `--state-dir <dir>` | `HELA_STATE_DIR` | `~/.local/state/hela-runtime` | Tokens, audit, admin token |
| — | `HELA_ADMIN_TOKEN` | random per start, written to `admin.token` | Shared secret with the console |
| — | `HELA_PROFILE` | `minimal` | Profile: `minimal`, `dev-workspace`, `all`, etc. |

For backwards compatibility with older open HTTP deployments, a busy admin API port no longer aborts startup: the runtime logs a warning and continues without the admin API. `--no-auth` on a non-loopback host still fails unless `--allow-insecure-no-auth` is passed, and stdio stays the default.

Console CLI and environment:

| Flag | Environment | Default |
| --- | --- | --- |
| `--host <addr>` | `HELA_CONSOLE_HOST` | `127.0.0.1` |
| `--port <n>` | `HELA_CONSOLE_PORT` | `8092` |
| `--state-dir <dir>` | `HELA_CONSOLE_STATE_DIR` | `$HELA_STATE_DIR/console`, else `~/.local/state/hela-console` |
| — | `HELA_ADMIN_URL` | `http://127.0.0.1:8091` |
| — | `HELA_ADMIN_TOKEN` or `HELA_ADMIN_TOKEN_FILE` | reads `<state>/admin.token` |
| — | `HELA_CONSOLE_COOKIE_SECURE=1` | `Secure` cookie also when TLS is signalled another way |
| — | `HELA_CONSOLE_TRUST_PROXY=1` | Trust the first `X-Forwarded-For` hop for login rate limiting |

## Console pages

- **Overview** — version, profile, readiness, uptime, transport/auth state, per-cell cards (state, tools, starts/restarts/failures, average/max latency) with restart, and recent runtime events (polled every 5 s).
- **Catalog** — search and filter the aggregated tool catalog by cell, see live vs cached cells, open a tool's schema, and send it to the Playground.
- **Clients** — create tokens from presets or custom scope, reveal the token and a ready MCP client snippet once, and revoke tokens.
- **Playground** — invoke a single tool or a `hela.pipe` chain through the admin dispatch path; destructive calls require an explicit confirmation modal and are audited.
- **Logs** — runtime events (live SSE stream with polling fallback) and the audit trail (allowed/denied invocations, token changes, admin actions, login events).
- **Updates** — check for a newer snapshot and apply it with typed `APPLY` confirmation; applying reports that the runtime/client must restart.
- **Settings** — change the admin password, enable/disable TOTP, and sign out. Sessions are in-memory (8 h idle, 24 h absolute), rotated on login, and revoked on password change.

## Admin API summary

Base path `/admin/v1` on the admin listener; every request requires `X-Admin-Token`. Mutating calls are written to the audit log.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/status` | Version, profile, passive mode, transport, auth mode, uptime, readiness |
| GET | `/health` | Detailed health snapshot (counters, cells, manifest sources) |
| GET | `/cells` | Cell state, tool counts, counters, manifest source |
| GET | `/catalog?q=&cell=&limit=&cursor=` | Paginated tool catalog with schemas and live flags |
| GET | `/config` | Effective non-secret configuration and limits |
| GET / POST | `/tokens` | List metadata / create a token (raw token returned once) |
| DELETE | `/tokens/:id` | Revoke a token |
| GET | `/audit?limit=&since=&tokenId=&cell=` | Audit events, newest first |
| GET | `/logs?cell=&since=&limit=` | Runtime event ring buffer |
| GET | `/events` | Server-Sent Events stream of runtime events |
| POST | `/cells/:id/restart` | Stop a running cell; the next call starts it lazily |
| POST | `/invoke` | Operator tool call (`{tool, args, confirm}`); destructive tools need `confirm: true` |
| GET / POST | `/updates/check`, `/updates/apply` | Update check / confirmation-gated apply |

## Security model

- Transport is the public boundary: stdio relies on the parent process; HTTP requires a bearer token by default. The runtime binds loopback unless `--host` is given.
- The public `/healthz` on an auth-enabled listener returns only `{"status":"ok"}`. Detailed health, counters, and cell lists need a valid bearer token or the admin API.
- Console login uses scrypt password hashing, optional single-use TOTP codes, hashed sessions, SameSite=Strict HttpOnly cookies, CSRF tokens on every mutation, per-IP failed-login throttling (5 per minute, then 30 s / 2 min / 10 min), security headers, and a restrictive Content-Security-Policy.
- Tool arguments, Authorization headers, and raw tokens are never written to runtime logs, audit rows, or API listings. Audit records keep token id, cell, tool, outcome, duration, and error class only.
- Destructive tools identified by tool annotations or known mutating/shell/agent tools require confirmation in the Playground; updates and the native agent run are always confirmation-gated.
- The Mitosis internal callback endpoint remains loopback-only with a random capability path and accepts no user tokens.

## Verification and troubleshooting

- Runtime: `npm test` in `hela-runtime` covers token hashing/revocation/expiry, 401/health gating, body and rate limits, scoped list/direct/pipe dispatch, admin API lifecycle, SSE, and the non-loopback `--no-auth` guard.
- Console: `npm test` in `hela-console` covers setup/login, TOTP, rate limits, CSRF, proxy header replacement, SSE streaming, static files, and traversal/limit handling.
- **Diagnostics:** if the console returns **502**, the runtime admin API is unreachable or `admin.token` does not match — check that both processes are running and share the state dir or `HELA_ADMIN_TOKEN`. A **401** from `/mcp` means a missing/revoked/expired token; create a new one in **Clients**. If a cell shows `crashed`, restart the runtime or inspect `/logs`; restarting a running cell only stops it, and the next tool call boots it again.
- For MCP URL checks against a secured runtime, set `HELA_HTTP_TOKEN=hlk_…` so `node setup.mjs doctor --url https://your-domain/mcp` sends the bearer header.
- Deployment records: see [installation](installation.md), [on-demand runtime](on-demand-runtime.md), [profiles](profiles.md), and [troubleshooting](troubleshooting.md).
