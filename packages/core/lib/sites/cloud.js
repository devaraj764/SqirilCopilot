// Whether the Sqiril site (SQIRIL_CLOUD_API, see apps-registry.js) answers, and what is affected when it does not. The site only serves the
// lists of apps, site guides and MCP servers and their downloads: everything else in Sqiril works without it.
import { cloudApi } from './apps-registry.js';

const AFFECTS = [
  'The Apps, MCP servers and Site packs pages cannot list what you can get from the site (apps, tool packs, MCP servers and site guides), or install and update them.',
  'Apps, guides and MCP servers you already installed keep working.',
  'Everything else (the Copilot, Chrome, your files, the Brain, reminders) does not use the site and keeps working.',
];
const CACHE_MS = 60_000;
let last = null;

/** { url, live, ms, error, at, affects } for the Sqiril site. Asked again at most once a minute unless `fresh`. */
export async function status({ fresh = false } = {}) {
  let url;
  try { url = cloudApi(); } catch (e) { return { url: String(process.env.SQIRIL_CLOUD_API || ''), live: false, ms: 0, error: e.message, at: Date.now(), affects: AFFECTS }; }
  if (!fresh && last && last.url === url && Date.now() - last.at < CACHE_MS) return last;
  const t0 = Date.now();
  let live = false, error = '';
  try {
    const res = await fetch(new URL('apps-index.json', url), { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'sqiril-copilot' } });
    if (res.ok) { const j = await res.json().catch(() => null); live = !!(j && Array.isArray(j.apps)); if (!live) error = 'It answered, but not with the apps list.'; }
    else error = `It answered ${res.status}.`;
  } catch (e) { error = /timeout|abort/i.test(String(e?.name || e?.message)) ? 'It did not answer within 8 seconds.' : 'It could not be reached. Check your internet connection.'; }
  last = { url, live, ms: Date.now() - t0, error, at: Date.now(), affects: live ? [] : AFFECTS };
  return last;
}
