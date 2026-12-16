// Move your data by file: export the Brain (saved pages and notes, the memory graph) to JSON and import it on another computer.
import { getDb } from '../base/db.js';
import * as kb from './knowledge.js';
import * as mem from './memory.js';
import { addTip } from '../sites/site-packs.js';

export function exportAll() {
  return {
    sqiril: 1, exported: new Date().toISOString(),
    knowledge: getDb().prepare('SELECT kind, title, url, content, source FROM knowledge WHERE superseded_by = 0 ORDER BY id').all(),
    // The memory graph by name (ids differ on the other computer).
    entities: mem.entities({ limit: 1e6 }).filter((e) => e.id !== mem.YOU).map((e) => ({ name: e.name, type: e.type, aliases: e.aliases, keywords: getDb().prepare('SELECT word FROM keywords WHERE eid = ?').all(e.id).map((k) => k.word) })),
    relations: mem.relations({ limit: 1e6 }).map((r) => ({ subject: r.subj_name, subjectType: r.subj_type, relation: r.pred, object: r.obj_name || '', objectType: r.obj_type || '', value: r.value, text: r.text, source: r.source, confidence: r.confidence, pinned: r.pinned, expires: r.expires })),
  };
}
export function importAll(d) {
  if (!d || (d.sqiril !== 1 && d.navi !== 1)) throw new Error('This is not a Sqiril export file');
  let k = 0;
  for (const r of Array.isArray(d.knowledge) ? d.knowledge.slice(0, 20000) : []) {
    try {
      if (typeof r?.content !== 'string') continue;
      if (r.kind === 'skill') addTip(String(r.url || r.title), r.content);
      else if (r.kind === 'fact' || r.kind === 'note') mem.relate({ pred: r.attr || 'note', value: r.content, text: r.content, source: r.source || 'user', confidence: r.confidence, pinned: r.pinned, expires: r.expires || 0 });
      else kb.add({ kind: r.kind, title: r.title, url: r.url || '', content: r.content, source: r.source });
      k++;
    } catch { /* skip bad rows */ }
  }
  for (const e of Array.isArray(d.entities) ? d.entities.slice(0, 5000) : []) {
    try { const id = mem.entity(e.name, e.type); mem.addKeywords(id, e.keywords || []); k++; } catch { /* skip bad rows */ }
  }
  for (const r of Array.isArray(d.relations) ? d.relations.slice(0, 20000) : []) {
    try {
      const subj = r.subject && r.subject !== 'You' ? mem.entity(r.subject, r.subjectType) : mem.YOU;
      mem.relate({ subj, pred: r.relation, obj: r.object || '', objType: r.objectType, value: r.value || '', text: r.text || '', source: r.source || 'user', confidence: r.confidence, pinned: r.pinned, expires: r.expires || 0 });
      k++;
    } catch { /* skip bad rows */ }
  }
  return { knowledge: k };
}
