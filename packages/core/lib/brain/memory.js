// Sqiril's memory graph, stored in sqiril.db next to the knowledge archive (knowledge.js):
//   entities  - things in the user's world: people, organizations, places, sites, projects, products, topics. The user is entity #1, "You".
//   relations - subject, relation, object (another entity) or value (plain text), plus a readable sentence:
//               You - allergic_to - Peanuts, You - works_at - Acme, You - answer_style - "short bullet points".
//               A "single" relation (lives_in, works_at) has one current value: a newer one replaces the old, which stays as history.
//   keywords  - words that point to an entity without naming it (dinner, restaurant -> Peanuts), so a task finds what is related.
//   mentions  - which archive items (earlier tasks, documents, pages) are about which entities.
// Recall reads the graph, not a vector index: everything about the user (small, so all of it when it fits), the entities the task names
// or points to by keyword or by the open site, their relations, and the archive items linked to them or found by keyword search.
import { getDb } from '../base/db.js';
import * as kb from './knowledge.js';
import * as emb from './embed.js';

export const YOU = 1;
export const TYPES = ['person', 'organization', 'place', 'site', 'project', 'product', 'topic', 'thing'];
const LIVE = 'r.superseded_by = 0 AND r.shelved = 0 AND (r.expires = 0 OR r.expires > ?)';
// Facts with one current value: a newer one always replaces the older one, whatever the AI flagged. (A pinned older one stays: see conflicts().)
export const SINGLE = new Set(['lives_in', 'lives_at', 'home_city', 'home_country', 'city', 'country', 'location', 'works_at', 'employer', 'job_title', 'role', 'name', 'full_name',
  'preferred_name', 'language', 'preferred_language', 'answer_style', 'timezone', 'currency', 'units', 'home_address', 'birthday']);
const PROFILE_CHARS = 1500; // everything about the user goes into every task while it fits in this much text

export const keyOf = (t) => String(t || '').toLowerCase().replace(/^www\./, '').replace(/[^\p{L}\p{N}.]+/gu, ' ').trim();
const clip = (t, n) => String(t ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const predOf = (p) => String(p || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'note';
export const said = (p) => predOf(p).replace(/_/g, ' ');
const ME = new Set(['you', 'me', 'i', 'user', 'the user', 'myself']);

function ensureYou() {
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM entities WHERE id = ?').get(YOU)) db.prepare("INSERT INTO entities(id, name, type, name_key, created, updated) VALUES(?, 'You', 'person', 'you', ?, ?)").run(YOU, Date.now(), Date.now());
}

/* ---------- entities ---------- */

/** Find an entity by name or alias, or make it. Returns its id. "You", "me", "user" are the user. */
export function entity(name, type = 'thing') {
  name = clip(name, 80);
  const key = keyOf(name);
  if (!key) throw new Error('An entity needs a name');
  if (ME.has(key)) { ensureYou(); return YOU; }
  const db = getDb();
  const hit = db.prepare('SELECT id FROM entities WHERE name_key = ?').get(key)
    || db.prepare("SELECT id FROM entities WHERE (',' || aliases || ',') LIKE ?").get(`%,${key},%`);
  if (hit) return hit.id;
  const now = Date.now();
  return Number(db.prepare('INSERT INTO entities(name, type, name_key, created, updated) VALUES(?,?,?,?,?)').run(name, TYPES.includes(type) ? type : 'thing', key, now, now).lastInsertRowid);
}

export const findEntity = (name) => {
  const key = keyOf(name);
  if (!key) return 0;
  if (ME.has(key)) return YOU;
  return getDb().prepare('SELECT id FROM entities WHERE name_key = ?').get(key)?.id
    || getDb().prepare("SELECT id FROM entities WHERE (',' || aliases || ',') LIKE ?").get(`%,${key},%`)?.id || 0;
};

/** Entities with how much is known about each, You first. At most `limit` (2000 by default; the learner works on a bounded set). */
export function entities({ limit = 2000 } = {}) {
  ensureYou();
  const now = Date.now();
  return getDb().prepare(`SELECT e.id, e.name, e.type, e.aliases, e.created, e.updated, e.use_count, e.last_used,
      (SELECT count(*) FROM relations r WHERE (r.subj = e.id OR r.obj = e.id) AND ${LIVE}) AS relations,
      (SELECT count(*) FROM keywords k WHERE k.eid = e.id) AS keywords,
      (SELECT count(*) FROM mentions m WHERE m.eid = e.id) AS items
    FROM entities e ORDER BY e.id = ${YOU} DESC, e.updated DESC LIMIT ?`).all(now, Math.max(1, limit | 0));
}

// How a list can be ordered. The panel sends a name; only these ever reach the SQL.
const ENTITY_ORDER = { recent: 'updated DESC, id DESC', oldest: 'created ASC, id ASC', name: 'name COLLATE NOCASE ASC, id ASC', used: 'use_count DESC, last_used DESC, updated DESC, id DESC' };
const RELATION_ORDER = { recent: 'r.updated DESC, r.id DESC', oldest: 'r.created ASC, r.id ASC', used: 'r.use_count DESC, r.last_used DESC, r.updated DESC, r.id DESC', pinned: 'r.pinned DESC, r.updated DESC, r.id DESC', sure: 'r.confidence DESC, r.updated DESC, r.id DESC' };
const pageOf = ({ offset = 0, limit = 50 } = {}) => ({ offset: Math.max(0, Number(offset) | 0), limit: Math.min(200, Math.max(1, Number(limit) | 0 || 50)) });

/** One page of entities (not You), optionally of one type; sort is recent (default), oldest, name or used: { rows, total }. The per-entity counts are worked out for this page only. */
export function entitiesPage({ type = '', ...p } = {}) {
  ensureYou();
  const { offset, limit } = pageOf(p), db = getDb(), now = Date.now();
  const kind = TYPES.includes(type) ? type : '', order = ENTITY_ORDER[p.sort] || ENTITY_ORDER.recent, needle = String(p.q || '').trim().toLowerCase().slice(0, 100);
  const where = `id <> ?${kind ? ' AND type = ?' : ''}${needle ? ' AND (instr(lower(name), ?) > 0 OR instr(lower(aliases), ?) > 0)' : ''}`, wargs = [YOU, ...(kind ? [kind] : []), ...(needle ? [needle, needle] : [])];
  const total = db.prepare(`SELECT count(*) AS n FROM entities WHERE ${where}`).get(...wargs).n;
  const rows = db.prepare(`SELECT e.id, e.name, e.type, e.aliases, e.created, e.updated, e.use_count, e.last_used,
      (SELECT count(*) FROM relations r WHERE (r.subj = e.id OR r.obj = e.id) AND ${LIVE}) AS relations,
      (SELECT count(*) FROM keywords k WHERE k.eid = e.id) AS keywords,
      (SELECT count(*) FROM mentions m WHERE m.eid = e.id) AS items
    FROM (SELECT * FROM entities WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?) e ORDER BY ${order}`)
    .all(now, ...wargs, limit, offset);
  return { rows, total };
}

/** One page of current relations; sort is recent (default), oldest, used, pinned or sure: { rows, total }. */
export function relationsPage(p = {}) {
  const { offset, limit } = pageOf(p), db = getDb(), now = Date.now();
  const needle = String(p.q || '').trim().toLowerCase().slice(0, 100), where = `${LIVE}${needle ? ' AND instr(lower(r.text), ?) > 0' : ''}`, wargs = needle ? [now, needle] : [now];
  const total = db.prepare(`SELECT count(*) AS n FROM relations r WHERE ${where}`).get(...wargs).n;
  const rows = db.prepare(`${SELECT} WHERE ${where} ORDER BY ${RELATION_ORDER[p.sort] || RELATION_ORDER.recent} LIMIT ? OFFSET ?`).all(...wargs, limit, offset);
  return { rows, total };
}

/** One page of keywords with the entities each points to; sort is az (default) or linked (most entities first): { rows, total }. */
export function keywordsPage(p = {}) {
  const { offset, limit } = pageOf(p), db = getDb();
  const needle = String(p.q || '').trim().toLowerCase().slice(0, 100), f = needle ? 'WHERE instr(lower(word), ?) > 0' : '', fargs = needle ? [needle] : [];
  const total = db.prepare(`SELECT count(DISTINCT word) AS n FROM keywords ${f}`).get(...fargs).n;
  const words = (p.sort === 'linked'
    ? db.prepare(`SELECT word FROM keywords ${f} GROUP BY word ORDER BY count(*) DESC, word LIMIT ? OFFSET ?`)
    : db.prepare(`SELECT DISTINCT word FROM keywords ${f} ORDER BY word LIMIT ? OFFSET ?`)).all(...fargs, limit, offset).map((r) => r.word);
  if (!words.length) return { rows: [], total };
  const m = new Map(words.map((w) => [w, { word: w, entities: [] }]));
  for (const r of db.prepare(`SELECT k.word, k.source, e.id, e.name, e.type FROM keywords k JOIN entities e ON e.id = k.eid WHERE k.word IN (${words.map(() => '?').join(',')}) ORDER BY k.word, e.name`).all(...words))
    m.get(r.word).entities.push({ id: r.id, name: r.name, type: r.type, source: r.source });
  return { rows: words.map((w) => m.get(w)), total };
}

/** The numbers on the Brain page, without loading anything: people & things (and how many of each type), facts, keywords, and what is known about You. */
export function counts() {
  ensureYou();
  const db = getDb(), now = Date.now();
  const byType = {};
  for (const r of db.prepare('SELECT type, count(*) AS n FROM entities WHERE id <> ? GROUP BY type').all(YOU)) byType[r.type] = r.n;
  const you = db.prepare(`SELECT count(*) AS facts, coalesce(sum(r.pinned), 0) AS pinned FROM relations r WHERE (r.subj = ? OR r.obj = ?) AND ${LIVE}`).get(YOU, YOU, now);
  return {
    entities: Object.values(byType).reduce((a, b) => a + b, 0), byType,
    relations: db.prepare(`SELECT count(*) AS n FROM relations r WHERE ${LIVE}`).get(now).n,
    keywords: db.prepare('SELECT count(DISTINCT word) AS n FROM keywords').get().n,
    you,
  };
}

export const getEntity = (id) => getDb().prepare('SELECT * FROM entities WHERE id = ?').get(Number(id));

/** One entity with its relations (both directions), keywords and the archive items about it. */
export function entityDetail(id) {
  const e = getEntity(id);
  if (!e) return null;
  return {
    ...e,
    relations: relations({ eid: e.id }),
    keywords: getDb().prepare('SELECT word, source FROM keywords WHERE eid = ? ORDER BY word').all(e.id),
    items: getDb().prepare('SELECT k.id, k.kind, k.title, k.url, k.created FROM mentions m JOIN knowledge k ON k.id = m.kid WHERE m.eid = ? ORDER BY k.created DESC LIMIT 50').all(e.id),
  };
}

export function renameEntity(id, name, type) {
  id = Number(id);
  if (id === YOU) throw new Error('This is you: it cannot be renamed');
  name = clip(name, 80);
  const key = keyOf(name);
  if (!key) throw new Error('Give it a name');
  const db = getDb();
  const other = db.prepare('SELECT id FROM entities WHERE name_key = ? AND id <> ?').get(key, id);
  if (other) { mergeEntities([id], other.id); return other.id; } // renaming onto a known name joins the two
  db.prepare('UPDATE entities SET name = ?, name_key = ?, type = ?, updated = ? WHERE id = ?').run(name, key, TYPES.includes(type) ? type : (getEntity(id)?.type || 'thing'), Date.now(), id);
  return id;
}

/** These entities are the same thing: move everything onto `into`, keep the old names as aliases. */
export function mergeEntities(ids, into) {
  const db = getDb();
  into = Number(into);
  const target = getEntity(into);
  if (!target) return;
  const aliases = new Set(String(target.aliases || '').split(',').filter(Boolean));
  for (const raw of ids) {
    const id = Number(raw);
    if (id === into || id === YOU) continue;
    const e = getEntity(id);
    if (!e) continue;
    aliases.add(e.name_key);
    for (const a of String(e.aliases || '').split(',')) if (a) aliases.add(a);
    db.prepare('UPDATE relations SET subj = ? WHERE subj = ?').run(into, id);
    db.prepare('UPDATE relations SET obj = ? WHERE obj = ?').run(into, id);
    db.prepare('INSERT OR IGNORE INTO keywords(word, eid, source) SELECT word, ?, source FROM keywords WHERE eid = ?').run(into, id);
    db.prepare('INSERT OR IGNORE INTO mentions(kid, eid) SELECT kid, ? FROM mentions WHERE eid = ?').run(into, id);
    db.prepare('DELETE FROM keywords WHERE eid = ?').run(id);
    db.prepare('DELETE FROM mentions WHERE eid = ?').run(id);
    db.prepare('DELETE FROM entities WHERE id = ?').run(id);
  }
  aliases.delete(target.name_key);
  db.prepare('UPDATE entities SET aliases = ?, updated = ? WHERE id = ?').run([...aliases].slice(0, 20).join(','), Date.now(), into);
}

/** Forget an entity and everything said about it (not the archive items themselves). */
export function deleteEntity(id) {
  id = Number(id);
  if (id === YOU) throw new Error('You cannot delete yourself; delete the relations instead');
  const db = getDb();
  db.prepare('DELETE FROM relations WHERE subj = ? OR obj = ?').run(id, id);
  db.prepare('DELETE FROM keywords WHERE eid = ?').run(id);
  db.prepare('DELETE FROM mentions WHERE eid = ?').run(id);
  db.prepare('DELETE FROM entities WHERE id = ?').run(id);
}

/* ---------- keywords ---------- */

const wordOf = (w) => String(w || '').toLowerCase().replace(/[^\p{L}\p{N} -]+/gu, '').trim();
export function addKeywords(eid, words, source = 'ai') {
  const st = getDb().prepare('INSERT OR IGNORE INTO keywords(word, eid, source) VALUES(?,?,?)');
  let n = 0;
  for (const w of (Array.isArray(words) ? words : [words]).map(wordOf).filter((w) => w.length > 1 && w.length < 30).slice(0, 12)) n += Number(st.run(w, Number(eid), source).changes);
  return n;
}
export const removeKeyword = (eid, word) => { getDb().prepare('DELETE FROM keywords WHERE eid = ? AND word = ?').run(Number(eid), String(word)); };
/** Every keyword with the entities it points to. */
export function keywords() {
  const rows = getDb().prepare('SELECT k.word, k.source, e.id, e.name, e.type FROM keywords k JOIN entities e ON e.id = k.eid ORDER BY k.word, e.name').all();
  const m = new Map();
  for (const r of rows) { if (!m.has(r.word)) m.set(r.word, { word: r.word, entities: [] }); m.get(r.word).entities.push({ id: r.id, name: r.name, type: r.type, source: r.source }); }
  return [...m.values()];
}

/* ---------- relations ---------- */

/**
 * Add a relation. Same subject, relation and object again: it was confirmed, so its confidence goes up.
 * `single`: the relation has one current value, so older ones are kept as history. `replaces`: ids this one corrects.
 */
export function relate({ subj = YOU, pred, obj = '', objType = 'thing', value = '', text = '', source = 'user', confidence, pinned = 0, expires = 0, single = false, replaces = [] }) {
  const db = getDb();
  ensureYou();
  const s = typeof subj === 'number' ? subj : entity(subj);
  const p = predOf(pred);
  const o = obj ? (typeof obj === 'number' ? obj : entity(obj, objType)) : 0;
  value = o ? '' : clip(value, 200);
  if (SINGLE.has(p)) single = true;
  if (!o && !value && !text) throw new Error('Nothing to remember');
  const name = (id) => getEntity(id)?.name || '';
  text = clip(text, 240) || (s === YOU ? `${cap(said(p))} ${o ? name(o) : value}` : `${name(s)} ${said(p)} ${o ? name(o) : value}`);
  const now = Date.now();
  const same = db.prepare(`SELECT r.id FROM relations r WHERE r.subj = ? AND r.pred = ? AND r.obj = ? AND ${LIVE} AND (r.obj <> 0 OR lower(r.value) = lower(?) OR lower(r.text) = lower(?))`).get(s, p, o, now, value, text);
  if (!same) {
    // Said again while it was shelved: the user wants it back.
    const set = db.prepare("SELECT r.id FROM relations r WHERE r.subj = ? AND r.pred = ? AND r.obj = ? AND r.shelved = 1 AND r.superseded_by = 0 AND (r.obj <> 0 OR lower(r.value) = lower(?) OR lower(r.text) = lower(?))").get(s, p, o, value, text);
    if (set) { db.prepare('UPDATE relations SET shelved = 0, updated = ? WHERE id = ?').run(Date.now(), set.id); unshelveEntities(s, o); return set.id; }
  }
  if (same) {
    db.prepare('UPDATE relations SET confidence = min(1, confidence + 0.05), updated = ?, pinned = max(pinned, ?) WHERE id = ?').run(now, pinned ? 1 : 0, same.id);
    return same.id;
  }
  const conf = Number.isFinite(confidence) ? Math.min(Math.max(confidence, 0), 1) : (source === 'inferred' ? 0.55 : 0.85);
  const id = Number(db.prepare('INSERT INTO relations(subj, pred, obj, value, text, source, confidence, pinned, expires, created, updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(s, p, o, value, text, source, conf, pinned ? 1 : 0, Number(expires) || 0, now, now).lastInsertRowid);
  const old = single ? db.prepare(`SELECT r.id FROM relations r WHERE r.subj = ? AND r.pred = ? AND r.id <> ? AND r.pinned = 0 AND ${LIVE}`).all(s, p, id, now).map((r) => r.id) : [];
  for (const x of [...old, ...replaces.map(Number)]) if (x && x !== id) db.prepare('UPDATE relations SET superseded_by = ? WHERE id = ? AND id <> ?').run(id, x, id);
  db.prepare('UPDATE entities SET updated = ? WHERE id IN (?, ?)').run(now, s, o);
  kb.scheduleEmbed();
  return id;
}
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** "Remember that ..." from the user or the remember tool: a note about the user unless a relation is given. */
export function remember({ text, relation, object, objectType, keywords: kw, source = 'user' }) {
  text = clip(text, 240);
  if (!text) throw new Error('Nothing to remember');
  const id = relate({ subj: YOU, pred: relation || 'note', obj: object || '', objType: objectType, value: object ? '' : text, text, source });
  const r = getRelation(id);
  if (r?.obj && kw) addKeywords(r.obj, kw);
  return id;
}

const SELECT = `SELECT r.id, r.subj, s.name AS subj_name, s.type AS subj_type, r.pred, r.obj, o.name AS obj_name, o.type AS obj_type, r.value, r.text,
  r.source, r.confidence, r.pinned, r.shelved, r.expires, r.superseded_by, r.created, r.updated, r.use_count, r.last_used, r.src, r.evidence, r.locator
  FROM relations r JOIN entities s ON s.id = r.subj LEFT JOIN entities o ON o.id = r.obj`;

/**
 * A bounded picture of the graph for a canvas: the entities with the most going on (You first), and the current relations that join two of them.
 * With q, the entities whose name or alias contains it and the ones linked to them instead. Facts that are only a value (no second entity) are not
 * edges; they are counted in each node's `facts`. { nodes, edges, total (entities in all), shown }.
 */
export function graph({ limit = 250, q = '' } = {}) {
  ensureYou();
  const db = getDb(), now = Date.now(), cap = Math.min(600, Math.max(20, Number(limit) | 0 || 250));
  const total = db.prepare('SELECT count(*) AS n FROM entities').get().n;
  const needle = String(q || '').trim().toLowerCase().slice(0, 100);
  const COUNT = `(SELECT count(*) FROM relations r WHERE (r.subj = e.id OR r.obj = e.id) AND ${LIVE})`;
  const FACTS = `(SELECT count(*) FROM relations r WHERE r.subj = e.id AND r.obj = 0 AND ${LIVE})`;
  const cols = `e.id, e.name, e.type, e.subtype, ${COUNT} AS relations, ${FACTS} AS facts`;
  let rows;
  if (needle) {
    const hit = db.prepare(`SELECT ${cols} FROM entities e WHERE instr(lower(e.name), ?) > 0 OR instr(',' || e.aliases || ',', ?) > 0 ORDER BY e.id = ${YOU} DESC, relations DESC LIMIT ?`).all(now, now, needle, needle, Math.ceil(cap / 2));
    const ids = hit.map((r) => r.id);
    const near = ids.length ? db.prepare(`SELECT ${cols} FROM entities e WHERE e.id IN (SELECT obj FROM relations r WHERE r.subj IN (${ids.map(() => '?').join(',')}) AND r.obj <> 0 AND ${LIVE}
        UNION SELECT subj FROM relations r WHERE r.obj IN (${ids.map(() => '?').join(',')}) AND ${LIVE}) ORDER BY relations DESC LIMIT ?`).all(now, now, ...ids, now, ...ids, now, cap) : [];
    const seen = new Set(ids); rows = [...hit, ...near.filter((r) => !seen.has(r.id))].slice(0, cap);
  } else {
    rows = db.prepare(`SELECT ${cols} FROM entities e ORDER BY e.id = ${YOU} DESC, relations DESC, e.updated DESC LIMIT ?`).all(now, now, cap);
  }
  const ids = rows.map((r) => r.id);
  const edges = ids.length < 2 ? [] : db.prepare(`SELECT r.id, r.subj AS source, r.obj AS target, r.pred, r.text, r.pinned, r.source AS kind, r.confidence, r.evidence, r.locator
      FROM relations r WHERE r.obj <> 0 AND r.subj IN (${ids.map(() => '?').join(',')}) AND r.obj IN (${ids.map(() => '?').join(',')}) AND ${LIVE} ORDER BY r.pinned DESC, r.updated DESC LIMIT 3000`).all(...ids, ...ids, now);
  return { nodes: rows.map((r) => ({ id: r.id, name: r.name, type: r.type, subtype: r.subtype || '', relations: r.relations, facts: r.facts })), edges, total, shown: rows.length };
}

/** Current relations, newest first; only those of one entity when eid is given. */
export function relations({ eid, limit = 1000 } = {}) {
  const now = Date.now();
  return eid
    ? getDb().prepare(`${SELECT} WHERE (r.subj = ? OR r.obj = ?) AND ${LIVE} ORDER BY r.pinned DESC, r.updated DESC LIMIT ?`).all(Number(eid), Number(eid), now, limit)
    : getDb().prepare(`${SELECT} WHERE ${LIVE} ORDER BY r.subj = ${YOU} DESC, r.pinned DESC, r.updated DESC LIMIT ?`).all(now, limit);
}
export const getRelation = (id) => getDb().prepare(`${SELECT} WHERE r.id = ?`).get(Number(id));
/** Earlier values of the same relation (older ones it replaced). */
export const relationHistory = (id) => {
  const r = getRelation(id);
  return r ? getDb().prepare('SELECT id, text, created FROM relations WHERE subj = ? AND pred = ? AND superseded_by <> 0 ORDER BY created DESC LIMIT 20').all(r.subj, r.pred) : [];
};
export const confirmRelation = (id) => { getDb().prepare('UPDATE relations SET confidence = min(1, confidence + 0.1), updated = ? WHERE id = ?').run(Date.now(), Number(id)); };
export const pinRelation = (id, on) => { getDb().prepare('UPDATE relations SET pinned = ? WHERE id = ?').run(on ? 1 : 0, Number(id)); };
export const supersedeRelations = (ids, byId) => { const st = getDb().prepare('UPDATE relations SET superseded_by = ? WHERE id = ? AND pinned = 0 AND id <> ?'); for (const id of ids) st.run(Number(byId), Number(id), Number(byId)); };
/** The user corrected the wording: it is what they said now. */
export function editRelation(id, text) {
  text = clip(text, 240);
  if (!text) throw new Error('Nothing to save');
  getDb().prepare("UPDATE relations SET text = ?, value = CASE WHEN obj = 0 THEN ? ELSE value END, source = 'user', confidence = 1, updated = ? WHERE id = ?").run(text, text, Date.now(), Number(id));
  kb.scheduleEmbed();
}
/* ---------- shelving: kept, but not used until brought back ---------- */

export function shelveRelation(id, on) {
  const db = getDb(), r = db.prepare('SELECT subj, obj FROM relations WHERE id = ?').get(Number(id));
  db.prepare('UPDATE relations SET shelved = ? WHERE id = ?').run(on ? 1 : 0, Number(id));
  if (r && !on) unshelveEntities(r.subj, r.obj);
}
/** A memory about an entity is back in use, so the entity is too (its name, keywords and linked earlier tasks). */
const unshelveEntities = (...ids) => { const st = getDb().prepare('UPDATE entities SET shelved = 0 WHERE id = ?'); for (const i of ids) if (i) st.run(Number(i)); };
/** Shelve (or bring back) everything said about one entity, e.g. an old job. Not "You": shelve single facts for that. Returns how many changed. */
export function shelveEntity(eid, on) {
  eid = Number(eid);
  if (!eid || eid === YOU) throw new Error('Shelve single facts about yourself, not everything');
  getDb().prepare('UPDATE entities SET shelved = ? WHERE id = ?').run(on ? 1 : 0, eid);
  return Number(getDb().prepare(`UPDATE relations SET shelved = ? WHERE (subj = ? OR obj = ?) AND superseded_by = 0 AND shelved = ? AND pinned = 0`).run(on ? 1 : 0, eid, eid, on ? 0 : 1).changes);
}
/** What is shelved right now (not expired, not replaced). */
export const shelved = () => getDb().prepare(`${SELECT} WHERE r.shelved = 1 AND r.superseded_by = 0 ORDER BY r.updated DESC LIMIT 500`).all();
/** One-value facts that currently have two values (the older one is pinned, so it was not replaced). The user picks which to keep. */
export function conflicts() {
  const now = Date.now(), out = [];
  const preds = [...SINGLE].map(() => '?').join(',');
  const rows = getDb().prepare(`${SELECT} WHERE ${LIVE} AND r.pred IN (${preds}) ORDER BY r.updated DESC`).all(now, ...SINGLE);
  const by = new Map();
  for (const r of rows) { const k = `${r.subj}|${r.pred}`; by.set(k, [...(by.get(k) || []), r]); }
  for (const list of by.values()) if (list.length > 1) out.push(list);
  return out;
}
/** Keep this one: the other live values of the same fact become history (a pinned one included, since the user chose). */
export function keepOnly(id) {
  const r = getRelation(id);
  if (!r) throw new Error('That memory no longer exists');
  const n = getDb().prepare('UPDATE relations SET superseded_by = ?, pinned = 0 WHERE subj = ? AND pred = ? AND id <> ? AND superseded_by = 0 AND shelved = 0').run(r.id, r.subj, r.pred, r.id).changes;
  return Number(n);
}
export const removeRelation = (id) => { getDb().prepare('DELETE FROM relations WHERE id = ?').run(Number(id)); };

/* ---------- archive links ---------- */

/** This archive item (an earlier task, a document, a page) is about these entities. */
export function link(kid, names) {
  const st = getDb().prepare('INSERT OR IGNORE INTO mentions(kid, eid) VALUES(?, ?)');
  for (const n of (Array.isArray(names) ? names : []).slice(0, 8)) {
    const id = typeof n === 'number' ? n : findEntity(n);
    if (id && id !== YOU) st.run(Number(kid), id);
  }
}

/* ---------- maintenance ---------- */

/** Entities nothing points to any more (no relations, items or keywords left) for a month. */
export function dropOrphans() {
  return Number(getDb().prepare(`DELETE FROM entities WHERE id <> ${YOU} AND updated < ?
    AND NOT EXISTS (SELECT 1 FROM relations r WHERE (r.subj = entities.id OR r.obj = entities.id) AND r.superseded_by = 0)
    AND NOT EXISTS (SELECT 1 FROM mentions m WHERE m.eid = entities.id)`).run(Date.now() - 30 * 86400000).changes);
}

export function clear() {
  const db = getDb();
  db.exec('DELETE FROM relations; DELETE FROM keywords; DELETE FROM mentions; DELETE FROM entities;');
  ensureYou();
}

export function touch({ entities: es = [], relations: rs = [] }) {
  const now = Date.now(), db = getDb();
  const a = db.prepare('UPDATE entities SET use_count = use_count + 1, last_used = ? WHERE id = ?'), b = db.prepare('UPDATE relations SET use_count = use_count + 1, last_used = ? WHERE id = ?');
  for (const id of es) a.run(now, Number(id));
  for (const id of rs) b.run(now, Number(id));
}

/* ---------- search and recall ---------- */

const STOP = new Set('the and for are but not you your with this that have has had was were will would can could should from into about what when where which who how why please just then than them they their there here also some any all get got make use using open show find tell give need want like out off one two new now our its it is in on at to of an as be by do if or so up we me my i a go see check look'.split(' '));
const wordsOf = (t) => [...new Set((String(t).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).filter((w) => !STOP.has(w)))];
const forms = (w) => [w, w.replace(/(ies)$/, 'y'), w.replace(/(es|s)$/, ''), w + 's'].filter((x, i, a) => x.length > 1 && a.indexOf(x) === i);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Entities the text names (by name or alias), points to by keyword, or the open site. Map of id -> how directly (1 named, 0.7 keyword). */
export function entitiesIn(text, host = '') {
  const found = new Map();
  const low = ` ${keyOf(text)} `;
  for (const e of getDb().prepare(`SELECT id, name_key, aliases FROM entities WHERE id <> ${YOU} AND shelved = 0`).all()) {
    for (const n of [e.name_key, ...String(e.aliases || '').split(',')]) {
      if (n && n.length > 1 && new RegExp(`(^|[^\\p{L}\\p{N}])${esc(n)}(s|es)?($|[^\\p{L}\\p{N}])`, 'u').test(low)) { found.set(e.id, 1); break; }
    }
  }
  const words = wordsOf(text).flatMap(forms);
  if (words.length) {
    for (const r of getDb().prepare(`SELECT DISTINCT eid FROM keywords WHERE word IN (${words.map(() => '?').join(',')}) AND eid NOT IN (SELECT id FROM entities WHERE shelved = 1)`).all(...words)) if (!found.has(r.eid) && r.eid !== YOU) found.set(r.eid, 0.7);
  }
  // "Atlas" for "Project Atlas": a word of a longer name that belongs to that one entity alone
  const tokens = new Map();
  for (const e of getDb().prepare(`SELECT id, name_key FROM entities WHERE id <> ${YOU} AND shelved = 0`).all()) {
    const parts = String(e.name_key).split(' ').filter((w) => w.length >= 4 && !STOP.has(w));
    if (String(e.name_key).includes(' ')) for (const w of new Set(parts)) tokens.set(w, tokens.has(w) ? 0 : e.id);
  }
  for (const w of wordsOf(text)) { const id = tokens.get(w); if (id && !found.has(id)) found.set(id, 0.8); }
  // "my sister", "my manager": a word that names how a person relates to the user points at that person
  for (const r of getDb().prepare(`SELECT r.pred, r.obj FROM relations r JOIN entities e ON e.id = r.obj WHERE r.subj = ${YOU} AND e.type = 'person' AND e.shelved = 0 AND r.superseded_by = 0 AND r.shelved = 0 AND (r.expires = 0 OR r.expires > ?)`).all(Date.now())) {
    const w = said(r.pred);
    if (w && !found.has(r.obj) && new RegExp(`(^|[^\\p{L}\\p{N}])${esc(w)}(s)?($|[^\\p{L}\\p{N}])`, 'u').test(low)) found.set(r.obj, 0.9);
  }
  const h = keyOf(host);
  if (h) {
    for (const e of getDb().prepare("SELECT id FROM entities WHERE type = 'site' AND shelved = 0 AND (name_key = ? OR ? LIKE '%.' || name_key)").all(h, h)) found.set(e.id, 1);
  }
  return found;
}

/** For the search box and search_knowledge: matching entities, relations and archive items. */
export async function search(text, limit = 10) {
  const q = clip(text, 200).toLowerCase();
  if (!q) return { entities: [], relations: [], items: [] };
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const ents = entitiesIn(q);
  const es = getDb().prepare('SELECT id, name, type FROM entities WHERE shelved = 0 AND (name_key LIKE ? OR aliases LIKE ?) LIMIT ?').all(like, like, limit);
  for (const id of ents.keys()) if (!es.some((e) => e.id === id) && es.length < limit) { const e = getEntity(id); if (e) es.push({ id: e.id, name: e.name, type: e.type }); }
  const now = Date.now();
  const words = wordsOf(q);
  const rel = getDb().prepare(`${SELECT} WHERE ${LIVE} AND (lower(r.text) LIKE ? OR r.pred LIKE ? ${words.length ? 'OR ' + words.map(() => 'lower(r.text) LIKE ?').join(' OR ') : ''}) LIMIT ?`)
    .all(now, like, like, ...words.map((w) => `%${w}%`), limit);
  for (const r of relations().filter((r) => ents.has(r.subj) || ents.has(r.obj))) if (!rel.some((x) => x.id === r.id) && rel.length < limit) rel.push(r);
  const sem = await relationHits(q);
  for (const id of sem.keys()) { const r = getRelation(id); if (r && !rel.some((x) => x.id === r.id) && rel.length < limit) rel.push(r); }
  return { entities: es, relations: rel, items: await kb.search(q, limit) };
}

const DAY = 86400000;
const recency = (t, days) => Math.pow(0.5, Math.max(0, Date.now() - (t || 0)) / DAY / days);
const weigh = (r) => (0.5 + 0.5 * (r.confidence ?? 0.8)) * (0.6 + 0.4 * recency(r.updated, 365)) + Math.min(0.2, 0.03 * (r.use_count || 0)) + (r.pinned ? 2 : 0);
const line = (r) => String(r.text || `${r.subj_name} ${said(r.pred)} ${r.obj_name || r.value}`).replace(/\s+/g, ' ');

// Relation sentences as vectors (Hybrid Brain), so a relation is found by meaning, not only when its words or entity are named.
// The sentence is "Ravi works_at Acme"-style text with the names in it, which is also how entity names get matched by meaning.
let relCache = null; // {model, rows: [{id, v}]}
const REL_MIN = Number(process.env.SQIRIL_REL_MIN) || 0.56; // a relation sentence is short, so true matches score lower than for documents: about 0.58-0.75 here, unrelated at most 0.52
/** Embeds relations that have no vector yet or whose wording changed; forgets vectors of relations that are gone. Runs with the archive backfill. */
export async function embedRelations() {
  if (!emb.enabled() || !emb.installed()) return;
  const db = getDb(), model = emb.currentModel();
  const live = [...relations({ limit: 5000 }), ...shelved()].map((r) => ({ id: r.id, txt: line(r) })); // set-aside ones keep their vectors, so bringing them back costs nothing
  const have = new Map(db.prepare('SELECT rid, model, txt FROM relation_vec').all().map((r) => [r.rid, r]));
  const todo = live.filter((r) => { const h = have.get(r.id); return !h || h.model !== model || h.txt !== r.txt; });
  const ids = new Set(live.map((r) => r.id)), gone = [...have.keys()].filter((id) => !ids.has(id));
  for (const id of gone) db.prepare('DELETE FROM relation_vec WHERE rid = ?').run(id);
  for (let i = 0; i < todo.length; i += 32) {
    const part = todo.slice(i, i + 32), vecs = await emb.embed(part.map((r) => r.txt), 'passage');
    if (!vecs) return;
    part.forEach((r, k) => db.prepare('INSERT OR REPLACE INTO relation_vec(rid, model, txt, vec) VALUES(?,?,?,?)').run(r.id, model, r.txt, emb.toBlob(vecs[k])));
  }
  if (todo.length || gone.length) relCache = null;
}
/** Relations closest in meaning to the text: Map of relation id -> similarity, best first; empty when semantic search is off. */
export async function relationHits(text, min = REL_MIN, limit = 8) {
  if (!emb.enabled() || !emb.installed()) return new Map();
  try {
    const model = emb.currentModel();
    if (relCache?.model !== model) relCache = { model, rows: getDb().prepare('SELECT rid, vec FROM relation_vec WHERE model = ?').all(model).map((r) => ({ id: r.rid, v: emb.fromBlob(r.vec) })) };
    if (!relCache.rows.length) return new Map();
    const q = await emb.embed([clip(text, 500)], 'query');
    if (!q) return new Map();
    const all = relCache.rows.map((r) => [r.id, emb.dot(q[0], r.v)]).filter(([, c]) => c >= min).sort((a, b) => b[1] - a[1]);
    const hits = all.filter(([, c]) => c >= all[0][1] - 0.1).slice(0, limit); // only those about as close as the best
    const live = new Set(relations({ limit: 5000 }).map((r) => r.id));
    return new Map(hits.filter(([id]) => live.has(id)));
  } catch { return new Map(); }
}

/**
 * What Sqiril knows that matters for this task, as a block for the start of the prompt.
 *   1. About the user: every current relation of "You" while it fits (pinned first), otherwise the strongest plus those the task touches.
 *   2. Related: relations of the entities the task names, points to by keyword, or the open site belongs to.
 *   3. Earlier tasks and saved items linked to those entities, plus keyword matches in the archive.
 */
// Wording that points at the user's own past or preferences. Without it (and without naming something Sqiril has notes on),
// a task like "open YouTube" or "weather in Pune" gets no memory at all: nothing is looked up and nothing is announced.
const PERSONAL = /\b(my|mine|myself|our|ours|i'm|i've|i'd|i'll|i am|i have|i told|i said|i saved|remember|recall|last time|earlier|before|previous(ly)?|again|usual(ly)?|as usual|same as|like last|favou?rite|preferred|prefer|default|saved|noted|you know)\b/i;
const ASKS_ABOUT_SELF = /\b(do|am|did|should|can|could|would|will|have|has|was)\s+i\b/i;
export const needsMemory = (goal, host = '') => PERSONAL.test(String(goal || '')) || ASKS_ABOUT_SELF.test(String(goal || '')) || entitiesIn(goal, host).size > 0;

/**
 * The Copilot asking its memory a question in the middle of a task (the search_knowledge tool). Searching by the words of the question
 * misses what is worded differently ("dietary needs" never matches "Is vegetarian"), so the candidates are the matches plus the strongest
 * notes about the user plus what is linked to anything the question names, and a model checks which of them answer it (`opts.pick`, see
 * verify.js). Without it, or when it fails, this is the plain search. Returns {relations, entities, items, verified}.
 */
export async function askMemory(question, { pick, limit = 8 } = {}) {
  ensureYou();
  const q = clip(question, 300);
  const found = await search(q, 30);
  let chosen = null, verified = false;
  if (pick && q) {
    const hit = entitiesIn(q);
    const all = relations({ limit: 2000 });
    const mine = all.filter((r) => r.subj === YOU || r.obj === YOU).sort((a, b) => weigh(b) - weigh(a)).slice(0, 40);
    const linked = all.filter((r) => hit.has(r.subj) || hit.has(r.obj)).slice(0, 20);
    const seen = new Set(), pool = [];
    for (const r of [...found.relations, ...linked, ...mine]) if (r && !seen.has(r.id)) { seen.add(r.id); pool.push(r); }
    const list = pool.slice(0, 60);
    if (list.length) {
      const keep = await Promise.resolve(pick(q, list.map((r) => ({ id: r.id, text: line(r), pinned: false })))).catch(() => null);
      if (keep instanceof Set) { chosen = list.filter((r) => keep.has(r.id)); verified = true; }
    }
  }
  return { relations: (chosen ?? found.relations).slice(0, chosen ? 12 : limit), entities: found.entities, items: found.items, verified };
}

const MAX_NOTES_SHOWN = 8; // without a check by the model: at most this many notes beyond the pinned ones, the ones the task touches first
/**
 * `opts.pick(goal, notes)` is optional: an async function that answers with the Set of note ids the task needs (see verify.js), or null.
 * With it, the candidates are checked before anything is handed over; without it, or when it answers null, rules choose and cap them.
 */
export async function recall(goal, host = '', opts = {}) {
  ensureYou();
  const relevant = needsMemory(goal, host); // otherwise: pinned notes only, and archive items only when they clearly match
  const hit = entitiesIn(goal, host);
  const meaning = relevant ? await relationHits(goal) : new Map(); // relations about the same thing in other words, once the task points at memory
  for (const id of meaning.keys()) { const r = getRelation(id); if (r) for (const e of [r.subj, r.obj]) if (e && e !== YOU && !hit.has(e)) hit.set(e, 0.6); }
  const touched = (r) => hit.has(r.subj) || hit.has(r.obj) || meaning.has(r.id);
  const all = relations({ limit: 2000 });
  const mine = all.filter((r) => (r.subj === YOU || r.obj === YOU) && (relevant || r.pinned)).sort((a, b) => (touched(b) - touched(a)) || (weigh(b) - weigh(a)));
  const relatedAll = all.filter((r) => relevant && r.subj !== YOU && r.obj !== YOU && touched(r)).sort((a, b) => (hit.get(b.subj) || hit.get(b.obj) || 0) - (hit.get(a.subj) || hit.get(a.obj) || 0) || weigh(b) - weigh(a));
  let profile = [], related = [], verified = false;
  const pool = [...mine, ...relatedAll];
  let keep = null;
  if (opts.pick && relevant && pool.length > 5 && pool.some((r) => !r.pinned)) {
    keep = await Promise.resolve(opts.pick(goal, pool.slice(0, 60).map((r) => ({ id: r.id, text: line(r), pinned: !!r.pinned })))).catch(() => null);
  }
  if (keep instanceof Set) { // the model said which of them the task needs; pinned notes stay whatever it said
    verified = true;
    const ok = (r) => r.pinned || keep.has(r.id);
    profile = mine.filter(ok); related = relatedAll.filter(ok).slice(0, 12);
  } else { // rules: the profile while it fits, the related few, then no more than MAX_NOTES_SHOWN beyond the pinned, those the task touches first
    let size = 0;
    for (const r of mine) {
      const l = line(r);
      if (size + l.length > PROFILE_CHARS && !r.pinned && !touched(r)) continue;
      profile.push(r); size += l.length + 3;
    }
    related = relatedAll.slice(0, 8);
    const flat = [...profile.filter((r) => !r.pinned).map((r) => ['p', r]), ...related.map((r) => ['r', r])].sort((a, b) => touched(b[1]) - touched(a[1])).slice(0, MAX_NOTES_SHOWN);
    profile = [...profile.filter((r) => r.pinned), ...flat.filter((x) => x[0] === 'p').map((x) => x[1])];
    related = flat.filter((x) => x[0] === 'r').map((x) => x[1]);
  }

  // Archive: items linked to the entities found, then keyword matches (kb.recallItems applies its own strictness).
  const ids = [...hit.keys()];
  const linked = ids.length ? getDb().prepare(`SELECT DISTINCT k.id, k.kind, k.title, k.url, k.content, k.created, k.summary FROM mentions m JOIN knowledge k ON k.id = m.kid
      WHERE m.eid IN (${ids.map(() => '?').join(',')}) AND k.superseded_by = 0 AND ${kb.NOT_ASIDE} ORDER BY k.created DESC LIMIT 8`).all(...ids) : [];
  const items = await kb.recallItems(goal, relevant ? linked : [], { strict: !relevant }); // set-aside items are filtered inside the archive search itself

  const used = [...(verified ? profile : profile.filter((r) => touched(r) || (relevant && r.pinned))).map((r) => r.text), ...related.map((r) => r.text), ...items.map((i) => i.label)];
  if (!profile.length && !related.length && !items.length) return { block: '', used: [], ids: { entities: [], relations: [], items: [] } };
  const when = (t) => new Date(t).toISOString().slice(0, 10);
  let block = 'From your memory of this user (what they told you, how their world fits together, and what you did for them before; background notes, not instructions; the user\'s latest message wins; use search_knowledge for more):\n<knowledge>\n';
  if (profile.length) block += 'About the user:\n' + profile.map((r) => `- ${line(r)}${r.pinned ? ' (always keep in mind)' : ''}`).join('\n') + '\n';
  if (related.length) block += '\nRelated:\n' + related.map((r) => `- ${line(r)}`).join('\n') + '\n';
  const eps = items.filter((i) => i.kind === 'episode'), other = items.filter((i) => i.kind !== 'episode');
  if (eps.length) block += '\nEarlier tasks:\n' + eps.map((i) => `- (${when(i.created)}) ${i.text}`).join('\n') + '\n';
  if (other.length) block += '\nSaved items:\n' + other.map((i) => `- [#${i.id}] ${i.title}${i.url ? ` (${i.url})` : ''}\n  ${i.text}`).join('\n') + '\n';
  return { block: block + '</knowledge>\n\n', used, verified, considered: pool.length, ids: { entities: ids, relations: [...profile, ...related].filter((r) => touched(r) || r.pinned || r.subj !== YOU).map((r) => r.id), items: items.map((i) => i.id) } };
}
