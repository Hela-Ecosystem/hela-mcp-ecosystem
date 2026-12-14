import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { extractReleaseNotes, publishRelease, releaseActions } from './release-publish.mjs';

const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const CHANGELOG = `# Changelog

## [1.2.3] - 2026-12-15

No cell or runtime pin changes.

### Fixed
- Something real.

## [1.2.2] - 2026-12-14

Older entry.
`;

function fakeGit(overrides = {}) {
  const calls = [];
  const git = args => {
    calls.push(args);
    const key = args.join(' ');
    if (key === 'rev-parse HEAD') return { status: 0, stdout: `${HEAD}\n`, stderr: '' };
    if (key === 'status --porcelain') return { status: overrides.dirty ? 0 : 0, stdout: overrides.dirty ? ' M package.json\n' : '', stderr: '' };
    if (args[0] === 'rev-parse' && args[1] === '--verify') {
      return overrides.localTag === false ? { status: 1, stdout: '', stderr: '' } : { status: 0, stdout: `${overrides.localTag ?? HEAD}\n`, stderr: '' };
    }
    if (args[0] === 'ls-remote') {
      if (overrides.remoteTag === false) return { status: 0, stdout: '', stderr: '' };
      const sha = overrides.remoteTag ?? HEAD;
      return { status: 0, stdout: `${sha}\trefs/tags/v1.2.3\n`, stderr: '' };
    }
    if (args[0] === 'tag' || args[0] === 'push') return { status: 0, stdout: '', stderr: '' };
    return { status: 0, stdout: '', stderr: '' };
  };
  return { git, calls };
}

function fakeGh({ releaseExists = false, onCall = () => {} } = {}) {
  const calls = [];
  const gh = args => {
    calls.push(args);
    onCall(args);
    if (args[0] === 'release' && args[1] === 'view') return releaseExists
      ? { status: 0, stdout: '{"tagName":"v1.2.3"}', stderr: '' }
      : { status: 1, stdout: '', stderr: 'release not found' };
    if (args[0] === 'release' && args[1] === 'create') return { status: 0, stdout: 'created', stderr: '' };
    return { status: 0, stdout: '', stderr: '' };
  };
  return { gh, calls };
}

test('release notes are extracted from the matching CHANGELOG section only', () => {
  const notes = extractReleaseNotes(CHANGELOG, '1.2.3');
  assert.match(notes, /^No cell or runtime pin changes\./);
  assert.match(notes, /- Something real\./);
  assert.equal(notes.includes('Older entry'), false);
  assert.equal(notes.includes('## [1.2.3]'), false);
  assert.throws(() => extractReleaseNotes(CHANGELOG, '9.9.9'), /no ## \[9\.9\.9\] section/);
  assert.throws(() => extractReleaseNotes('## [1.0.0] - x\n\n## [0.9.0]\nold\n', '1.0.0'), /section 1\.0\.0 is empty/);
});

test('release actions are idempotent per surface', () => {
  assert.deepEqual(releaseActions({ version: '1.2.3', changelog: CHANGELOG, tagExists: false, releaseExists: false }).actions,
    ['tag-and-push', 'create-release']);
  assert.deepEqual(releaseActions({ version: '1.2.3', changelog: CHANGELOG, tagExists: true, releaseExists: false }).actions,
    ['create-release']);
  assert.deepEqual(releaseActions({ version: '1.2.3', changelog: CHANGELOG, tagExists: false, releaseExists: true }).actions,
    ['tag-and-push']);
  assert.deepEqual(releaseActions({ version: '1.2.3', changelog: CHANGELOG, tagExists: true, releaseExists: true }),
    { tag: 'v1.2.3', status: 'published', actions: [] });
});

test('dry run reports the plan without writing a tag or release', () => {
  const { git, calls: gitCalls } = fakeGit({ localTag: false, remoteTag: false });
  const { gh, calls: ghCalls } = fakeGh();
  const result = publishRelease({ version: '1.2.3', changelog: CHANGELOG, root: process.cwd(), dryRun: true, git, gh });
  assert.equal(result.status, 'pending');
  assert.equal(result.dryRun, true);
  assert.deepEqual(result.actions, ['tag-and-push', 'create-release']);
  assert.equal(gitCalls.some(args => args[0] === 'tag' || args[0] === 'push'), false);
  assert.equal(ghCalls.some(args => args[1] === 'create'), false);
});

test('publishing tags the head commit and passes the CHANGELOG body to gh release create', () => {
  const { git, calls: gitCalls } = fakeGit({ localTag: false, remoteTag: false });
  let notesSeen = '';
  const { gh, calls: ghCalls } = fakeGh({ onCall: args => {
    if (args[1] === 'create') notesSeen = fs.readFileSync(args[args.indexOf('--notes-file') + 1], 'utf8');
  } });
  const result = publishRelease({ version: '1.2.3', changelog: CHANGELOG, root: process.cwd(), git, gh });
  assert.equal(result.status, 'published');
  assert.equal(result.published, true);
  assert.deepEqual(gitCalls.find(args => args[0] === 'tag'), ['tag', 'v1.2.3', HEAD]);
  assert.deepEqual(gitCalls.find(args => args[0] === 'push'), ['push', 'origin', 'v1.2.3']);
  const create = ghCalls.find(args => args[1] === 'create');
  assert.deepEqual(create.slice(0, 6), ['release', 'create', 'v1.2.3', '--verify-tag', '--title', 'v1.2.3']);
  assert.match(notesSeen, /^No cell or runtime pin changes\./);
  assert.match(notesSeen, /- Something real\./);
  assert.equal(fs.existsSync(create[create.indexOf('--notes-file') + 1]), false, 'temporary notes file is removed');
});

test('an existing tag and release are verified, never recreated', () => {
  const { git, calls: gitCalls } = fakeGit();
  const { gh, calls: ghCalls } = fakeGh({ releaseExists: true });
  const result = publishRelease({ version: '1.2.3', changelog: CHANGELOG, root: process.cwd(), git, gh });
  assert.equal(result.status, 'published');
  assert.equal(result.published, false);
  assert.equal(gitCalls.some(args => args[0] === 'tag' || args[0] === 'push'), false);
  assert.equal(ghCalls.some(args => args[1] === 'create'), false);
});

test('a dirty tree or a tag pointing at another commit is refused before any write', () => {
  const dirty = fakeGit({ dirty: true });
  assert.throws(() => publishRelease({ version: '1.2.3', changelog: CHANGELOG, git: dirty.git, gh: fakeGh().gh }),
    /Working tree is dirty/);
  const movedLocal = fakeGit({ localTag: OTHER });
  assert.throws(() => publishRelease({ version: '1.2.3', changelog: CHANGELOG, git: movedLocal.git, gh: fakeGh().gh }),
    /exists at bbbbbbb/);
  const movedRemote = fakeGit({ localTag: false, remoteTag: OTHER });
  assert.throws(() => publishRelease({ version: '1.2.3', changelog: CHANGELOG, git: movedRemote.git, gh: fakeGh().gh }),
    /Remote tag v1\.2\.3 points at bbbbbbb/);
});
