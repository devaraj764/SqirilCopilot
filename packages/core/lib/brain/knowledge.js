// Sqiril's knowledge archive, stored in sqiril.db. Row kinds:
//   episode - a short summary of one finished task (what was asked, what happened)
//   page  - a saved web page (with a summary + keywords Sqiril wrote, so related wording still matches)
//   data  - information Sqiril extracted for the user (profiles, tables, findings), as markdown
//   doc   - a file/document Sqiril created for the user (title = file name, content = its text)
// What Sqiril knows about the user and their world (people, places, preferences) is the memory graph in memory.js, not here.
// How websites work (guides, learned tips, flows) is Site packs (site-packs.js), not here; old 'skill' rows were moved there.
// Search is hybrid: SQLite FTS5 (keyword + stemming, BM25) plus local semantic vectors (embed.js), fused with reciprocal rank fusion.
// Without the semantic runtime it is keyword search only.
import { getDb } from '../base/db.js';
import * as emb from './embed.js';
import { chunkText, GIST } from './chunk.js';

const MAX_CONTENT = 30000;
const MAX_DOC = 200000;
export const hooks = { pageSaved: null }; // set by main: called with the id of every newly saved page


export function add({ kind = 'doc', title, url = '', content, source, keywords = [] }) {
  if (!['page', 'doc', 'data', 'episode'].includes(kind)) throw new Error('Facts about the user go to the memory graph (memory.js)');
  content = String(content || '').trim().slice(0, (kind === 'doc' || kind === 'data') ? MAX_DOC : MAX_CONTENT);
  if (!content) throw new Error('Nothing to save');
  title = String(title || content.split('\n')[0]).trim().slice(0, 120) || 'Untitled';
  const now = Date.now(), db = getDb();
  // Related search terms Sqiril wrote for a task, kept in the summary column (the index reads it).
  const kw = kind === 'episode' ? [...new Set((Array.isArray(keywords) ? keywords : []).map((w) => String(w).toLowerCase().replace(/[^\p{L}\p{N} -]+/gu, '').trim()).filter((w) => w.length > 1 && w.length < 30))].slice(0, 10).join(', ') : '';
  if (kind === 'doc') db.prepare("DELETE FROM knowledge WHERE kind = 'doc' AND title = ?").run(title); // same file name: newer version replaces it
  if (kind === 'data') db.prepare("DELETE FROM knowledge WHERE kind = 'data' AND title = ?").run(title); // same title: refreshed data replaces it
  if (url && kind === 'page') db.prepare("DELETE FROM knowledge WHERE kind = 'page' AND url = ?").run(String(url)); // saving a page again replaces it
  const src = source || (kind === 'page' ? 'page' : 'task');
  const r = db.prepare('INSERT INTO knowledge(kind, title, url, content, created, updated, source, summary) VALUES(?,?,?,?,?,?,?,?)')
    .run(kind, title, String(url).slice(0, 2000), content, now, now, src, kw ? `${content}\nKeywords: ${kw}` : '');
  const id = Number(r.lastInsertRowid);
  if (kind === 'page') hooks.pageSaved?.(id);
  scheduleEmbed();
  return id;
}

/** Short summaries of finished tasks, newest first. */
export const episodes = (limit = 50) => getDb().prepare("SELECT id, title, content, created FROM knowledge k WHERE kind = 'episode' AND superseded_by = 0 AND " + NOT_ASIDE + " ORDER BY created DESC, id DESC LIMIT ?").all(limit);

/** The user corrected a task summary. */
export function edit(id, text) {
  text = String(text || '').trim().slice(0, 300);
  if (!text) throw new Error('Nothing to save');
  getDb().prepare("UPDATE knowledge SET content = ?, summary = '', source = 'user', updated = ? WHERE id = ? AND kind = 'episode'").run(text, Date.now(), Number(id));
  dropVec(id); scheduleEmbed();
}
/** Recalled items count as used, so ones that keep helping rank higher. */
export function touch(ids) {
  const st = getDb().prepare('UPDATE knowledge SET use_count = use_count + 1, last_used = ? WHERE id = ?'), now = Date.now();
  for (const id of ids) st.run(now, Number(id));
}

export const setSummary = (id, summary) => { getDb().prepare('UPDATE knowledge SET summary = ? WHERE id = ?').run(String(summary).slice(0, 1200), Number(id)); dropVec(id); scheduleEmbed(); };

export const remove = (id) => { getDb().prepare('DELETE FROM knowledge WHERE id = ?').run(Number(id)); getDb().prepare('DELETE FROM mentions WHERE kid = ?').run(Number(id)); dropVec(id); };
export const clear = () => { getDb().exec('DELETE FROM knowledge; DELETE FROM mentions; DELETE FROM knowledge_chunk;'); vecCache = null; };

export function list() {
  return getDb().prepare(`SELECT id, kind, title, url, substr(content, 1, 240) AS preview, summary, length(content) AS size, created, source, use_count, last_used, shelved
       FROM knowledge WHERE superseded_by = 0 ORDER BY created DESC, id DESC LIMIT 1000`).all()
    .map(({ summary, ...r }) => ({ ...r, preview: summary ? summary.split('\nKeywords:')[0] : r.preview }));
}

const LIST_FIELDS = `id, kind, title, url, substr(content, 1, 240) AS preview, summary, length(content) AS size, created, source, use_count, last_used, shelved`;
const tidy = ({ summary, ...r }) => ({ ...r, preview: summary ? summary.split('\nKeywords:')[0] : r.preview });
/** What the panel typed to narrow a list: lower case, at most 100 characters, matched as plain text (no wildcards). */
const needleOf = (q) => String(q || '').trim().toLowerCase().slice(0, 100);
const clampPage = ({ offset = 0, limit = 50 } = {}) => ({ offset: Math.max(0, Number(offset) | 0), limit: Math.min(200, Math.max(1, Number(limit) | 0 || 50)) });
const KINDS = { tasks: ['episode'], docs: ['doc', 'data'] };
// How a list can be ordered. The panel sends a name; only these ever reach the SQL.
const ITEM_ORDER = { newest: 'created DESC, id DESC', oldest: 'created ASC, id ASC', used: 'use_count DESC, last_used DESC, created DESC, id DESC', name: 'title COLLATE NOCASE ASC, id ASC', size: 'size DESC, id DESC' };
const SITE_ORDER = { recent: 'last DESC, host', name: 'host', items: 'count DESC, last DESC, host' };

/** One page of the archive: tab is "tasks" (one-line notes of finished tasks) or "docs"; sort is newest (default), oldest, used, name or size. { rows, total }. */
export function page({ tab = 'tasks', ...p } = {}) {
  const kinds = KINDS[tab];
  if (!kinds) return { rows: [], total: 0 };
  const { offset, limit } = clampPage(p), db = getDb(), marks = kinds.map(() => '?').join(',');
  const needle = needleOf(p.q), where = `superseded_by = 0 AND kind IN (${marks})${needle ? ' AND (instr(lower(title), ?) > 0 OR instr(lower(content), ?) > 0)' : ''}`, wargs = needle ? [...kinds, needle, needle] : kinds;
  const total = db.prepare(`SELECT count(*) AS n FROM knowledge WHERE ${where}`).get(...wargs).n;
  const order = ITEM_ORDER[p.sort] || ITEM_ORDER.newest;
  const rows = db.prepare(`SELECT ${LIST_FIELDS} FROM knowledge WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...wargs, limit, offset).map(tidy);
  return { rows, total };
}

// The site of an item, worked out in SQL so the sites can be counted and paged without loading every item: scheme, path, query, port and "www." cut away.
const SITE_ITEMS = `SELECT id, kind, created, substr(s, 1, instr(s || '/', '/') - 1) AS a FROM (
    SELECT id, kind, created, replace(replace(CASE WHEN instr(lower(url), '://') > 0 THEN substr(lower(url), instr(lower(url), '://') + 3) ELSE lower(url) END, '?', '/'), '#', '/') AS s
      FROM knowledge WHERE superseded_by = 0 AND url <> '' AND kind NOT IN ('episode', 'doc'))`;
const SITES = `WITH items AS (${SITE_ITEMS}), sited AS (
    SELECT id, kind, created, CASE WHEN substr(h, 1, 4) = 'www.' THEN substr(h, 5) ELSE h END AS host
      FROM (SELECT id, kind, created, CASE WHEN instr(a, ':') > 0 THEN substr(a, 1, instr(a, ':') - 1) ELSE a END AS h FROM items))`;

/** Websites (sort: recent (default), name or items), with how much is known about each: { rows: [{host, count, tips, pages, other, last, notes}], total }. */
export function sites(p = {}) {
  const { offset, limit } = clampPage(p), db = getDb();
  const needle = needleOf(p.q), where = `host <> ''${needle ? ' AND instr(host, ?) > 0' : ''}`, wargs = needle ? [needle] : [];
  const total = db.prepare(`${SITES} SELECT count(DISTINCT host) AS n FROM sited WHERE ${where}`).get(...wargs).n;
  const rows = db.prepare(`${SITES} SELECT host, count(*) AS count, sum(kind = 'skill') AS tips, sum(kind = 'page') AS pages, max(created) AS last
      FROM sited WHERE ${where} GROUP BY host ORDER BY ${SITE_ORDER[p.sort] || SITE_ORDER.recent} LIMIT ? OFFSET ?`).all(...wargs, limit, offset)
    .map((r) => ({ ...r, other: r.count - r.tips - r.pages, notes: [] }));
  if (rows.length) { // the two newest tips of each site, as its one-line summary
    const by = new Map(rows.map((r) => [r.host, r])), marks = rows.map(() => '?').join(',');
    for (const t of db.prepare(`${SITES} SELECT s.host AS host, k.title AS title, substr(k.content, 1, 240) AS text, k.summary AS summary FROM sited s JOIN knowledge k ON k.id = s.id
        WHERE s.host IN (${marks}) AND s.kind = 'skill' ORDER BY k.created DESC, k.id DESC`).all(...rows.map((r) => r.host))) {
      const r = by.get(t.host);
      if (r.notes.length < 2) r.notes.push((t.summary ? t.summary.split('\nKeywords:')[0] : t.text || t.title || '').replace(/\s+/g, ' ').trim());
    }
  }
  return { rows, total };
}

/** The items of one site, newest first (at most 200: { rows, total }). */
export function siteItems(host, p = {}) {
  const h = String(host || '').toLowerCase().replace(/^www\./, ''), { offset, limit } = clampPage({ limit: 200, ...p }), db = getDb();
  if (!h) return { rows: [], total: 0 };
  const ids = db.prepare(`${SITES} SELECT id FROM sited WHERE host = ? ORDER BY created DESC, id DESC`).all(h).map((r) => r.id);
  const slice = ids.slice(offset, offset + limit);
  if (!slice.length) return { rows: [], total: ids.length };
  const rows = db.prepare(`SELECT ${LIST_FIELDS} FROM knowledge WHERE id IN (${slice.map(() => '?').join(',')}) ORDER BY created DESC, id DESC`).all(...slice).map(tidy);
  return { rows, total: ids.length };
}

/** Forget everything about one site. Returns how many items went. */
export function forgetSite(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  if (!h) return 0;
  const ids = getDb().prepare(`${SITES} SELECT id FROM sited WHERE host = ?`).all(h).map((r) => r.id);
  for (const id of ids) remove(id);
  return ids.length;
}

/** How many of each, cheaply (the Brain page's tab numbers). Sites are counted too: they are the only count that is not a plain COUNT(*). */
export function counts() {
  const db = getDb(), n = (kind) => db.prepare('SELECT count(*) AS n FROM knowledge WHERE superseded_by = 0 AND kind = ?').get(kind).n;
  return { tasks: n('episode'), docs: n('doc') + n('data'), sites: db.prepare(`${SITES} SELECT count(DISTINCT host) AS n FROM sited WHERE host <> ''`).get().n };
}

// Common words match almost everything, so they only add noise to recall.
const STOP = new Set('the and for are but not you your with this that have has had was were will would can could should from into about what when where which who how why please just then than them they their there here also some any all get got make use using open show find tell give need want like any out off one two new now our its it is in on at to of an as be by do if or so up we me my i a'.split(' '));

// Turn free text into a safe FTS5 query: words OR'ed together, so a long question still matches.
function toQuery(text) {
  const words = (String(text).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).filter((w) => !STOP.has(w));
  return [...new Set(words)].slice(0, 24).map((w) => `"${w}"`).join(' OR ');
}

// Set aside: the item itself, or something it is about (an entity the user set aside), is kept but never found, recalled or handed to the AI.
export const NOT_ASIDE = "k.shelved = 0 AND NOT EXISTS (SELECT 1 FROM mentions m2 JOIN entities e2 ON e2.id = m2.eid WHERE m2.kid = k.id AND e2.shelved = 1)";
const WHERE_LIVE = `k.superseded_by = 0 AND (k.expires = 0 OR k.expires > ?) AND ${NOT_ASIDE}`;
export const shelve = (id, on) => { getDb().prepare('UPDATE knowledge SET shelved = ? WHERE id = ?').run(on ? 1 : 0, Number(id)); };

/** Keyword matches with their score (bm25: lower is better) and memory fields. */
function searchRows(text, limit) {
  const q = toQuery(text);
  if (!q) return [];
  try {
    return getDb().prepare(
      `SELECT k.id, k.kind, k.title, k.url, k.attr, CASE WHEN k.kind = 'episode' THEN k.content END AS content, k.source, k.confidence, k.pinned, k.use_count, k.created, k.updated,
              CASE WHEN k.summary <> '' THEN substr(k.summary, 1, instr(k.summary || char(10), char(10)) - 1) ELSE snippet(knowledge_fts, 1, '', '', ' … ', 48) END AS snippet,
              bm25(knowledge_fts, 4.0, 1.0, 3.0) AS rank
         FROM knowledge_fts JOIN knowledge k ON k.id = knowledge_fts.rowid
        WHERE knowledge_fts MATCH ? AND k.kind <> 'skill' AND ${WHERE_LIVE} ORDER BY rank LIMIT ?`,
    ).all(q, Date.now(), Math.min(Math.max(limit | 0, 1), 50));
  } catch { return []; }
}

// ---- Semantic vectors ----
// Each item is cut into passages (chunk.js) and each passage has its own vector in knowledge_chunk. seq 0 is the item's gist: its title,
// keywords and the start of its text. A question is compared with every passage and an item scores as its best passage, so an answer
// deep inside a long page is found, and the matching passage is what the result shows.
let vecCache = null; // {model, rows: [{kid, seq, start, len, v}]}, dropped whenever a vector changes
const dropVec = (id) => { vecCache = null; try { getDb().prepare('DELETE FROM knowledge_chunk WHERE kid = ?').run(Number(id)); } catch { /* table not there yet */ } };

/** The texts to embed for an item: [{seq, start, len, text}]. A short item is just its gist. */
export function passagesOf(r) {
  const content = String(r.content || ''), title = String(r.title || '');
  const kwm = /\nKeywords: ([^\n]*)$/.exec(r.summary || '');
  const kw = kwm ? kwm[1] : '', sum = kwm ? '' : String(r.summary || '');
  const gistLen = Math.min(content.length, GIST);
  const gist = [title, (sum || content).slice(0, GIST), kw && `Keywords: ${kw}`].filter(Boolean).join('\n').replace(/\s+/g, ' ');
  const out = [{ seq: 0, start: 0, len: gistLen, text: gist }];
  if (content.length > GIST + 200) {
    for (const c of chunkText(content)) {
      if (c.start + c.len <= GIST) continue; // the gist already covers it
      const body = content.slice(c.start, c.start + c.len).replace(/\s+/g, ' ').trim();
      out.push({ seq: out.length, start: c.start, len: c.len, text: `${title}${c.heading ? ` › ${c.heading}` : ''}\n${body}` });
    }
  }
  return out;
}

let embedding = false, embedTimer = null;
/** Embeds items that have no vectors yet (new ones, or after a model change), a few at a time in the background. */
export function scheduleEmbed() { clearTimeout(embedTimer); embedTimer = setTimeout(() => { backfill().catch(() => {}); }, 1500); embedTimer.unref?.(); }
export async function backfill() {
  if (embedding || !emb.enabled() || !emb.installed()) return;
  embedding = true;
  try {
    const db = getDb(), model = emb.currentModel();
    const put = db.prepare('INSERT OR REPLACE INTO knowledge_chunk(kid, seq, model, start, len, vec) VALUES(?,?,?,?,?,?)');
    const del = db.prepare('DELETE FROM knowledge_chunk WHERE kid = ?');
    for (;;) {
      const rows = db.prepare(`SELECT k.id, k.title, k.content, k.summary FROM knowledge k LEFT JOIN knowledge_chunk c ON c.kid = k.id AND c.seq = 0
        WHERE (c.kid IS NULL OR c.model <> ?) AND k.superseded_by = 0 AND k.kind <> 'skill' ORDER BY k.id DESC LIMIT 8`).all(model);
      if (!rows.length) break;
      const ps = rows.map(passagesOf), flat = ps.flat();
      const vecs = await emb.embed(flat.map((p) => p.text), 'passage');
      if (!vecs) break; // not available right now: try again at the next save
      let i = 0;
      db.exec('BEGIN');
      try { rows.forEach((r, k) => { del.run(r.id); for (const p of ps[k]) put.run(r.id, p.seq, model, p.start, p.len, emb.toBlob(vecs[i++])); }); db.exec('COMMIT'); }
      catch (e) { try { db.exec('ROLLBACK'); } catch { /* none open */ } throw e; }
      vecCache = null;
    }
    await (await import('./memory.js')).embedRelations(); // the memory graph's relation sentences too
  } finally { embedding = false; }
}
/** Forget all vectors (after the runtime is removed). */
export const clearVectors = () => { getDb().exec('DELETE FROM knowledge_chunk; DELETE FROM relation_vec'); vecCache = null; };
/** How many items have vectors, for the Settings page. */
export function vecStats() {
  const db = getDb();
  return { total: db.prepare("SELECT count(*) n FROM knowledge WHERE superseded_by = 0 AND kind <> 'skill'").get().n, done: db.prepare('SELECT count(*) n FROM knowledge_chunk WHERE seq = 0 AND model = ?').get(emb.currentModel()).n };
}

// cosine similarity (normalised vectors) below which an item is not considered related; bge models put unrelated text around 0.4-0.5
export const MIN_SCORE = Number(process.env.SQIRIL_MIN_SCORE) || 0.2, REL_KEEP = Number(process.env.SQIRIL_REL_KEEP) || 0.3;
export const VEC_MIN = Number(process.env.SQIRIL_VEC_MIN) || 0.55, VEC_STRONG = 0.72, VEC_TOP = Number(process.env.SQIRIL_VEC_TOP) || 0.8, VEC_SHARE = Number(process.env.SQIRIL_VEC_SHARE) || 0.8; // similarity VEC_MIN..VEC_TOP maps to 0..1; meaning counts for VEC_SHARE of the score, keywords for the rest
const FIELDS = `k.id, k.kind, k.title, k.url, k.attr, CASE WHEN k.kind = 'episode' THEN k.content END AS content, k.source, k.confidence, k.pinned, k.use_count, k.created, k.updated`;

/** Every passage vector for the current model, kept in memory between searches (a few MB for thousands of items). */
function passageVectors(model) {
  if (vecCache?.model === model) return vecCache.rows;
  const rows = getDb().prepare("SELECT c.kid, c.seq, c.start, c.len, c.vec FROM knowledge_chunk c JOIN knowledge k ON k.id = c.kid WHERE c.model = ? AND k.kind <> 'skill'")
    .all(model).map((r) => ({ kid: r.kid, seq: r.seq, start: r.start, len: r.len, v: emb.fromBlob(r.vec) }));
  vecCache = { model, rows };
  return rows;
}

/** Items closest in meaning to the text, each scored by its best passage: [{id, cos, seq, start, len}] best first, or null when semantic search is unavailable. */
export async function vectorHits(text, limit = 30) {
  if (!emb.enabled() || !emb.installed()) return null;
  const q = await emb.embed([String(text).slice(0, 500)], 'query');
  if (!q) return null;
  const best = new Map();
  for (const r of passageVectors(emb.currentModel())) {
    const cos = emb.dot(q[0], r.v);
    if (cos < VEC_MIN) continue;
    const b = best.get(r.kid);
    if (!b || cos > b.cos) best.set(r.kid, { id: r.kid, cos, seq: r.seq, start: r.start, len: r.len });
  }
  const top = [...best.values()].sort((a, b) => b.cos - a.cos).slice(0, limit * 2);
  if (!top.length) return [];
  const live = new Set(getDb().prepare(`SELECT k.id FROM knowledge k WHERE k.id IN (${top.map(() => '?').join(',')}) AND ${WHERE_LIVE}`).all(...top.map((t) => t.id), Date.now()).map((r) => r.id));
  return top.filter((t) => live.has(t.id)).slice(0, limit);
}

function rowsByIds(ids) {
  if (!ids.length) return [];
  return getDb().prepare(`SELECT ${FIELDS}, CASE WHEN k.summary <> '' THEN substr(k.summary, 1, instr(k.summary || char(10), char(10)) - 1) ELSE substr(k.content, 1, 200) END AS snippet, k.summary
      FROM knowledge k WHERE k.id IN (${ids.map(() => '?').join(',')})`).all(...ids);
}

/**
 * Keyword and semantic matches, fused by score. Each: {row, rank (bm25 or undefined), cos (or undefined), chunk, score}.
 * Reciprocal-rank fusion only used positions, so a weak word match that also appeared in the semantic list beat a far
 * closer meaning match: "tips to rest better at night" put a hotel page (matched on "rest") above the sleep page.
 * Here each search contributes how good the match is, not just where it came: similarity scaled between "unrelated" and
 * "same thing", and the keyword score relative to the best keyword hit.
 */
// Items about an entity the question names get a lift (the graph knows they belong together even when the words differ).
const GRAPH_BOOST = Number(process.env.SQIRIL_GRAPH_BOOST) || 0.15;
async function linkedTo(text) {
  try {
    const mem = await import('./memory.js');
    const ents = [...mem.entitiesIn(text, '')].filter(([, w]) => w >= 0.7).map(([id, w]) => ({ id, w }));
    if (!ents.length) return new Map();
    const rows = getDb().prepare(`SELECT m.kid, m.eid FROM mentions m JOIN knowledge k ON k.id = m.kid WHERE m.eid IN (${ents.map(() => '?').join(',')}) AND k.superseded_by = 0 AND ${NOT_ASIDE} AND k.kind <> 'skill' ORDER BY k.created DESC LIMIT 40`).all(...ents.map((e) => e.id));
    const w = new Map(ents.map((e) => [e.id, e.w])), out = new Map();
    for (const r of rows) out.set(r.kid, Math.max(out.get(r.kid) || 0, w.get(r.eid)));
    return out;
  } catch { return new Map(); }
}

async function hybrid(text, limit) {
  const bm = searchRows(text, limit);
  const graph = await linkedTo(text);
  const vec = await vectorHits(text, limit).catch(() => null);
  const bmBest = bm.length ? Math.min(...bm.map((r) => r.rank)) : 0;
  const m = new Map();
  bm.forEach((r) => m.set(r.id, { row: r, rank: r.rank, bn: bmBest < 0 ? Math.min(1, r.rank / bmBest) : 0.5, vn: 0 }));
  if (vec?.length) {
    const missing = vec.filter((v) => !m.has(v.id)).map((v) => v.id);
    const extra = new Map(rowsByIds(missing).map((r) => [r.id, r]));
    for (const v of vec) {
      const vn = Math.min(1, Math.max(0, (v.cos - VEC_MIN) / (VEC_TOP - VEC_MIN)));
      const e = m.get(v.id);
      if (e) { e.cos = v.cos; e.chunk = v; e.vn = vn; }
      else if (extra.has(v.id)) m.set(v.id, { row: extra.get(v.id), cos: v.cos, chunk: v, bn: 0, vn });
    }
  }
  const lone = graph.size ? [...graph.keys()].filter((id) => !m.has(id)).slice(0, 5) : []; // linked, but matched neither search
  for (const r of rowsByIds(lone)) m.set(r.id, { row: r, bn: 0, vn: 0 });
  const out = [...m.values()].map((e) => ({ ...e, linked: graph.has(e.row.id), score: (vec ? VEC_SHARE * e.vn + (1 - VEC_SHARE) * e.bn : e.bn) + GRAPH_BOOST * (graph.get(e.row.id) || 0) })).sort((a, b) => b.score - a.score);
  // a long item matched deep inside: show the passage that matched, not the start of the page
  const deep = out.slice(0, 20).filter((e) => e.chunk && e.chunk.seq > 0);
  if (deep.length) {
    const got = new Map(getDb().prepare(`SELECT id, content FROM knowledge WHERE id IN (${deep.map(() => '?').join(',')})`).all(...deep.map((e) => e.row.id)).map((r) => [r.id, r.content]));
    for (const e of deep) { const c = got.get(e.row.id); if (c) e.row = { ...e.row, snippet: c.slice(e.chunk.start, e.chunk.start + e.chunk.len).replace(/\s+/g, ' ').trim().slice(0, 240) }; }
  }
  out.semantic = vec !== null;
  return out;
}

/** Best matches for a question (earlier tasks, pages, documents, data; site tips are shown on the site itself). Snippets, not whole pages. */
export async function search(text, limit = 5) {
  const n = Math.min(Math.max(limit | 0, 1), 10);
  const all = await hybrid(text, 30), top = all[0]?.score || 0;
  // loosely related items are noise: keep what is a fair fraction of the best match, and nothing at all when even the best is barely related
  const keep = all.semantic ? all.filter((e) => e.score >= Math.max(MIN_SCORE, REL_KEEP * top) || e.linked) : all; // keyword-only search keeps everything it finds
  return keep.slice(0, n).map(({ row, rank }) => { const { rank: _r, summary, ...r } = row; return rank === undefined ? { ...r, byMeaning: true } : r; }); // byMeaning: found by similarity only, no shared keyword
}

export function get(id) { return getDb().prepare('SELECT * FROM knowledge WHERE id = ?').get(Number(id)); }

export function format(hits) {
  return hits.map((h) => `- [#${h.id}] ${h.title}${h.url ? ` (${h.url})` : ''}\n  ${h.snippet.replace(/\s+/g, ' ')}`).join('\n');
}

const DAY = 86400000;
const HALF_LIFE = { episode: 45, page: 120, data: 120, doc: 120 }; // days until the recency boost halves
const recency = (r) => Math.pow(0.5, Math.max(0, Date.now() - (r.updated || r.created || 0)) / DAY / (HALF_LIFE[r.kind] || 120));
const wordsOf = (t) => (String(t).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).filter((w) => !STOP.has(w));
const BUDGET = { episode: 3, other: 3 };

/**
 * Archive items worth showing at the start of a task: those linked to the entities the task is about (from memory.js),
 * then keyword matches. Ranked by relevance and recency, cut to a small budget; one shared word is not enough.
 */
/** opts.strict: nothing pointed at the user's own history, so only items that clearly match the goal are returned (at most two). */
export async function recallItems(goal, linked = [], opts = {}) {
  const words = new Set(wordsOf(goal));
  const byId = new Map();
  const first = (r) => (r.kind === 'episode' ? r.content : (r.summary ? r.summary.split('\n')[0] : String(r.content || '').slice(0, 200))) || '';
  for (const l of linked) if (l.kind !== 'skill') byId.set(l.id, { row: { ...l, snippet: first(l), content: l.kind === 'episode' ? l.content : undefined }, rel: 0.9 });
  const hits = await hybrid(goal, 20);
  const bms = hits.filter((h) => h.rank !== undefined).map((h) => h.rank), best = bms.length ? Math.min(...bms) : 0;
  for (const h of hits) {
    if (byId.has(h.row.id)) continue;
    const strong = h.cos !== undefined && h.cos >= VEC_STRONG; // clearly about the same thing, even in other words
    if (opts.strict && !strong) { // no personal wording: several shared words, or nothing
      const text = (h.row.title + ' ' + h.row.snippet).toLowerCase();
      let n = 0; for (const w of words) if (text.includes(w)) n++;
      if (n < 3) continue;
    }
    if (!strong && words.size >= 3) {
      const text = (h.row.title + ' ' + h.row.snippet).toLowerCase();
      let n = 0; for (const w of words) if (text.includes(w)) n++;
      if (n < 2 && !(h.cos !== undefined && h.rank !== undefined)) continue; // one shared word is not enough unless both searches agree
    }
    const relBm = h.rank !== undefined ? (best < 0 ? Math.min(1, h.rank / best) : 0.5) : 0;
    const relVec = h.cos !== undefined ? Math.min(1, Math.max(0, (h.cos - VEC_MIN) / (0.9 - VEC_MIN))) : 0;
    byId.set(h.row.id, { row: h.row, rel: Math.max(relBm, relVec) });
  }
  const ranked = [...byId.values()].map((c) => ({ ...c, s: (0.35 + 0.65 * c.rel) * (0.6 + 0.4 * recency(c.row)) + Math.min(0.1, 0.02 * (c.row.use_count || 0)) })).sort((a, b) => b.s - a.s);
  const taken = { episode: 0, other: 0 }, picked = [];
  for (const c of ranked) {
    const t = c.row.kind === 'episode' ? 'episode' : 'other';
    if (taken[t] >= BUDGET[t] || c.s < 0.45) continue;
    taken[t]++; picked.push(c.row);
  }
  if (opts.strict) picked.length = Math.min(picked.length, 2);
  return picked.map((r) => { const text = String(r.content || r.snippet || '').replace(/\s+/g, ' '); return { id: r.id, kind: r.kind, title: r.title, url: r.url, created: r.created, text, label: r.kind === 'episode' ? text : r.title }; });
}
