// Maps made from a site's guide: every operation of GUIDE.md that has no map yet gets one, written from its steps (map-from-guide.js), so the task can be done by code.
// A map that already exists (one the user wrote, one a run learned, one made before) is never touched. Nothing here runs anything: the map is checked the first time it runs,
// where the runner asks the AI about a name it cannot find and keeps what the AI found.
import * as packs from './site-packs.js';
import * as store from './map-store.js';
import { mapFromOperation } from './map-from-guide.js';

/** host: the site's address ('shop.example.com'). only: one operation id. Returns [{ name, id, how: 'made' | 'kept' | 'none', why? }]. */
export function mapsFromGuide(host, { only = '' } = {}) {
  const url = `https://${host}/`, out = [];
  for (const op of packs.operationInputs(url)) {
    if (only && op.id !== only) continue;
    if (store.loadMap({ host, name: op.id })) { out.push({ name: op.name, id: op.id, how: 'kept' }); continue; }
    const r = mapFromOperation({ host, operation: op, origin: `https://${host}` });
    if (!r.ok) { out.push({ name: op.name, id: op.id, how: 'none', why: r.why }); continue; }
    try { store.saveMap({ host, map: r.map, source: 'generated' }); out.push({ name: op.name, id: op.id, how: 'made', ...(r.left.length ? { left: r.left } : {}) }); }
    catch (e) { out.push({ name: op.name, id: op.id, how: 'none', why: String(e.message || e).slice(0, 200) }); }
  }
  return out;
}

/** One line for a person about what mapsFromGuide did. */
export function describeMaps(rows) {
  const made = rows.filter((r) => r.how === 'made'), none = rows.filter((r) => r.how === 'none');
  const parts = [];
  if (made.length) parts.push(`made ${made.length === 1 ? 'a map' : `${made.length} maps`} from the guide (${made.map((r) => r.name).join(', ')}): found by name at first, checked the first time ${made.length === 1 ? 'it runs' : 'they run'}`);
  if (none.length) parts.push(`no map for ${none.map((r) => `"${r.name}": ${r.why}`).join('; ')}`);
  return parts.join('. ');
}
