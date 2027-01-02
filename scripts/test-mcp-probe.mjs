import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { probeMcp } from './mcp-probe.mjs';
import { parseCatalogOptions, catalogProbeOptions } from './generate-tool-catalog.mjs';

test('probes a real MCP handshake without inheriting production memory or credentials', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hela-probe-fixture-'));
  const fixture = join(root, 'server.mjs');
  const inherited = { ...process.env };
  process.env.HELA_GENOME_OBSIDIAN_VAULT = '/production-vault-must-not-be-used';
  process.env.HELA_GENOME_OBSIDIAN_SYNC_CMD = 'must-not-run';
  process.env.OPENROUTER_API_KEY = 'synthetic-sentinel';
  try {
    writeFileSync(fixture, `import readline from 'node:readline';
      readline.createInterface({input:process.stdin}).on('line',line=>{
        const m=JSON.parse(line);if(m.id===undefined)return;
        const result=m.method==='initialize'?{serverInfo:{name:'fixture',version:'1.0.0'},capabilities:{tools:{}}}:
          {tools:[{name:'fixture',inputSchema:{type:'object'},description:JSON.stringify({
            vault:!!process.env.HELA_GENOME_OBSIDIAN_VAULT,hook:!!process.env.HELA_GENOME_OBSIDIAN_SYNC_CMD,
            credential:!!process.env.OPENROUTER_API_KEY,testMode:process.env.NODE_ENV==='test',
            isolatedRoot:process.env.GUARDIAN_PROJECT_ROOT===process.cwd()})}]};
        console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result}));
      });`);
    const result = await probeMcp(fixture, { timeoutMs: 1000 });
    assert.equal(result.serverInfo.version, '1.0.0');
    assert.deepEqual(JSON.parse(result.tools[0].description), {
      vault: false, hook: false, credential: false, testMode: true, isolatedRoot: true,
    });
    // macOS exposes its temporary directory through /var -> /private/var.
    // Reproduce the same path alias on Linux; the child resolves its cwd.
    const actualTemp = join(root, 'actual-temp');
    const aliasTemp = join(root, 'alias-temp');
    mkdirSync(actualTemp);
    symlinkSync(actualTemp, aliasTemp, 'junction');
    process.env.TMPDIR = aliasTemp;
    process.env.TEMP = aliasTemp;
    process.env.TMP = aliasTemp;
    const aliased = await probeMcp(fixture, { timeoutMs: 1000 });
    assert.deepEqual(JSON.parse(aliased.tools[0].description), {
      vault: false, hook: false, credential: false, testMode: true, isolatedRoot: true,
    });
  } finally {
    // Restore native environment entries before removing the temporary alias.
    for (const key of ['TMPDIR', 'TEMP', 'TMP', 'HELA_GENOME_OBSIDIAN_VAULT',
      'HELA_GENOME_OBSIDIAN_SYNC_CMD', 'OPENROUTER_API_KEY']) {
      if (inherited[key] === undefined) delete process.env[key];
      else process.env[key] = inherited[key];
    }
    rmSync(root, { recursive: true, force: true });
  }
});

test('silent and early-exiting processes cannot pass readiness checks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hela-probe-fixture-'));
  try {
    const silent = join(root, 'silent.mjs');
    writeFileSync(silent, 'setInterval(()=>{},1000);');
    await assert.rejects(probeMcp(silent, { timeoutMs: 100 }), /timed out/);
    const exited = join(root, 'exited.mjs');
    writeFileSync(exited, 'process.exit(0);');
    await assert.rejects(probeMcp(exited, { timeoutMs: 1000 }), /exited before verification/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('profile and namespacing options do not inherit the host selection', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hela-probe-fixture-'));
  const inherited = { ...process.env };
  try {
    process.env.HELA_PROFILE = 'host-only-profile';
    process.env.HELA_NAMESPACE_TOOLS = '1';
    const fixture = join(root, 'options.mjs');
    writeFileSync(fixture, `import readline from 'node:readline';
      readline.createInterface({input:process.stdin}).on('line',line=>{
        const m=JSON.parse(line);if(m.id===undefined)return;
        const result=m.method==='initialize'?{serverInfo:{name:'fixture',version:'1.0.0'},capabilities:{tools:{}}}:
          {tools:[{name:'options',inputSchema:{type:'object'},description:JSON.stringify({
            profile:process.env.HELA_PROFILE,namespaced:process.env.HELA_NAMESPACE_TOOLS})}]};
        console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result}));
      });`);
    const defaults = await probeMcp(fixture);
    assert.deepEqual(JSON.parse(defaults.tools[0].description), { profile: 'minimal', namespaced: '0' });
    const selected = await probeMcp(fixture, { profile: 'all', namespaced: true });
    assert.deepEqual(JSON.parse(selected.tools[0].description), { profile: 'all', namespaced: '1' });
    assert.deepEqual(selected.bootedCells, []);
  } finally {
    process.env = inherited;
    rmSync(root, { recursive: true, force: true });
  }
});

test('MCP and payload-level tool failures cannot pass a read-only probe', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hela-probe-fixture-'));
  try {
    for (const result of [{ isError: true, content: [] }, { content: [{ type: 'text', text: '{"success":false}' }] }]) {
      const fixture = join(root, 'failed-tool.mjs');
      writeFileSync(fixture, `import readline from 'node:readline';
        readline.createInterface({input:process.stdin}).on('line',line=>{
          const m=JSON.parse(line);if(m.id===undefined)return;
          const result=m.method==='initialize'?{serverInfo:{name:'fixture',version:'1.0.0'},capabilities:{tools:{}}}:
            m.method==='tools/list'?{tools:[{name:'failed',inputSchema:{type:'object'}}]}:${JSON.stringify(result)};
          console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result}));
        });`);
      await assert.rejects(probeMcp(fixture, { timeoutMs: 1000, calls: [{ name: 'failed' }] }), /Verification tool failed/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('canonical Phenotype schema discovery is explicit and never enables tool calls', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hela-probe-fixture-'));
  const inherited = { ...process.env };
  try {
    process.env.HELA_PHENOTYPE_STITCH = 'host-only';
    const fixture = join(root, 'stitch.mjs');
    writeFileSync(fixture, `import readline from 'node:readline';
      readline.createInterface({input:process.stdin}).on('line',line=>{
        const m=JSON.parse(line);if(m.id===undefined)return;
        const result=m.method==='initialize'?{serverInfo:{name:'fixture',version:'1.0.0'},capabilities:{tools:{}}}:
          {tools:[{name:'fixture',inputSchema:{type:'object'},description:process.env.HELA_PHENOTYPE_STITCH??'unset'}]};
        console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result}));
      });`);
    assert.equal((await probeMcp(fixture)).tools[0].description, 'unset');
    assert.equal((await probeMcp(fixture, { phenotypeStitchCatalog: true })).tools[0].description, '1');
    await assert.rejects(probeMcp(fixture, { phenotypeStitchCatalog: true, calls: [{ name: 'fixture' }] }), /discovery-only/);
    await assert.rejects(probeMcp(fixture, { phenotypeStitchCatalog: true, runtime: true }), /discovery-only/);
  } finally {
    process.env = inherited;
    rmSync(root, { recursive: true, force: true });
  }
});

test('installed profile catalogs discover live tools; only full release docs opt into optional schemas', () => {
  const live = parseCatalogOptions(['--profile', 'web-devops']);
  const release = parseCatalogOptions(['--canonical']);
  assert.equal(live.canonical, false);
  assert.equal(parseCatalogOptions([]).canonical, false);
  assert.equal(release.canonical, true);
  assert.equal(catalogProbeOptions('hela-phenotype', {}, live.canonical).phenotypeStitchCatalog, false);
  assert.equal(catalogProbeOptions('hela-phenotype', {}, release.canonical).phenotypeStitchCatalog, true);
  assert.equal(catalogProbeOptions('hela-genome', {}, release.canonical).phenotypeStitchCatalog, false);
  assert.throws(() => parseCatalogOptions(['--canonical', '--profile', 'web-devops']), /requires all cells/);
});

test('discovery has one deadline across requests, which does not limit later tool calls', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hela-probe-fixture-'));
  try {
    const fixture = (name, delays) => {
      const file = join(root, name);
      writeFileSync(file, `import readline from 'node:readline';const delays=${JSON.stringify(delays)};
        readline.createInterface({input:process.stdin}).on('line',line=>{
          const m=JSON.parse(line);if(m.id===undefined)return;
          const result=m.method==='initialize'?{serverInfo:{name:'fixture',version:'1.0.0'},capabilities:{tools:{}}}:
            m.method==='tools/list'?{tools:[{name:'slow',inputSchema:{type:'object'}}]}:{content:[]};
          setTimeout(()=>console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result})),delays[m.method]??0);
        });`);
      return file;
    };
    const slow = fixture('slow.mjs', { initialize: 700, 'tools/list': 1500 });
    await assert.rejects(probeMcp(slow, { timeoutMs: 5000, discoveryTimeoutMs: 1500 }), /MCP discovery timed out after 1500ms/);
    const slowCall = fixture('slow-call.mjs', { 'tools/call': 2000 });
    const result = await probeMcp(slowCall, { timeoutMs: 5000, discoveryTimeoutMs: 1500, calls: [{ name: 'slow' }] });
    assert.equal(result.calls.length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the discovery deadline also covers an HTTP runtime that accepts requests and never answers', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hela-probe-fixture-'));
  try {
    const fixture = join(root, 'silent-http.mjs');
    writeFileSync(fixture, `import http from 'node:http';
      http.createServer((req,res)=>{if(req.url==='/healthz')res.end('{}');}).listen(Number(process.argv[process.argv.indexOf('--port')+1]),'127.0.0.1');`);
    const started = performance.now();
    await assert.rejects(probeMcp(fixture, { runtime: true, transport: 'http', timeoutMs: 20000, discoveryTimeoutMs: 1500 }), /discovery timed out after 1500ms/);
    assert.ok(performance.now() - started < 10000);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a probe stops descendants that ignore termination and keeps its own error when cleanup fails', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hela-probe-fixture-'));
  let leftover;
  try {
    const pidFile = join(root, 'grandchild-pid');
    const fixture = join(root, 'family.mjs');
    writeFileSync(fixture, `import {spawn} from 'node:child_process';
      spawn(process.execPath,['-e',${JSON.stringify(`process.on('SIGTERM',()=>{});require('fs').writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setInterval(()=>{},1000)`)}],{stdio:'inherit'});
      setInterval(()=>{},1000);`);
    await assert.rejects(probeMcp(fixture, { timeoutMs: 1500, removeRoot: async directory => { leftover = directory; throw new Error('EBUSY: locked'); } }),
      /MCP initialize timed out after 1500ms \(probe cleanup incomplete at .*EBUSY: locked\)/);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    const running = () => {
      try { process.kill(pid, 0); } catch { return false; }
      try { return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8')); } catch { return process.platform !== 'linux'; }
    };
    for (let attempt = 0; running() && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(running(), false);
  } finally {
    if (leftover) rmSync(leftover, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
