import './helpers.mjs';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import * as mcp from '../packages/core/lib/sites/mcp-servers.js';
import { scan, importSelected } from '../packages/core/lib/sites/mcp-import.js';

const TOKEN = 'imp_SECRET_token_0123456789abcdef0123456789';
const FIXTURE = new URL('./fixtures/stdio-mcp.mjs', import.meta.url).pathname;
let srv, base, home;

before(async () => {
  srv = http.createServer(async (req, res) => {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(401).end(); return; }
    const body = JSON.parse(await new Promise((r) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => r(b)); }));
    const s = new Server({ name: 'fake', version: '1' }, { capabilities: { tools: {} } });
    s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'echo', description: 'e', inputSchema: { type: 'object', properties: {} } }] }));
    s.setRequestHandler(CallToolRequestSchema, async () => ({ content: [{ type: 'text', text: 'ok' }] }));
    const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { t.close(); s.close(); });
    await s.connect(t); await t.handleRequest(req, res, body);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}/mcp`;

  home = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-imp-home-'));
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({
    unrelated: { secret: 'do-not-touch' },
    mcpServers: {
      'remote-ok': { type: 'http', url: base, headers: { Authorization: `Bearer ${TOKEN}` } },
      'local-ok': { type: 'stdio', command: process.execPath, args: [FIXTURE, '--tag', 'imp'], env: { FAKE_KEY: 'sk-imp-secret-654321' } },
      'legacy-sse': { type: 'sse', url: 'https://example.com/sse' },
      'custom-header': { type: 'http', url: 'https://example.com/mcp', headers: { 'X-Api-Key': 'k-123456' } },
      'via-shell': { command: 'bash', args: ['-c', 'run-it'] },
      'placeholder': { command: 'npx', args: ['-y', 'pkg'], env: { KEY: '${MY_KEY}' } },
      'sqiril': { type: 'http', url: 'http://127.0.0.1:17872/mcp', headers: { Authorization: 'Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } },
      'sqiril-dev': { type: 'http', url: 'http://127.0.0.1:19999/mcp' },
      'loopback-me': { type: 'http', url: 'http://127.0.0.1:17871/mcp' },
      'bad-env': { command: 'node', args: ['x.js'], env: { LD_PRELOAD: '/x.so' } },
    },
  }));
  const desk = path.join(home, '.config', 'Claude'); fs.mkdirSync(desk, { recursive: true });
  fs.writeFileSync(path.join(desk, 'claude_desktop_config.json'), JSON.stringify({ mcpServers: { 'desk-prog': { command: process.execPath, args: [FIXTURE, '--tag', 'desk'] } } }));
});
after(async () => { srv.closeAllConnections?.(); srv.close(); await mcp.closeAll(); });

const opts = () => ({ home, platform: 'linux', env: {}, ports: [17871, 17872] });
const by = (list, name) => list.find((x) => x.name === name);

test('scan lists what is in both files, says why each unsupported one cannot be copied, and shows no secret', () => {
  const found = scan(opts());
  const ok = found.filter((x) => x.ok).map((x) => x.name).sort();
  assert.deepEqual(ok, ['desk-prog', 'local-ok', 'remote-ok']);
  assert.match(by(found, 'legacy-sse').reason, /SSE/);
  assert.match(by(found, 'custom-header').reason, /custom headers/);
  assert.match(by(found, 'via-shell').reason, /not a shell/);
  assert.match(by(found, 'placeholder').reason, /placeholder/);
  assert.match(by(found, 'bad-env').reason, /load other code/);
  for (const n of ['sqiril', 'loopback-me']) assert.match(by(found, n).reason, /Sqiril itself/);
  assert.equal(by(found, 'remote-ok').source, 'Claude Code'); assert.equal(by(found, 'desk-prog').source, 'Claude Desktop');
  assert.equal(by(found, 'local-ok').kind, 'local'); assert.deepEqual(by(found, 'local-ok').envNames, ['FAKE_KEY']);
  const all = JSON.stringify(found);
  for (const secret of [TOKEN, 'sk-imp-secret-654321', 'k-123456', 'do-not-touch']) assert.ok(!all.includes(secret), `${secret} must not appear`);
  assert.equal(mcp.list().length, 0, 'scanning adds nothing');
});

test('missing or broken files give an empty list, not an error', () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-imp-empty-'));
  assert.deepEqual(scan({ home: empty, platform: 'linux', env: {}, ports: [] }), []);
  fs.writeFileSync(path.join(empty, '.claude.json'), '{not json');
  assert.deepEqual(scan({ home: empty, platform: 'linux', env: {}, ports: [] }), []);
});

test('import copies the chosen ones with their secrets, tools off, tested once, and leaves the source files alone', async () => {
  const before = fs.readFileSync(path.join(home, '.claude.json'), 'utf8');
  const res = await importSelected(['claude-code:remote-ok', 'claude-code:local-ok', 'claude-desktop:desk-prog', 'claude-code:legacy-sse', 'claude-code:nope'], opts());
  const r = (k) => res.find((x) => x.key === k);
  assert.equal(r('claude-code:remote-ok').ok, true); assert.equal(r('claude-code:remote-ok').server.error, '', 'the imported token works');
  assert.equal(r('claude-code:local-ok').ok, true); assert.deepEqual(r('claude-code:local-ok').server.tools.map((t) => t.name).sort(), ['die', 'env', 'leak', 'pid']);
  assert.equal(r('claude-desktop:desk-prog').ok, true);
  assert.match(r('claude-code:legacy-sse').error, /SSE/);
  assert.match(r('claude-code:nope').error, /No such server/);
  assert.deepEqual(mcp.list().map((s) => s.id).sort(), ['desk-prog', 'local-ok', 'remote-ok']);
  assert.ok(mcp.list().every((s) => s.tools.every((t) => !t.enabled)), 'every tool starts off');
  assert.equal(mcp.list().find((s) => s.id === 'remote-ok').hasToken, true);
  assert.ok(!JSON.stringify(mcp.list()).includes('sk-imp-secret-654321'));
  assert.equal(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'), before, 'the Claude Code file is untouched');
});

test('what is already in Sqiril is marked, and importing it again is refused', async () => {
  const found = scan(opts());
  assert.equal(by(found, 'remote-ok').ok, false); assert.match(by(found, 'remote-ok').reason, /Already added/);
  const again = await importSelected(['claude-code:remote-ok'], opts());
  assert.equal(again[0].ok, false); assert.match(again[0].error, /Already added/);
});
