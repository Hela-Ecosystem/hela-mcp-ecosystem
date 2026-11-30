import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { installerClients, pageHash } from './agent-docs.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const json = relative => JSON.parse(read(relative));
const pages = { en: read('docs/site/agents.md'), id: read('docs/site/id/agents.md') };
const snapshot = json('config/snapshots/latest-stable.json');
const profiles = json('config/profiles.json').profiles;
const clients = installerClients(read('scripts/installation.mjs'));
const codeLines = text => [...text.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].flatMap(block => block[1].split('\n').filter(Boolean));

test('installerClients reads the installer list and refuses a source without one', () => {
  assert.ok(clients.includes('claude') && clients.includes('skip'));
  assert.throws(() => installerClients('const nothing = 1;'), /client list/);
});

for (const [lang, text] of Object.entries(pages)) {
  test(`${lang}: the page names the release, every profile and every client`, () => {
    assert.ok(text.includes(`--snapshot v${snapshot.snapshot_version}`), 'install command pins the release snapshot');
    for (const profile of profiles) assert.ok(text.includes(`\`${profile.id}\``), `profile ${profile.id}`);
    for (const client of clients) assert.ok(text.includes(`\`${client}\``), `client ${client}`);
  });

  test(`${lang}: the content hash matches the page body`, () => {
    const claimed = /^Content hash .*: ([0-9a-f]{64})$/m.exec(text)?.[1];
    assert.ok(claimed, 'hash line present');
    assert.equal(claimed, pageHash(text));
  });

  test(`${lang}: only installer commands appear in code blocks`, () => {
    const allowed = [/^git clone https:\/\/github\.com\/Hela-Ecosystem\/hela-mcp-ecosystem\.git$/, /^cd hela-mcp-ecosystem$/, /^node setup\.mjs (--mode|doctor) /];
    const lines = codeLines(text);
    assert.ok(lines.length >= 4);
    for (const line of lines) assert.ok(allowed.some(pattern => pattern.test(line)), `unexpected command: ${line}`);
  });

  test(`${lang}: links stay on this project's own hosts`, () => {
    const urls = text.match(/https?:\/\/[^\s)>`]+/g) ?? [];
    assert.ok(urls.length > 0);
    for (const url of urls) {
      assert.ok(url.startsWith('https://github.com/Hela-Ecosystem/') || url.startsWith('https://hela.my.id/'), `unexpected host: ${url}`);
    }
  });

  test(`${lang}: the page never asks the reader for a secret`, () => {
    const asks = /(enter|paste|send|provide|share|type|masukkan|kirim|berikan|tempel)\s+(your\s+|the\s+|anda\s+)?(api[ -]?keys?|tokens?|passwords?|secrets?|credentials?|kunci api|kata sandi|kredensial)/i;
    assert.doesNotMatch(text, asks);
    assert.match(text, lang === 'en' ? /never asks for credentials/ : /tidak pernah meminta kredensial/);
  });
}

test('both languages give the same commands', () => {
  assert.deepEqual(codeLines(pages.id), codeLines(pages.en));
});

test('llms.txt points at the quickstart and no longer carries a stale release', () => {
  const llms = read('docs/site/llms.txt');
  const version = json('package.json').version;
  assert.match(llms, /https:\/\/hela\.my\.id\/agents\.md/);
  assert.ok(llms.startsWith(`# HeLa MCP Ecosystem v${version}`));
  assert.ok(llms.includes(`## Server roster (v${version} source snapshot)`));
});

test('both home pages offer the curl line', () => {
  for (const file of ['docs/site/index.html', 'docs/site/id/index.html']) {
    assert.ok(read(file).includes('curl -s https://hela.my.id/agents.md'), file);
  }
});
