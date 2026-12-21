// Site guides and MCP servers from the Sqiril site (SQIRIL_CLOUD_API, see apps-registry.js). Apps are installed by apps.js; this module adds
// the other two kinds of item the site lists:
//   guide   a site guide (site.json + GUIDE.md, and tests/ when it has them), merged into this profile's knowledge of that site
//   plugin  a ready-made MCP server (mcp-server.json; "plugin" is only this module's key for it: { id, name, version, server: { url } or { command, args, env } }), added to the MCP
//           servers with every tool off; the person turns tools on there, after seeing the address or the program it runs
// Every download is checked against the fingerprint on the site's list before anything is read from it (apps-registry.download).
import fs from 'node:fs';
import path from 'node:path';
import * as registry from './apps-registry.js';
import * as sitePacks from './site-packs.js';
import * as mcpServers from './mcp-servers.js';

/** A program and its arguments as one line, written the way the MCP servers page shows it. */
const lineOf = (s) => [s.command, ...s.args].map((x) => (/[\s"']/.test(x) ? JSON.stringify(x) : x)).join(' ');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** The items of one kind on the Sqiril site: kind 'guide' or 'plugin', each marked when it is already here. */
export async function list(kind) {
  if (kind !== 'guide' && kind !== 'plugin') throw new Error('There is no such kind of item.');
  const items = await registry.list({ kind });
  if (kind === 'plugin') { const have = new Set(mcpServers.list().map((s) => s.id)); return items.map((x) => ({ ...x, installed: have.has(x.id) })); }
  const have = new Set(sitePacks.list().filter((p) => p.source === 'catalog').map((p) => p.host));
  return items.map((x) => ({ ...x, installed: have.has(x.id) }));
}

/** What an MCP server will connect to, from its mcp-server.json: { url } or { command, args, envNames }. Throws a plain sentence if it is not usable. */
function serverOf(dir, entry) {
  const m = readJson(path.join(dir, 'mcp-server.json'));
  if (!m || m.id !== entry.id || m.version !== entry.version) throw new Error(`${entry.name}'s mcp-server.json does not match the MCP servers list.`);
  const s = m.server && typeof m.server === 'object' ? m.server : {};
  if (typeof s.url === 'string' && s.url.trim()) return { url: mcpServers.checkUrl(s.url) };
  const c = mcpServers.checkCommand({ command: s.command, args: s.args, env: s.env });
  return { command: c.command, args: c.args, env: c.env };
}

/** An MCP server that is only a pointer carries its server on the list, so there is nothing to download: { entry, server }, checked by the same rules as a zip's. */
async function pointer(kind, id) {
  if (kind !== 'plugin') return null;
  const entry = (await registry.list({ kind })).find((x) => x.id === id);
  if (!entry?.server) return null;
  const s = entry.server.url ? { url: mcpServers.checkUrl(entry.server.url) } : (() => { const c = mcpServers.checkCommand({ command: entry.server.command, args: entry.server.args }); return { command: c.command, args: c.args, env: {} }; })();
  return { entry, s };
}

/** Download an item and look inside, without adding it: for an MCP server what it connects to, for a guide its site and what it teaches. */
export async function preview(kind, id) {
  const p = await pointer(kind, String(id || ''));
  if (p) return { kind, id: p.entry.id, name: p.entry.name, version: p.entry.version, url: p.s.url || '', command: p.s.command ? lineOf(p.s) : '', envNames: [], exists: mcpServers.list().some((x) => x.id === p.entry.id) };
  const d = await registry.download(String(id || ''), { kind });
  try {
    if (kind === 'plugin') {
      const s = serverOf(d.dir, d.entry);
      return { kind, id: d.entry.id, name: d.entry.name, version: d.entry.version, url: s.url || '', command: s.command ? lineOf(s) : '', envNames: Object.keys(s.env || {}), exists: mcpServers.list().some((x) => x.id === d.entry.id) };
    }
    const l = sitePacks.loadFolder(d.dir);
    return { kind, id: d.entry.id, name: d.entry.name, version: d.entry.version, site: d.entry.id, description: l.pack.description || d.entry.description, errors: l.errors.filter((e) => !e.startsWith('[SP01]')) };
  } finally { d.cleanup(); }
}

/** Download an item, check it, and add it. Returns { kind, id, name, where } with `where` the page that now shows it. */
export async function install(kind, id) {
  const p = await pointer(kind, String(id || ''));
  if (p) return addPlugin(p.entry, p.s);
  const d = await registry.download(String(id || ''), { kind });
  try {
    if (kind === 'plugin') {
      return addPlugin(d.entry, serverOf(d.dir, d.entry));
    }
    if (kind === 'guide') {
      const r = sitePacks.importGuide(d.dir, d.entry.id);
      return { kind, id: d.entry.id, name: d.entry.name, operations: r.operations, where: 'Site packs' };
    }
    throw new Error('There is no such kind of item.');
  } finally { d.cleanup(); }
}

/** Add an MCP server from the list to the MCP servers, with every tool off. */
function addPlugin(entry, s) {
  // The same server again (an update) is fine; another server already using the name is not replaced.
  const prev = mcpServers.list().find((x) => x.id === entry.id);
  if (prev && (s.url ? prev.url !== s.url : prev.command !== lineOf(s))) throw new Error(`You already have an MCP server named ${entry.id} that connects somewhere else. Remove it on the MCP servers page first.`);
  // Variable values already saved for this server (keys the person filled in) are kept on an update.
  mcpServers.save({ id: entry.id, name: entry.name, ...(s.url ? { url: s.url } : { command: s.command, args: s.args, env: prev ? undefined : s.env }) });
  return { kind: 'plugin', id: entry.id, name: entry.name, where: 'MCP servers' };
}
