// Sqiril's knowledge archive, stored in sqiril.db. Row kinds:
//   episode - a short summary of one finished task (what was asked, what happened)
//   page  - a saved web page (with a summary + keywords Sqiril wrote, so related wording still matches)
//   data  - information Sqiril extracted for the user (profiles, tables, findings), as markdown
//   doc   - a file/document Sqiril created for the user (title = file name, content = its text)
// What Sqiril knows about the user and their world (people, places, preferences) is the memory graph in memory.js, not here.
// How websites work (guides, learned tips, flows) is Site packs (site-packs.js), not here; old 'skill' rows were moved there.
// Search is hybrid: SQLite FTS5 (keyword + stemming, BM25) plus local semantic vectors (embed.js), fused with reciprocal rank fusion.
// Without the semantic runtime it is keyword search only.
import { getDb } from './db.js';
import * as emb from './embed.js';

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
export const episodes = (limit = 50) => getDb().prepare("SELECT id, title, content, created FROM knowledge WHERE kind = 'episode' AND superseded_by = 0 ORDER BY created DESC, id DESC LIMIT ?").all(limit);

/** The user corrected a task summary. */
export function edit(id, text) {
  text = String(text || '').trim().slice(0, 300);
  if (!text) throw new Error('Nothing to save');
  getDb().prepare("UPDATE knowledge SET content = ?, summary = '', source = 'user', updated = ? WHERE id = ? AND kind = 'episode'").run(text, Date.now(), Number(id));
}
/** Recalled items count as used, so ones that keep helping rank higher. */
export function touch(ids) {
  const st = getDb().prepare('UPDATE knowledge SET use_count = use_count + 1, last_used = ? WHERE id = ?'), now = Date.now();
  for (const id of ids) st.run(now, Number(id));
}

export const setSummary = (id, summary) => { getDb().prepare('UPDATE knowledge SET summary = ? WHERE id = ?').run(String(summary).slice(0, 1200), Number(id)); dropVec(id); scheduleEmbed(); };

export const remove = (id) => { getDb().prepare('DELETE FROM knowledge WHERE id = ?').run(Number(id)); getDb().prepare('DELETE FROM mentions WHERE kid = ?').run(Number(id)); dropVec(id); };
export const clear = () => { getDb().exec('DELETE FROM knowledge; DELETE FROM mentions; DELETE FROM knowledge_vec;'); };

export function list() {
  return getDb().prepare(`SELECT id, kind, title, url, substr(content, 1, 240) AS preview, summary, length(content) AS size, created, source, use_count, last_used
       FROM knowledge WHERE superseded_by = 0 ORDER BY created DESC, id DESC LIMIT 1000`).all()
    .map(({ summary, ...r }) => ({ ...r, preview: summary ? summary.split('\nKeywords:')[0] : r.preview }));
}

// Common words match almost everything, so they only add noise to recall.
const STOP = new Set('the and for are but not you your with this that have has had was were will would can could should from into about what when where which who how why please just then than them they their there here also some any all get got make use using open show find tell give need want like any out off one two new now our its it is in on at to of an as be by do if or so up we me my i a'.split(' '));

// Turn free text into a safe FTS5 query: words OR'ed together, so a long question still matches.
function toQuery(text) {
  const words = (String(text).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).filter((w) => !STOP.has(w));
  return [...new Set(words)].slice(0, 24).map((w) => `"${w}"`).join(' OR ');
}

const WHERE_LIVE = "k.superseded_by = 0 AND (k.expires = 0 OR k.expires > ?)";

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
const dropVec = (id) => { try { getDb().prepare('DELETE FROM knowledge_vec WHERE id = ?').run(Number(id)); } catch { /* table not there yet */ } };
/** What gets embedded for an item: its title and its summary (or the start of its text). */
const embedText = (r) => `${r.title}\n${r.summary ? r.summary : r.content}`.replace(/\s+/g, ' ').slice(0, 1500);

let embedding = false, embedTimer = null;
/** Embeds items that have no vector yet (new ones, or after a model change), a few at a time in the background. */
export function scheduleEmbed() { clearTimeout(embedTimer); embedTimer = setTimeout(() => { backfill().catch(() => {}); }, 1500); embedTimer.unref?.(); }
export async function backfill() {
  if (embedding || !emb.enabled() || !emb.installed()) return;
  embedding = true;
  try {
    const db = getDb(), model = emb.currentModel();
    const put = db.prepare('INSERT INTO knowledge_vec(id, model, vec) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET model = excluded.model, vec = excluded.vec');
    for (;;) {
      const rows = db.prepare(`SELECT k.id, k.title, k.content, k.summary FROM knowledge k LEFT JOIN knowledge_vec v ON v.id = k.id
        WHERE (v.id IS NULL OR v.model <> ?) AND k.superseded_by = 0 AND k.kind <> 'skill' ORDER BY k.id DESC LIMIT 16`).all(model);
      if (!rows.length) break;
      const vecs = await emb.embed(rows.map(embedText), 'passage');
      if (!vecs) break; // not available right now: try again at the next save
      rows.forEach((r, i) => put.run(r.id, model, emb.toBlob(vecs[i])));
    }
  } finally { embedding = false; }
}
/** Forget all vectors (after the runtime is removed). */
export const clearVectors = () => { getDb().exec('DELETE FROM knowledge_vec'); };
/** How many items have vectors, for the Settings page. */
export function vecStats() {
  const db = getDb();
  return { total: db.prepare("SELECT count(*) n FROM knowledge WHERE superseded_by = 0 AND kind <> 'skill'").get().n, done: db.prepare('SELECT count(*) n FROM knowledge_vec WHERE model = ?').get(emb.currentModel()).n };
}

// cosine similarity (normalised vectors) below which an item is not considered related; bge models put unrelated text around 0.4-0.5
export const VEC_MIN = Number(process.env.SQIRIL_VEC_MIN) || 0.55, VEC_STRONG = 0.72, RRF_K = 60, VEC_WEIGHT = Number(process.env.SQIRIL_VEC_W) || 3; // semantic ranks count double: keyword hits are noisy on reworded questions, but still win on exact terms
const FIELDS = `k.id, k.kind, k.title, k.url, k.attr, CASE WHEN k.kind = 'episode' THEN k.content END AS content, k.source, k.confidence, k.pinned, k.use_count, k.created, k.updated`;

/** Items closest in meaning to the text: [{id, cos}] best first, or null when semantic search is unavailable. */
export async function vectorHits(text, limit = 30) {
  if (!emb.enabled() || !emb.installed()) return null;
  const q = await emb.embed([String(text).slice(0, 500)], 'query');
  if (!q) return null;
  const model = emb.currentModel();
  const rows = getDb().prepare(`SELECT v.id, v.vec FROM knowledge_vec v JOIN knowledge k ON k.id = v.id
      WHERE v.model = ? AND k.kind <> 'skill' AND ${WHERE_LIVE}`).all(model, Date.now());
  const out = [];
  for (const r of rows) { const cos = emb.dot(q[0], emb.fromBlob(r.vec)); if (cos >= VEC_MIN) out.push({ id: r.id, cos }); }
  return out.sort((a, b) => b.cos - a.cos).slice(0, limit);
}

function rowsByIds(ids) {
  if (!ids.length) return [];
  return getDb().prepare(`SELECT ${FIELDS}, CASE WHEN k.summary <> '' THEN substr(k.summary, 1, instr(k.summary || char(10), char(10)) - 1) ELSE substr(k.content, 1, 200) END AS snippet, k.summary
      FROM knowledge k WHERE k.id IN (${ids.map(() => '?').join(',')})`).all(...ids);
}

/** Keyword and semantic matches, fused (reciprocal rank fusion). Each: {row, rank (bm25 or undefined), cos (or undefined), rrf}. */
async function hybrid(text, limit) {
  const bm = searchRows(text, limit);
  const vec = await vectorHits(text, limit).catch(() => null);
  const m = new Map();
  bm.forEach((r, i) => m.set(r.id, { row: r, rank: r.rank, rrf: 1 / (RRF_K + i) }));
  if (vec?.length) {
    const missing = vec.filter((v) => !m.has(v.id)).map((v) => v.id);
    const extra = new Map(rowsByIds(missing).map((r) => [r.id, r]));
    vec.forEach((v, i) => {
      const e = m.get(v.id);
      if (e) { e.cos = v.cos; e.rrf += VEC_WEIGHT / (RRF_K + i); }
      else if (extra.has(v.id)) m.set(v.id, { row: extra.get(v.id), cos: v.cos, rrf: VEC_WEIGHT / (RRF_K + i) });
    });
  }
  return [...m.values()].sort((a, b) => b.rrf - a.rrf);
}

/** Best matches for a question (earlier tasks, pages, documents, data; site tips are shown on the site itself). Snippets, not whole pages. */
export async function search(text, limit = 5) {
  const n = Math.min(Math.max(limit | 0, 1), 10);
  return (await hybrid(text, 30)).slice(0, n).map(({ row }) => { const { rank, summary, ...r } = row; return r; });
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
export async function recallItems(goal, linked = []) {
  const words = new Set(wordsOf(goal));
  const byId = new Map();
  const first = (r) => (r.kind === 'episode' ? r.content : (r.summary ? r.summary.split('\n')[0] : String(r.content || '').slice(0, 200))) || '';
  for (const l of linked) if (l.kind !== 'skill') byId.set(l.id, { row: { ...l, snippet: first(l), content: l.kind === 'episode' ? l.content : undefined }, rel: 0.9 });
  const hits = await hybrid(goal, 20);
  const bms = hits.filter((h) => h.rank !== undefined).map((h) => h.rank), best = bms.length ? Math.min(...bms) : 0;
  for (const h of hits) {
    if (byId.has(h.row.id)) continue;
    const strong = h.cos !== undefined && h.cos >= VEC_STRONG; // clearly about the same thing, even in other words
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
  return picked.map((r) => { const text = String(r.content || r.snippet || '').replace(/\s+/g, ' '); return { id: r.id, kind: r.kind, title: r.title, url: r.url, created: r.created, text, label: r.kind === 'episode' ? text : r.title }; });
}
