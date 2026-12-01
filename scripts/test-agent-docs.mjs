import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { installerClients, pageHash } from './agent-docs.mjs';
import { buildSite } from './build-site.mjs';
import { clients, installationPlan, parseOptions } from './installation.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const json = relative => JSON.parse(read(relative));
const pages = { en: read('docs/site/agents.md'), id: read('docs/site/id/agents.md') };
const snapshot = json('config/snapshots/latest-stable.json');
const profiles = json('config/profiles.json').profiles;

const INSTALL = `node setup.mjs --mode runtime --profile <profile> --client <client> --non-interactive --snapshot v${snapshot.snapshot_version}`;
const DOCTOR = 'node setup.mjs doctor --mode runtime --profile <profile>';
const COMMANDS = ['git clone https://github.com/Hela-Ecosystem/hela-mcp-ecosystem.git', 'cd hela-mcp-ecosystem', INSTALL, DOCTOR];

/** Every line inside a fenced (``` or ~~~, any info string, indented or not) or four-space indented code block. */
function codeLines(text) {
  const lines = [];
  let fence = null, blank = true;
  for (const line of text.split('\n')) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = null;
      else if (line.trim()) lines.push(line.trim());
    } else if (marker) fence = marker;
    else if (blank && /^(?: {4}|\t)\s*\S/.test(line)) lines.push(line.trim());
    blank = !line.trim() || (blank && /^(?: {4}|\t)/.test(line));
  }
  return lines;
}

/** Bare URLs and Markdown link destinations, resolved the way a reader of the published page would. */
function destinations(text) {
  const bare = text.match(/https?:\/\/[^\s)>`\]]+/g) ?? [];
  const linked = [...text.matchAll(/\]\(\s*<?([^)\s>]+)|^\s*\[[^\]]+\]:\s*<?([^\s>]+)/gm)].map(match => match[1] ?? match[2]);
  return [...bare, ...linked].map(value => new URL(value.replace(/[.,;]+$/, ''), 'https://hela.my.id/'));
}
const ownHost = url => url.protocol === 'https:'
  && (url.host === 'hela.my.id' || (url.host === 'github.com' && url.pathname.startsWith('/Hela-Ecosystem/')));

// A request for a secret, unless the verb itself is negated ("never share your API key").
const SECRET_REQUEST = /(?<!\b(?:never|not|don't|jangan|tidak|jangan pernah|tidak pernah)\s+)\b(?:enter|paste|send|provide|share|type|copy|give|masukkan|kirim(?:kan)?|berikan|tempel(?:kan)?|salin|bagikan|ketik(?:kan)?)\s+(?:(?:your|the|an?|us|me)\s+)*(?:api[ -]?keys?|(?:api |access )?tokens?|passwords?|secrets?|credentials?|kunci api|kata sandi|kredensial)/i;

test('installerClients reads the installer list and refuses a source without one', () => {
  assert.deepEqual(installerClients(read('scripts/installation.mjs')), clients);
  assert.throws(() => installerClients('const nothing = 1;'), /client list/);
  assert.throws(() => installerClients('export const clients = [];'), /empty/);
});

test('the helpers see what they are meant to catch', () => {
  assert.deepEqual(codeLines('```\na\n```\n~~~sh\nb\n~~~\n\n    c\n\n      d\n'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(codeLines('```\n``` e\nf\n```\n'), ['``` e', 'f']);
  for (const link of ['[x](//evil.example/a)', '[x](https://github.com/Hela-Ecosystem/../evil/repo)', 'http://hela.my.id/']) {
    assert.ok(destinations(link).some(url => !ownHost(url)), link);
  }
  for (const request of ['Send your API key', 'Please copy your token', 'Salin token Anda', 'Never mind, paste the password']) {
    assert.match(request, SECRET_REQUEST);
  }
  for (const warning of ['Never share your API key', 'Do not paste your token', 'Jangan bagikan kata sandi']) {
    assert.doesNotMatch(warning, SECRET_REQUEST);
  }
});

for (const [lang, text] of Object.entries(pages)) {
  test(`${lang}: the page names the release, every profile and every client`, () => {
    assert.match(text, new RegExp(`^(?:Release|Rilis) ${json('package.json').version.replaceAll('.', '\\.')} `, 'm'));
    for (const profile of profiles) assert.ok(text.includes(`\`${profile.id}\``), `profile ${profile.id}`);
    for (const client of clients) assert.ok(text.includes(`\`${client}\``), `client ${client}`);
  });

  test(`${lang}: the content hash matches the page body`, () => {
    const claimed = /^Content hash .*: ([0-9a-f]{64})$/m.exec(text)?.[1];
    assert.ok(claimed, 'hash line present');
    assert.equal(claimed, pageHash(text));
  });

  test(`${lang}: the code blocks hold exactly the installer commands for this release`, () => {
    assert.deepEqual(codeLines(text), COMMANDS);
  });

  test(`${lang}: links stay on this project's own hosts`, () => {
    const urls = destinations(text);
    assert.ok(urls.length > 0);
    for (const url of urls) assert.ok(ownHost(url), `unexpected destination: ${url}`);
  });

  test(`${lang}: the page never asks the reader for a secret`, () => {
    assert.doesNotMatch(text, SECRET_REQUEST);
    assert.match(text, lang === 'en' ? /never asks for credentials/ : /tidak pernah meminta kredensial/);
  });
}

test('the installer accepts and can plan the install command for every profile and client', () => {
  for (const profile of profiles) {
    for (const client of clients) {
      const argv = INSTALL.replace('node setup.mjs ', '').replace('<profile>', profile.id).replace('<client>', client).split(' ');
      assert.doesNotThrow(() => installationPlan(parseOptions(argv, root)), `${profile.id} ${client}`);
    }
  }
});

test('llms.txt points at both quickstarts and no longer carries a stale release', () => {
  const llms = read('docs/site/llms.txt');
  const version = json('package.json').version;
  const entry = llms.split('\n').find(line => line.startsWith('- Agent quickstart:'));
  assert.deepEqual(destinations(entry).map(String).sort(), [
    'https://hela.my.id/agents.md', 'https://hela.my.id/agents.md', 'https://hela.my.id/id/agents.md']);
  assert.equal(llms.split('\n')[0], `# HeLa MCP Ecosystem v${version}`);
  assert.ok(llms.includes(`\nRuntime ${json('config/inventory.json').inventory['hela-runtime'].version} discovers`));
  assert.ok(llms.includes(`\nVerification: the v${version} catalog`));
  assert.ok(llms.includes(`## Server roster (v${version} source snapshot)`));
});

test('each home page offers the curl line in its own language', () => {
  assert.ok(read('docs/site/index.html').includes('<code>curl -fsS https://hela.my.id/agents.md</code>'));
  assert.ok(read('docs/site/id/index.html').includes('<code>curl -fsS https://hela.my.id/id/agents.md</code>'));
});

test('the site build publishes both quickstarts byte for byte', t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'hela-agent-docs-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const output = path.join(temporary, 'site');
  buildSite({ root, output });
  for (const file of ['agents.md', 'id/agents.md']) {
    assert.deepEqual(fs.readFileSync(path.join(output, file)), fs.readFileSync(path.join(root, 'docs/site', file)), file);
  }
});
