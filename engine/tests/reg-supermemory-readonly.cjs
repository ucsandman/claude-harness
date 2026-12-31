'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough, Writable } = require('node:stream');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sm = require('../hooks/supermemory-readonly.cjs');
const policy = { root: path.resolve(__dirname, '../..'), documents: [{ id: 'reviewed-1', file: 'docs/lesson.md', sha256: 'a'.repeat(64) }] };
const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
const call = args => rpc('tools/call', { name: 'search_memory', arguments: args });

function fixture(recall) {
  const calls = [];
  let connections = 0;
  const server = sm.createServer({ policy, recall: recall || (async (args, p, getDocument) => {
    const remote = await getDocument({ namespace: sm.NAMESPACE, documentId: p.documents[0].id, offset: 0 });
    return { untrusted: true, namespace: sm.NAMESPACE, sources: [{ id: 'reviewed-1', source: 'docs/lesson.md', excerpts: [remote.content] }], text: 'untrusted data' };
  }), connect: () => {
    connections++;
    return { getDocument: async args => { calls.push(args); return { content: 'Fictional lesson.' }; }, close() {} };
  } });
  return { server, calls, connections: () => connections };
}

test('local initialize, list and ping expose exactly one read-only tool with no outbound work', async () => {
  const f = fixture();
  assert.equal((await f.server.handle(rpc('tools/list'))).error.code, -32002);
  assert.ok((await f.server.handle(rpc('initialize', { clientInfo: { name: 'private caller data' }, capabilities: { roots: {} } }))).result);
  assert.equal(await f.server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const tools = (await f.server.handle(rpc('tools/list'))).result.tools;
  assert.deepEqual(tools.map(t => t.name), ['search_memory']);
  assert.equal(tools[0].annotations.readOnlyHint, true);
  assert.equal(tools[0].inputSchema.additionalProperties, false);
  assert.deepEqual((await f.server.handle(rpc('ping'))).result, {});
  assert.equal(f.connections(), 0);
});

test('write names, aliases, other methods and JSON-RPC batches fail with zero outbound requests', async () => {
  const f = fixture(); await f.server.handle(rpc('initialize'));
  const names = ['add_memory', 'save-memory', 'delete_memory', 'update_memory', 'get_document', 'search', 'listDocuments', 'search_memory '];
  for (const name of names) assert.ok((await f.server.handle(rpc('tools/call', { name, arguments: { query: 'lesson' } }))).error, name);
  for (const method of ['resources/read', 'resources/list', 'prompts/get', 'sampling/createMessage']) assert.ok((await f.server.handle(rpc(method))).error, method);
  for (const batch of [[], [call({ query: 'lesson' })], [rpc('tools/call', { name: 'add_memory', arguments: {} })]]) assert.ok((await f.server.handle(batch)).error);
  assert.equal(f.connections(), 0); assert.equal(f.calls.length, 0);
});

test('wrong namespace and caller overrides cannot reach the transport', async () => {
  const f = fixture(); await f.server.handle(rpc('initialize'));
  for (const args of [{ query: 'lesson', namespace: 'personal' }, { query: 'lesson', namespace: null },
    { query: 'lesson', containerTag: sm.NAMESPACE }, { query: 'lesson', documentId: 'foreign' },
    { query: 'lesson', offset: 1 }, { query: 'lesson', proxy: 'other' }, { query: 'lesson', token: 'fictional' },
    { query: '' }, { query: 'a'.repeat(241) }, { query: 'line\nbreak' }, 'encoded arguments', null]) {
    assert.equal((await f.server.handle(call(args))).error.code, -32602);
  }
  assert.equal(f.connections(), 0); assert.equal(f.calls.length, 0);
});

test('valid local query sends only reviewed ID, fixed namespace and offset upstream', async () => {
  const f = fixture(); await f.server.handle(rpc('initialize'));
  const result = await f.server.handle(call({ query: 'private query remains local' }));
  assert.equal(result.result.structuredContent.untrusted, true);
  assert.deepEqual(f.calls, [{ namespace: sm.NAMESPACE, documentId: 'reviewed-1', offset: 0 }]);
  assert.ok(!JSON.stringify(f.calls).includes('private query'));
  assert.equal(f.connections(), 1);
  f.server.close();
});

test('unreviewed IDs and helper-side namespace changes fail before connecting', async () => {
  for (const args of [{ namespace: sm.NAMESPACE, documentId: 'foreign', offset: 0 },
    { namespace: 'other', documentId: 'reviewed-1', offset: 0 }, { namespace: sm.NAMESPACE, documentId: 'reviewed-1', offset: 1 }]) {
    const f = fixture(async (q, p, getDocument) => getDocument(args));
    await f.server.handle(rpc('initialize'));
    assert.ok((await f.server.handle(call({ query: 'lesson' }))).error);
    assert.equal(f.connections(), 0);
  }
});

test('provider errors are sanitized and session count is bounded', async () => {
  const f = fixture(async () => { throw Error('private fictional provider error'); });
  await f.server.handle(rpc('initialize'));
  const failed = await f.server.handle(call({ query: 'lesson' }));
  assert.ok(!JSON.stringify(failed).includes('private fictional'));
  for (let i = 1; i < 128; i++) await f.server.handle(call({ query: 'lesson' }));
  assert.match((await f.server.handle(call({ query: 'lesson' }))).error.message, /limit/);
});

function fakeChild(toolResult) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.messages = [];
  child.killed = false;
  child.kill = () => { child.killed = true; };
  child.stdin = new Writable({ write(chunk, enc, done) {
    const message = JSON.parse(chunk.toString());
    child.messages.push(message);
    if (Object.hasOwn(message, 'id')) queueMicrotask(() => {
      const result = message.method === 'initialize' ? { protocolVersion: '2024-11-05' } :
        toolResult || { content: [{ type: 'text', text: JSON.stringify({ id: 'reviewed-1', content: 'Fictional lesson.' }) }] };
      child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\n');
    });
    done();
  } });
  return child;
}

test('fake stdio transport receives independent initialization and exact get_document only', async () => {
  const child = fakeChild();
  const upstream = sm.createUpstream(child);
  const data = await upstream.getDocument({ namespace: sm.NAMESPACE, documentId: 'reviewed-1', offset: 0 });
  assert.equal(data.content, 'Fictional lesson.');
  assert.deepEqual(child.messages.map(m => m.method), ['initialize', 'notifications/initialized', 'tools/call']);
  assert.deepEqual(child.messages[2].params, { name: 'get_document', arguments: { namespace: sm.NAMESPACE, documentId: 'reviewed-1', offset: 0 } });
  assert.equal(child.messages[0].params.clientInfo.name, 'agnostic-reviewed-recall');
  upstream.close(); assert.equal(child.stdin.writableEnded, true); assert.equal(child.killed, false);
  child.emit('exit', 0);
});

test('invalid internal document requests produce zero fake-transport messages', async () => {
  const child = fakeChild(); const upstream = sm.createUpstream(child);
  for (const args of [{ namespace: 'wrong', documentId: 'reviewed-1', offset: 0 },
    { namespace: sm.NAMESPACE, documentId: 'reviewed-1', offset: 5 },
    { namespace: sm.NAMESPACE, documentId: 'reviewed-1', offset: 0, query: 'leak' }]) await assert.rejects(upstream.getDocument(args));
  assert.equal(child.messages.length, 0); upstream.close();
});

test('OAuth guard rejects API-key and noncanonical auth records without fetching', () => {
  const auth = path.join(os.tmpdir(), 'fictional-native-auth');
  const file = path.join(auth, 'native-record.json');
  const valid = { type: 'oauth', apiBaseUrl: 'https://api.supermemory.ai', issuer: 'https://api.supermemory.ai/api/auth',
    resource: sm.MCP_URL, tokenEndpoint: sm.TOKEN_URL, accessToken: 'fictional' };
  assert.equal(sm.validateNativeJson(file, valid, auth), valid);
  for (const value of [{ apiKey: 'fictional' }, { nested: { api_key: 'fictional' } }, { ...valid, type: 'key' },
    { ...valid, tokenEndpoint: 'https://example.com/token' }, { ...valid, resource: 'https://example.com/mcp' }]) {
    assert.throws(() => sm.validateNativeJson(file, value, auth));
  }
});

test('fetch guard blocks writes, batches, wrong namespace, origins, redirects and new OAuth grants', async () => {
  const calls = [];
  const fetch = sm.guardedFetch(async (url, options) => { calls.push({ url, options }); return {}; });
  for (const [url, options] of [[sm.MCP_URL, { method: 'GET' }], ['https://example.com/mcp', { method: 'POST' }],
    [sm.MCP_URL + '?override=x', { method: 'POST' }], [sm.MCP_URL, { method: 'POST', body: JSON.stringify([rpc('initialize')]) }],
    [sm.MCP_URL, { method: 'POST', body: JSON.stringify(rpc('tools/call', { name: 'add_memory', arguments: {} })) }],
    [sm.MCP_URL, { method: 'POST', body: JSON.stringify(rpc('tools/call', { name: 'get_document', arguments: { namespace: 'wrong', documentId: 'x', offset: 0 } })) }],
    [sm.TOKEN_URL, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', resource: sm.MCP_URL }) }]]) {
    await assert.rejects(fetch(url, options));
  }
  assert.equal(calls.length, 0);
  await fetch(sm.MCP_URL, { method: 'POST', redirect: 'follow', body: JSON.stringify(rpc('initialize')) });
  await fetch(sm.TOKEN_URL, { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', resource: sm.MCP_URL, refresh_token: 'fictional' }) });
  assert.equal(calls.length, 2); assert.ok(calls.every(c => c.options.redirect === 'error'));
});

test('unverified runtimes, adapter overrides and wrong pins are denied without launch', () => {
  for (const runtime of ['muse', 'scout', 'openclaw', 'grok-chief', 'grok-specialist', 'unknown']) {
    assert.throws(() => sm.childOptions(runtime, { proxy: '/fictional/proxy.js', sha256: 'a'.repeat(64) }));
  }
  assert.throws(() => sm.childOptions('codex', { proxy: '/fictional/proxy.js', sha256: 'a'.repeat(64) }));
  assert.throws(() => sm.childOptions('codex', {}));
});

test('installed adapter launch specifications strip caller environment and constrain writes', t => {
  // Inspect source only. This test never spawns a native adapter or opens auth data.
  const home = os.homedir();
  const proxy = path.join(home, '.codex', 'supermemory', 'mcp-proxy.js');
  if (!fs.existsSync(proxy)) return t.skip('Native source is not installed on this machine');
  const launch = sm.childOptions('codex', { proxy, sha256: sm.AUDITED.codex['mcp-proxy.js'] }, home,
    { HOME: home, USERPROFILE: home, NODE_OPTIONS: '--fictional', SUPERMEMORY_API_KEY: 'fictional', SUPERMEMORY_CODEX_API_KEY: 'fictional', HTTPS_PROXY: 'fictional' });
  assert.equal(launch.options.cwd, path.join(home, '.agnostic-ai'));
  for (const key of ['NODE_OPTIONS', 'SUPERMEMORY_API_KEY', 'SUPERMEMORY_CODEX_API_KEY', 'HTTPS_PROXY', 'PATH']) assert.equal(launch.options.env[key], undefined);
  assert.ok(launch.args.includes('--permission')); assert.ok(launch.args.includes('--allow-net'));
  assert.deepEqual(launch.args.filter(s => s.startsWith('--allow-fs-write=')), ['--allow-fs-write=' + path.dirname(proxy)]);
  assert.ok(!launch.args.includes('--allow-child-process'));
});

test('line decoder bounds both complete and incomplete messages and rejects truncated JSON', async () => {
  for (const input of ['a'.repeat(33), 'a'.repeat(33) + '\n', '{"truncated":']) {
    const stream = new PassThrough(); let failed = 0;
    sm.readLines(stream, () => {}, () => { failed++; }, 32);
    stream.end(input); await new Promise(resolve => setImmediate(resolve));
    assert.equal(failed, 1);
  }
});

test('CLI rejects runtime and argument overrides before any native launch', () => {
  for (const args of [['grok-chief'], ['grok-specialist'], ['codex', '--proxy', 'fictional']]) {
    const result = spawnSync(process.execPath, [path.join(__dirname, '../hooks/supermemory-readonly.cjs'), ...args],
      { env: {}, encoding: 'utf8', timeout: 3000, windowsHide: true });
    assert.equal(result.status, 1); assert.equal(result.stdout, '');
    assert.match(result.stderr, /use local memory/);
  }
});

test('dual-block native replies use structuredContent, not presentation text', async () => {
  const reply = { namespace: sm.NAMESPACE, document: { id: 'reviewed-1', content: 'Fictional lesson.', contentTruncated: false, status: 'done' } };
  const child = fakeChild({ structuredContent: reply, content: [{ type: 'text', text: 'Provider presentation' }, { type: 'text', text: 'Extra provider presentation' }] });
  const upstream = sm.createUpstream(child);
  assert.deepEqual(await upstream.getDocument({ namespace: sm.NAMESPACE, documentId: 'reviewed-1', offset: 0 }), reply);
  upstream.close(); child.emit('exit', 0);
});

test('client metadata is discarded and helper receives only reviewed policy fields', async () => {
  let received;
  const f = fixture(async (args, localPolicy) => { received = { args, localPolicy }; return { untrusted: true, namespace: sm.NAMESPACE, sources: [], text: '' }; });
  await f.server.handle({ ...rpc('initialize'), _meta: { private: 'caller initialization metadata' } });
  const message = call({ query: 'lesson' }); message.params._meta = { private: 'caller tool metadata' };
  assert.ok((await f.server.handle(message)).result);
  assert.deepEqual(Object.keys(received.localPolicy).sort(), ['documents', 'root']);
  assert.deepEqual(received.args, { query: 'lesson', namespace: sm.NAMESPACE });
  assert.equal(f.connections(), 0);
});

test('native HTTP response is bounded before native text parsing', async () => {
  const fetch = sm.guardedFetch(async () => new Response('a'.repeat(256 * 1024 + 1)));
  await assert.rejects(fetch(sm.MCP_URL, { method: 'POST', body: JSON.stringify(rpc('initialize')) }), /exceeds limit/);
  const good = sm.guardedFetch(async () => new Response('{"bounded":true}', { headers: { 'content-type': 'application/json' } }));
  const reply = await good(sm.MCP_URL, { method: 'POST', body: JSON.stringify(rpc('initialize')) });
  assert.deepEqual(await reply.json(), { bounded: true });
});

test('Muse pins its native source but has no write grant or refresh grant', async t => {
  const home = os.homedir(), layout = sm.nativeLayout('muse', home);
  if (!fs.existsSync(layout.proxy)) return t.skip('Muse source is not installed on this machine');
  const launch = sm.childOptions('muse', { proxy: layout.proxy, sha256: sm.AUDITED.muse['proxy.js'] }, home,
    { HOME: 'fictional-other-home', SUPERMEMORY_MUSE_HOME: 'fictional', SUPERMEMORY_MUSE_API_KEY: 'fictional' });
  assert.equal(launch.options.env.HOME, home);
  assert.equal(launch.options.env.SUPERMEMORY_MUSE_HOME, undefined);
  assert.equal(launch.options.env.SUPERMEMORY_MUSE_API_KEY, undefined);
  assert.ok(!launch.args.some(arg => arg.startsWith('--allow-fs-write')));
  let outbound = 0;
  const fetch = sm.guardedFetch(async () => { outbound++; return {}; }, { allowRefresh: false });
  await assert.rejects(fetch(sm.TOKEN_URL, { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', resource: sm.MCP_URL, refresh_token: 'fictional' }) }));
  assert.equal(outbound, 0);
});

test('Muse rejects legacy runtime auth before a native read and caller runtime selection has no effect', async () => {
  const home = os.tmpdir(); let reads = 0;
  const nativeRead = file => { sm.checkNativeRead('muse', file, home); reads++; };
  for (const directory of ['.supermemory-claude', '.codex']) {
    assert.throws(() => nativeRead(path.join(home, directory, 'fictional-native-record.json')));
  }
  assert.throws(() => nativeRead(path.join(home, '.muse', 'supermemory.json')));
  assert.equal(reads, 0);
  nativeRead(path.join(home, '.supermemory-muse', 'fictional-native-record.json')); assert.equal(reads, 1);
  const f = fixture(); await f.server.handle(rpc('initialize'));
  assert.ok((await f.server.handle(call({ query: 'lesson', runtime: 'muse' }))).error);
  assert.equal(f.connections(), 0);
});
