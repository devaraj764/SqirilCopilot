// Import MCP servers the user already set up in Claude Code (~/.claude.json, user scope) or Claude Desktop, so they do not have to
// be typed in again. scan() reads those files and returns what it found WITHOUT any secret (no token, no variable values, no
// arguments' text beyond the command line), for the user to pick from. importSelected() reads them again on this side, so the
// secrets go from those files into Sqiril's own private file and never travel through the screen.
//
// Only these two files are read, and only the mcpServers list in them. Nothing is changed in them. What cannot be copied faithfully
// (the legacy SSE transport, custom headers, ${VARIABLE} placeholders, a shell as the program) is listed with the reason, not guessed at.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as servers from './mcp-servers.js';

const SOURCES = (home, platform, env) => [
  { id: 'claude-code', label: 'Claude Code', file: path.join(home, '.claude.json') },
  {
    id: 'claude-desktop', label: 'Claude Desktop',
    file: platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      : platform === 'win32' ? path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
        : path.join(home, '.config', 'Claude', 'claude_desktop_config.json'),
  },
];

const read = (file) => { try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return d && typeof d === 'object' ? d : null; } catch { return null; } };
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
const mine = (url, ports) => { try { const u = new URL(url); return ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) && ports.includes(Number(u.port)); } catch { return false; } };

/** One entry of an mcpServers object -> what Sqiril would save, or why it cannot be. */
function convert(name, e, { ports }) {
  const has$ = (v) => JSON.stringify(v ?? '').includes('${');
  if (!e || typeof e !== 'object') return { reason: 'It is not a valid entry.' };
  if (has$(e)) return { reason: 'It uses a ${VARIABLE} placeholder, which Sqiril does not fill in.' };
  if (/^sqiril/i.test(name)) return { reason: 'That is Sqiril itself.' };
  const type = String(e.type || (e.command ? 'stdio' : e.url ? 'http' : '')).toLowerCase();
  if (type === 'stdio') {
    if (!e.command) return { reason: 'It has no command.' };
    try {
      const c = servers.checkCommand({ command: e.command, args: e.args, env: e.env });
      return { kind: 'local', save: { name, command: c.command, args: c.args, env: c.env }, summary: [c.command, ...c.args].join(' '), envNames: Object.keys(c.env) };
    } catch (err) { return { reason: String(err.message || err) }; }
  }
  if (type === 'http' || type === 'streamable-http') {
    if (mine(e.url, ports)) return { reason: 'That is Sqiril itself.' };
    const headers = e.headers && typeof e.headers === 'object' ? e.headers : {};
    const names = Object.keys(headers);
    const auth = names.find((h) => h.toLowerCase() === 'authorization');
    if (names.some((h) => h !== auth)) return { reason: 'It sends custom headers; Sqiril sends only a bearer token.' };
    let token = '';
    if (auth) { const m = /^Bearer\s+(\S+)$/i.exec(String(headers[auth])); if (!m) return { reason: 'It uses an Authorization header that is not a bearer token.' }; token = m[1]; }
    try { const url = servers.checkUrl(e.url); return { kind: 'remote', save: { name, url, token }, summary: url, envNames: [] }; } catch (err) { return { reason: String(err.message || err) }; }
  }
  if (type === 'sse') return { reason: 'It uses the older SSE transport, which Sqiril does not speak.' };
  return { reason: 'Sqiril cannot tell what kind of server this is.' };
}

function entries({ home = os.homedir(), platform = process.platform, env = process.env, ports = [17871, 17872] } = {}) {
  const out = [];
  for (const src of SOURCES(home, platform, env)) {
    const d = read(src.file);
    const list = d?.mcpServers && typeof d.mcpServers === 'object' && !Array.isArray(d.mcpServers) ? d.mcpServers : {};
    for (const [name, e] of Object.entries(list)) out.push({ key: `${src.id}:${name}`, source: src.label, name, ...convert(name, e, { ports }) });
  }
  return out;
}

/** What could be imported, with no secrets. Servers already in Sqiril are marked, not offered again. */
export function scan(opts = {}) {
  const have = new Set(servers.list().map((s) => s.id));
  return entries(opts).map((x) => {
    const already = have.has(slug(x.name));
    return { key: x.key, source: x.source, name: x.name, kind: x.kind || '', summary: x.summary || '', envNames: x.envNames || [], ok: !!x.save && !already, reason: x.save ? (already ? 'Already added in Sqiril.' : '') : x.reason };
  });
}

/** Copy the chosen ones into Sqiril (every tool off), then start/connect each once so its tools are listed. One result per key. */
export async function importSelected(keys, opts = {}) {
  const want = new Set((Array.isArray(keys) ? keys : []).map(String));
  const found = new Map(entries(opts).map((x) => [x.key, x]));
  const results = [];
  for (const key of want) {
    const x = found.get(key);
    if (!x?.save) { results.push({ key, ok: false, error: x?.reason || 'No such server in those files any more.' }); continue; }
    if (servers.list().some((s) => s.id === slug(x.name))) { results.push({ key, ok: false, error: 'Already added in Sqiril.' }); continue; }
    try {
      const row = servers.save(x.save);
      const tested = await servers.refresh(row.id);
      results.push({ key, ok: true, server: tested });
    } catch (e) { results.push({ key, ok: false, error: String(e.message || e) }); }
  }
  return results;
}
