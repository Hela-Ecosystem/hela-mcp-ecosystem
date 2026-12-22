# Contributing to the HeLa MCP Ecosystem

Thank you for your interest in contributing to the **HeLa MCP Ecosystem**! This document provides guidelines and information for contributors and maintainers.

![Blotcat carefully placing a new, glowing building block on top of an established, complex structure](assets/blotcat-contributing.jpg)

---

## 1. Architectural Boundaries & 10-MCP Ceiling

* **The 10-MCP Capability Ceiling**: The ecosystem maintains exactly 10 canonical MCP servers (7 core headless, 3 specialized GUI/device). Contributions focus on reliability, performance, tool quality, and testing rather than adding new server repositories.
* **The 4-Tier Naming Architecture**:
  * Tier 1: Public Identity (`HeLa <Component>`, e.g. *HeLa Mitosis*, *HeLa Genome*)
  * Tier 2: Machine Identifier (`hela-*`, e.g. `hela-mitosis`, `hela-genome`)
  * Tier 3: Technical Source Repository (`chaining-mcp`, `project-mcp`, etc.)
  * Tier 4: Immutable Commit Hash (the selected immutable snapshot in `config/snapshots/`)
* **Repository Autonomy**: Upstream repositories remain independent and modular.

---

## 2. Development & Verification Workflow

### 2.1 Local Environment Setup
```bash
git clone https://github.com/Hela-Ecosystem/hela-mcp-ecosystem.git
cd hela-mcp-ecosystem
node setup.mjs --profile dev-workspace --client skip --non-interactive
```

### 2.2 Running Diagnostics & Tests
Before submitting changes, ensure all test suites pass locally:

```bash
# 1. Run diagnostic health checks
npm run doctor

# 2. Run 96-combination client configuration checks
npm run test:matrix

# 3. Run standalone MCP integration (tool counts depend on features)
npm test

# 4. Keep generated versions, tool references and site metadata current
npm ci --ignore-scripts
npm run docs:generate
npm run docs:check
npm run test:docs

# 5. Run configured pre-commit checks
pre-commit run --all-files
```

### 2.3 Version bumps touch seven surfaces

A release is only consistent when every surface names the same version. `npm run docs:check`
ends with `scripts/check-release-consistency.mjs`, which fails with a per-surface list, so
this is enforced rather than remembered:

| Surface | What it must say |
|---|---|
| `package.json` | the version itself — the source of truth |
| `config/snapshots/v<version>.json` | exists, with matching `snapshot_version` |
| `config/snapshots/latest-stable.json` | `snapshot_version` = new version |
| `README.md` | `Current source snapshot: **v<version>**` |
| `CHANGELOG.md` | leading `## [<version>] - YYYY-MM-DD` entry |
| `RELEASE_NOTES.md` | leading `## v<version>` entry |
| `docs/current-versions.md` | `Ecosystem **<version>**` |
| `config/inventory.json` | top-level `version` = new version (it supplies the standalone Docker tag) |

When the cell checkouts sit beside this repository, the same check also verifies each cell's
`package.json`/`package-lock.json` versions, changelog order and absence of a stale `[Unreleased]`
block, and regenerates (`--check --servers`) their README version banner and `docs/TOOLS.md`. CI
checks out only this repository, so that block is skipped there.

Pinning a cell to a new commit also has to land in `config/inventory.json` (`revision` and `version`),
which must agree with the snapshot. `scripts/pin-release.mjs` does all of it in one step:

```bash
npm run release:status                                   # which pins are behind their branch, read only
npm run release:pin -- runtime=<40-char commit> --note "what changed"        # dry run
npm run release:pin -- runtime=<40-char commit> --note "what changed" --write
```

It fetches each commit to prove it exists and to read its package version, then rewrites the snapshot pair,
the inventory, `package.json`, `package-lock.json`, `CHANGELOG.md` and `RELEASE_NOTES.md`, and runs
`generate-docs.mjs` and the consistency check. If a step fails or is interrupted, every file it writes is restored
(after a hard kill, restore them with git and delete `.pin-release.lock`). Pinning a cell other than
the runtime also regenerates the tool catalog, which probes real builds: first check out each cell beside this
repository at its pinned commit and build it. It never chooses a commit: a pin stays a reviewed decision. Update
the snapshot's `verification` block by hand if the test counts changed.

The pin tool also reads the cell's `package-lock.json` at that commit and refuses the pin if a dependency
has an install script that the cell's `installScripts` list in `config/inventory.json` does not name. Read
what the new script does before adding it. The installer applies the same check before `npm ci`. Under
npm 12, which blocks dependency install scripts by default, it allows exactly that list through an npmrc in
the isolated build home and sets `strict-allow-scripts`, so a missing entry fails the install instead of
leaving a native module without its binary. A cell's own `package.json` `allowScripts` field takes precedence over
that npmrc as a whole rather than merging with it, so if a cell ever declares one, it must list every
package its lockfile marks with `hasInstallScript`.

The snapshot pair is the one people forget, and forgetting it is not cosmetic: docs then
advertise `--snapshot v<version>`, and the installer has nothing to resolve. Regenerate the
rest rather than editing by hand:

```bash
npm version <version> --no-git-tag-version
npm run catalog:generate -- --canonical # release documentation; full canonical schema set
npm run docs:generate
npm run docs:check           # includes the consistency guard
```

After the release commit is pushed, publish the tag and GitHub Release from that version's
`CHANGELOG.md` section. The command is idempotent: an existing tag or release is verified and
never recreated, it refuses a dirty worktree or a tag that points at another commit, and
`--dry-run` prints the plan without touching git or GitHub:

```bash
npm run release:publish -- --dry-run
npm run release:publish
```

### 2.3 Build and preview the complete documentation site

Use Node.js 22 LTS. Markdown rendering is a pinned build-only dependency; visitors receive static HTML, not a client-side Markdown framework.

```bash
npm ci --ignore-scripts
npm run docs:generate
npm run docs:build
python3 -m http.server 8080 --bind 127.0.0.1 --directory _site
```

Open `http://127.0.0.1:8080/library.html`. The builder publishes tracked root documentation, all Markdown under `docs/` (except website source files), the license, and public configuration examples. Add new documents to Git before building so they enter the publication inventory. Untracked notes, credentials, databases, Git internals and unrelated directories are not published.

The document bodies remain in their source language; English and Indonesian navigation lead to the same source content. Dated verification reports are labeled historical. Relative document links, heading anchors and illustrations resolve within the website; original source downloads and `llms-full.txt` are generated from the same files.

`npm run test:docs` checks publication coverage, links and anchors, safe Markdown rendering, source downloads, search, and deterministic builds. The existing Pages workflow installs the locked dependencies, checks the docs, and publishes `_site` to `gh-pages` when public documentation changes. Do not edit `_site` by hand.

---

## 3. Pull Request Guidelines

1. **Target Branch**: Target the maintained default branch (`master`) unless a maintainer requests a release/development branch.
2. **Commit Conventions**: Follow standard Conventional Commits:
   * `feat(scope): ...`
   * `fix(scope): ...`
   * `docs(scope): ...`
   * `test(scope): ...`
   * `chore(scope): ...`
3. **CI Matrix Conformance**: Configuration checks cover `ubuntu-latest` and `macos-latest` on Node.js 18, 20, and 22; documentation builds and tests run on Node 22. This is not MCP runtime compatibility evidence for Node 18; use Node 22 LTS for the tested full-stack development environment. Hardware, provider and authenticated GUI integrations need separate validation.

---

## 4. Attribution & Recognition

The HeLa project respectfully recognizes **Henrietta Lacks** and the enduring scientific legacy of HeLa cells as an inspiration for immortal, modular cellular architecture in software.
