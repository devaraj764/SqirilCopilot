// Settings, stored in sqiril.db (see db.js). Sqiril holds no AI keys: it runs the agent CLIs the user already signed in to.
import crypto from 'node:crypto';
import { KINDS as PERMISSION_KINDS } from '../safety/permission-kinds.js';
import { getDb } from './db.js';
import { cleanApiUrl } from '../agent/api-agent.js';

// Search engines you can pick in Settings. %s is where the search words go. Others (like one imported from Chrome) are kept as "custom".
export const SEARCH_ENGINES = [
  { id: 'duckduckgo', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s', note: 'Private: no tracking or search history' },
  { id: 'google', name: 'Google', url: 'https://www.google.com/search?q=%s', note: '' },
  { id: 'bing', name: 'Bing', url: 'https://www.bing.com/search?q=%s', note: '' },
  { id: 'brave', name: 'Brave Search', url: 'https://search.brave.com/search?q=%s', note: 'Private, with its own index' },
  { id: 'startpage', name: 'Startpage', url: 'https://www.startpage.com/do/search?q=%s', note: 'Google results, privately' },
  { id: 'ecosia', name: 'Ecosia', url: 'https://www.ecosia.org/search?q=%s', note: 'Plants trees with ad revenue' },
  { id: 'qwant', name: 'Qwant', url: 'https://www.qwant.com/?q=%s', note: 'Private, based in Europe' },
  { id: 'yahoo', name: 'Yahoo', url: 'https://search.yahoo.com/search?p=%s', note: '' },
  { id: 'perplexity', name: 'Perplexity', url: 'https://www.perplexity.ai/search?q=%s', note: 'AI answers with sources' },
  { id: 'wikipedia', name: 'Wikipedia', url: 'https://en.wikipedia.org/w/index.php?search=%s', note: '' },
];
/** A search URL is https, has %s for the words and nothing odd. */
export const validSearchUrl = (u) => { try { const s = String(u); return s.length <= 500 && s.includes('%s') && new URL(s.replace(/%s/g, 'x')).protocol === 'https:'; } catch { return false; } };
/** The web address that searches for this text with your chosen engine. */
export const searchUrlFor = (text) => { const t = load().searchUrl; return (validSearchUrl(t) ? t : DEFAULTS.searchUrl).replace(/%s/g, encodeURIComponent(String(text))); };

export const DEFAULTS = { provider: 'claude-code', apiUrl: '', apiModel: '', apiConnections: [], apiActive: '', roleModels: {}, homepage: 'https://duckduckgo.com', searchUrl: 'https://duckduckgo.com/?q=%s', searchName: 'DuckDuckGo', allowExternal: false, learnFromChats: true, semanticSearch: false, speed: 'fast', embedUnloadMin: 5, embedModel: 'Xenova/bge-small-en-v1.5', rememberPages: false, restoreTabs: true, sleepTabs: true, sleepMinutes: 15, blockTrackers: true, offerPasswords: true, selectionBar: true, bookmarksBar: false, autoUpdate: true, problemAlerts: false, siteGuides: true, checkSiteRules: true, allowScripts: false, terminalMode: 'ask', commandRules: [], permissions: [], models: {}, webProjects: [], onboarded: false };
// "kind|scope" as written by permissions.js; the kinds come from permission-kinds.js (which has no imports, unlike permissions.js)
const PERM_KINDS = Object.fromEntries(Object.entries(PERMISSION_KINDS).filter(([, v]) => !v.strict).map(([k, v]) => [k, v.scope === 'all' ? 'a' : v.scope === 'connector' ? 'c' : 's']));
const validPermission = (e) => { if (typeof e !== 'string') return false; const [k, s, extra] = e.split('|'); return extra === undefined && k in PERM_KINDS && (PERM_KINDS[k] === 'a' ? s === '*' : /^[a-z0-9][a-z0-9._-]{0,120}$/.test(s || '')); };
const SECRET_KEYS = ['externalToken', 'apiKeyEnc', 'apiKey', 'apiKeys']; // stored too, but never shown to the UI

// Model API connections: several saved endpoints (OpenAI, OpenRouter, Ollama on this computer...), each with its own address, model and key; one is in use.
// Everything that runs a task reads apiUrl / apiModel / apiKey from load(), which are those of the connection in use. The keys sit in apiKeys (id -> key),
// never in the list the panel sees. A single address saved by an older version becomes the first connection.
const API_ID = /^[a-z0-9][a-z0-9-]{0,23}$/;
// A different model for a kind of job: each agent (General is the main choice, so it is not listed) and the background work (learning from tasks,
// summaries, tidying the memory). { provider, model, connection } where connection is a Model API connection id; nothing saved means "the main choice".
export const ROLES = ['research', 'work', 'teach', 'background'];
const PROVIDER_IDS = ['claude-code', 'codex', 'antigravity', 'opencode', 'gemini', 'api'];
export const MAX_CONNECTIONS = 12;
const hostName = (u) => { try { return new URL(u).hostname; } catch { return 'Model API'; } };
function connectionsOf(all) {
  const list = [];
  for (const c of Array.isArray(all.apiConnections) ? all.apiConnections : []) {
    const url = cleanApiUrl(c?.url);
    if (typeof c?.id === 'string' && API_ID.test(c.id) && url && !list.some((x) => x.id === c.id)) list.push({ id: c.id, name: String(c.name || '').trim().slice(0, 40) || hostName(url), url, model: String(c.model || '').trim().slice(0, 120) });
  }
  const keys = {};
  if (all.apiKeys && typeof all.apiKeys === 'object') for (const [k, v] of Object.entries(all.apiKeys)) if (typeof v === 'string' && v) keys[k] = v;
  if (!list.length && all.apiUrl) {
    const url = cleanApiUrl(all.apiUrl);
    if (url) { list.push({ id: 'default', name: hostName(url), url, model: String(all.apiModel || '').trim().slice(0, 120) }); if (all.apiKey) keys.default = String(all.apiKey); }
  }
  return { list: list.slice(0, MAX_CONNECTIONS), keys };
}

function readAll() {
  const out = {};
  for (const { key, value } of getDb().prepare('SELECT key, value FROM settings').all()) {
    try { out[key] = JSON.parse(value); } catch { /* ignore a corrupt row; the default applies */ }
  }
  return out;
}

function writeMany(entries, removeKeys = []) {
  const db = getDb();
  const put = db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const del = db.prepare('DELETE FROM settings WHERE key = ?');
  db.exec('BEGIN');
  try {
    for (const [k, v] of Object.entries(entries)) put.run(k, JSON.stringify(v));
    for (const k of removeKeys) del.run(k);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function load() {
  const all = { ...DEFAULTS, ...readAll() };
  if (!['claude-code', 'codex', 'antigravity', 'opencode', 'gemini', 'api'].includes(all.provider)) all.provider = DEFAULTS.provider;
  const { list, keys } = connectionsOf(all);
  const act = list.find((c) => c.id === all.apiActive) || list[0];
  all.apiConnections = list; all.apiActive = act?.id || ''; all.apiKeys = keys;
  all.apiUrl = act?.url || ''; all.apiModel = act?.model || ''; all.apiKey = act ? keys[act.id] || '' : '';
  return all;
}

export async function save(patch) {
  const before = load(), next = { ...before };
  for (const k of Object.keys(DEFAULTS)) if (patch[k] !== undefined) next[k] = patch[k];
  if (!['claude-code', 'codex', 'antigravity', 'opencode', 'gemini', 'api'].includes(next.provider)) next.provider = DEFAULTS.provider;
  // Model API connections. The list replaces the saved one when given; the older single address, model and key change the one in use.
  const addressError = (name) => new Error(`The address of ${name ? `"${name}"` : 'the model API'} must start with https:// (http:// is allowed only for this computer, like http://localhost:11434/v1).`);
  let list = before.apiConnections.map((c) => ({ ...c })), keys = { ...before.apiKeys }, active = before.apiActive;
  if (patch.apiConnections !== undefined) {
    if (!Array.isArray(patch.apiConnections)) throw new Error('The model API connections must be a list.');
    if (patch.apiConnections.length > MAX_CONNECTIONS) throw new Error(`At most ${MAX_CONNECTIONS} model API connections can be saved.`);
    list = [];
    for (const c of patch.apiConnections) {
      const url = cleanApiUrl(c?.url);
      if (!url) throw addressError(String(c?.name || '').trim().slice(0, 40));
      let id = typeof c?.id === 'string' && API_ID.test(c.id) && !list.some((x) => x.id === c.id) ? c.id : '';
      while (!id || list.some((x) => x.id === id)) id = `c${crypto.randomBytes(4).toString('hex')}`;
      list.push({ id, name: String(c?.name || '').trim().slice(0, 40) || hostName(url), url, model: String(c?.model || '').trim().slice(0, 120) });
    }
  }
  if (patch.apiActive !== undefined && list.some((c) => c.id === patch.apiActive)) active = patch.apiActive;
  if (patch.apiUrl !== undefined) {
    const t = String(patch.apiUrl).trim(), u = t ? cleanApiUrl(t) : '';
    if (t && !u) throw addressError('');
    const cur = list.find((c) => c.id === active);
    if (!u) { if (cur) { list = list.filter((c) => c !== cur); delete keys[cur.id]; active = ''; } }
    else if (cur) cur.url = u;
    else if (list.length < MAX_CONNECTIONS) { const id = list.some((c) => c.id === 'default') ? `c${crypto.randomBytes(4).toString('hex')}` : 'default'; list.push({ id, name: hostName(u), url: u, model: '' }); active = id; }
  }
  const inUse = list.find((c) => c.id === active) || list[0];
  if (patch.apiModel !== undefined && inUse) inUse.model = String(patch.apiModel || '').trim().slice(0, 120);
  if (typeof patch.apiKey === 'string' && inUse) { const k = patch.apiKey.trim().slice(0, 400); if (k) keys[inUse.id] = k; else delete keys[inUse.id]; }
  if (patch.apiKeys && typeof patch.apiKeys === 'object') for (const [id, v] of Object.entries(patch.apiKeys)) if (list.some((c) => c.id === id) && typeof v === 'string') { const k = v.trim().slice(0, 400); if (k) keys[id] = k; else delete keys[id]; }
  for (const id of Object.keys(keys)) if (!list.some((c) => c.id === id)) delete keys[id];
  next.apiConnections = list; next.apiActive = inUse?.id || ''; next.apiKeys = keys;
  next.roleModels = Object.fromEntries(Object.entries(next.roleModels && typeof next.roleModels === 'object' ? next.roleModels : {}).filter(([k, v]) => ROLES.includes(k) && v && typeof v === 'object' && PROVIDER_IDS.includes(v.provider)).map(([k, v]) => {
    const api = v.provider === 'api', model = String(v.model || '').trim();
    return [k, { provider: v.provider, model: (api ? /^[\w.:/@[\]-]{1,120}$/ : /^[A-Za-z0-9][\w.:/[\]-]{0,79}$/).test(model) ? model : '', connection: api && typeof v.connection === 'string' && list.some((c) => c.id === v.connection) ? v.connection : '' }];
  }));
  if (patch.homepage !== undefined) {
    let h = String(next.homepage).trim();
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(h)) h = 'https://' + h; // "example.org" -> https://example.org
    let u; try { u = new URL(h); } catch { /* handled below */ }
    if (!u || !/^https?:$/.test(u.protocol) || !u.hostname) throw new Error('Home page must be a web address like https://example.org');
    next.homepage = u.href;
  }
  if (!validSearchUrl(next.searchUrl)) { next.searchUrl = DEFAULTS.searchUrl; next.searchName = DEFAULTS.searchName; }
  const known = SEARCH_ENGINES.find((e) => e.url === next.searchUrl);
  next.searchName = known ? known.name : String(next.searchName || '').trim().slice(0, 60) || new URL(next.searchUrl.replace(/%s/g, 'x')).hostname;
  next.allowExternal = !!next.allowExternal;
  next.learnFromChats = !!next.learnFromChats;
  next.semanticSearch = !!next.semanticSearch;
  if (!['Xenova/bge-small-en-v1.5', 'Xenova/multilingual-e5-small', 'Xenova/bge-base-en-v1.5'].includes(next.embedModel)) next.embedModel = DEFAULTS.embedModel;
  next.speed = ['fast', 'balanced', 'thorough'].includes(next.speed) ? next.speed : 'fast'; // how long the agent thinks before acting
  next.embedUnloadMin = [0, 1, 5, 15, 30, 60].includes(Number(next.embedUnloadMin)) ? Number(next.embedUnloadMin) : 5; // 0 = keep the model loaded
  next.rememberPages = !!next.rememberPages;
  next.restoreTabs = !!next.restoreTabs;
  next.sleepTabs = next.sleepTabs !== false;
  next.sleepMinutes = [3, 5, 15, 30, 60].includes(Number(next.sleepMinutes)) ? Number(next.sleepMinutes) : 15;
  next.blockTrackers = !!next.blockTrackers;
  next.offerPasswords = !!next.offerPasswords;
  next.bookmarksBar = !!next.bookmarksBar;
  next.autoUpdate = next.autoUpdate !== false;
  next.problemAlerts = !!next.problemAlerts;
  next.siteGuides = next.siteGuides !== false;
  next.checkSiteRules = next.checkSiteRules !== false;
  next.allowScripts = next.allowScripts === true;
  next.onboarded = !!next.onboarded;
  next.terminalMode = next.terminalMode === 'auto' ? 'auto' : 'ask';
  next.commandRules = Array.isArray(next.commandRules) ? [...new Set(next.commandRules.filter((r) => typeof r === 'string' && /^[\w.+-]+( [\w-]+)?$/.test(r)))].slice(0, 200) : [];

  next.permissions = Array.isArray(next.permissions) ? [...new Set(next.permissions.filter(validPermission))].slice(0, 500) : [];
  next.webProjects = Array.isArray(next.webProjects) ? next.webProjects.filter((p) => p && typeof p.path === 'string' && p.path).map((p) => ({ path: p.path, via: ['agent', 'manual', 'pack'].includes(p.via) ? p.via : 'manual', added: Number(p.added) || 0, seen: Number(p.seen) || 0 })).slice(-30) : [];
  next.models = Object.fromEntries(Object.entries(next.models && typeof next.models === 'object' ? next.models : {}).filter(([k, v]) => ['claude-code', 'codex', 'antigravity', 'opencode', 'gemini'].includes(k) && typeof v === 'string' && /^[A-Za-z0-9][\w.:/\[\]-]{0,79}$/.test(v)));

  const entries = {}, remove = ['apiKeyEnc', 'model', 'effort', 'maxSteps', 'apiKey']; // leftovers from the removed API-key provider, and the single key an older version kept
  for (const k of Object.keys(DEFAULTS)) entries[k] = next[k];
  entries.apiUrl = ''; entries.apiModel = ''; // the connections hold them now; load() shows the ones in use
  entries.apiKeys = next.apiKeys; // never sent back to the panel
  writeMany(entries, remove);
  return load();
}

// What the UI may see: never the token.
export function publicView() {
  const all = load();
  return { ...Object.fromEntries(Object.entries(all).filter(([k]) => !SECRET_KEYS.includes(k))), apiKeySet: !!all.apiKey, apiConnections: all.apiConnections.map((c) => ({ ...c, keySet: !!all.apiKeys[c.id] })) };
}

/** Stable token for the optional always-on connection, created on first use. */
export function externalToken() {
  const cur = load();
  if (cur.externalToken) return cur.externalToken;
  const token = crypto.randomBytes(24).toString('hex');
  writeMany({ externalToken: token });
  return token;
}
