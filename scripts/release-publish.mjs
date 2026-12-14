#!/usr/bin/env node
/**
 * Publish the release that is already committed: tag the release commit and create the
 * GitHub Release from the CHANGELOG section for the current package version.
 *
 * Tags and releases used to be cut by hand and fell behind the version (the page said
 * v1.11.32 while the repo was at 1.15.0). This script is idempotent: a tag or release
 * that already exists is verified instead of recreated, and `--dry-run` prints the plan
 * without touching git or GitHub.
 *
 * Usage: node scripts/release-publish.mjs [--dry-run] [--json] [--help]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function extractReleaseNotes(changelog, version) {
  const lines = String(changelog).split(/\r?\n/);
  const heading = new RegExp(`^## \\[${version.replaceAll('.', '\\.')}\\]`);
  const start = lines.findIndex(line => heading.test(line));
  if (start < 0) throw new Error(`CHANGELOG.md has no ## [${version}] section`);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^## \[/.test(lines[index])) { end = index; break; }
  }
  const body = lines.slice(start + 1, end).join('\n').trim();
  if (!body) throw new Error(`CHANGELOG.md section ${version} is empty`);
  return `${body}\n`;
}

export function releaseActions({ version, changelog, tagExists, releaseExists }) {
  extractReleaseNotes(changelog, version);
  const tag = `v${version}`;
  if (tagExists && releaseExists) return { tag, status: 'published', actions: [] };
  const actions = [];
  if (!tagExists) actions.push('tag-and-push');
  if (!releaseExists) actions.push('create-release');
  return { tag, status: 'pending', actions };
}

function remoteTagSha(output) {
  const rows = String(output ?? '').trim().split('\n').filter(Boolean).map(line => line.split(/\s+/));
  if (!rows.length) return null;
  const peeled = rows.find(row => row[1]?.endsWith('^{}'));
  return (peeled ?? rows[0])[0];
}

/**
 * @param {{version: string, changelog: string, root?: string, dryRun?: boolean, git?: Function, gh?: Function}} options
 */
export function publishRelease({ version, changelog, root = process.cwd(), dryRun = false, git, gh }) {
  const gitCommand = git ?? ((args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }));
  const ghCommand = gh ?? ((args) => spawnSync('gh', args, { cwd: root, encoding: 'utf8' }));
  const notes = extractReleaseNotes(changelog, version);
  const tag = `v${version}`;

  const headResult = gitCommand(['rev-parse', 'HEAD']);
  const head = String(headResult.stdout ?? '').trim();
  if (headResult.status !== 0 || !/^[a-f0-9]{40}$/.test(head)) throw new Error(`git rev-parse HEAD failed: ${String(headResult.stderr ?? '').trim()}`);
  if (String(gitCommand(['status', '--porcelain']).stdout ?? '').trim()) throw new Error('Working tree is dirty; commit the release before publishing');

  const localTag = gitCommand(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]);
  const localTagExists = localTag.status === 0;
  const localSha = String(localTag.stdout ?? '').trim();
  if (localTagExists && localSha !== head) throw new Error(`Tag ${tag} exists at ${localSha.slice(0, 7)}, not at HEAD ${head.slice(0, 7)}`);

  const remoteResult = gitCommand(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]);
  if (remoteResult.status !== 0) throw new Error(`git ls-remote failed: ${String(remoteResult.stderr ?? '').trim()}`);
  const remoteSha = remoteTagSha(remoteResult.stdout);
  if (remoteSha && remoteSha !== head) throw new Error(`Remote tag ${tag} points at ${remoteSha.slice(0, 7)}, not at HEAD ${head.slice(0, 7)}`);

  const existingRelease = ghCommand(['release', 'view', tag, '--json', 'tagName']);
  const releaseExists = existingRelease.status === 0;
  const plan = releaseActions({ version, changelog, tagExists: localTagExists || Boolean(remoteSha), releaseExists });
  if (plan.status === 'published') return { tag, status: 'published', published: false, dryRun, head, actions: [] };
  if (dryRun) return { tag, status: 'pending', published: false, dryRun: true, head, actions: plan.actions };

  if (!localTagExists) {
    const created = gitCommand(['tag', tag, head]);
    if (created.status !== 0) throw new Error(`git tag ${tag} failed: ${String(created.stderr ?? '').trim()}`);
  }
  if (!remoteSha) {
    const pushed = gitCommand(['push', 'origin', tag]);
    if (pushed.status !== 0) throw new Error(`git push ${tag} failed: ${String(pushed.stderr ?? '').trim()}`);
  }
  if (!releaseExists) {
    const notesFile = path.join(os.tmpdir(), `hela-release-notes-${version}-${process.pid}.md`);
    fs.writeFileSync(notesFile, notes, { mode: 0o600 });
    try {
      const release = ghCommand(['release', 'create', tag, '--verify-tag', '--title', tag, '--notes-file', notesFile]);
      if (release.status !== 0) throw new Error(`gh release create failed: ${String(release.stderr ?? release.stdout ?? '').trim()}`);
    } finally {
      fs.rmSync(notesFile, { force: true });
    }
  }
  return { tag, status: 'published', published: true, dryRun: false, head, actions: plan.actions };
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help')) {
    console.log('Usage: node scripts/release-publish.mjs [--dry-run] [--json]\nTags the release commit and creates the GitHub Release from the CHANGELOG section for the current package version.');
    return;
  }
  const unknown = argv.filter(argument => !['--dry-run', '--json'].includes(argument));
  if (unknown.length) throw new Error(`Unknown option: ${unknown[0]}`);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  const result = publishRelease({ version, changelog, root, dryRun: argv.includes('--dry-run') });
  if (argv.includes('--json')) console.log(JSON.stringify(result));
  else if (result.status === 'published') console.log(result.published ? `Published ${result.tag}` : `${result.tag} is already published`);
  else console.log(`Dry run: would publish ${result.tag} (${result.actions.join(', ')}) from ${result.head.slice(0, 7)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
