// A site's own favicon for its pack: fetched once from the site (no cookies), kept in <userData>/favicons/<host>.json as a data URL.
// A miss is remembered for a week so an unreachable site is not asked again on every page load.
import { app } from '../base/app-shim.js';
import fs from 'node:fs';
import path from 'node:path';

const MAX = 100 * 1024, MISS_MS = 7 * 24 * 3600 * 1000, TIMEOUT = 5000;
const dir = () => path.join(app.getPath('userData'), 'favicons');
const keyOf = (h) => String(h || '').toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9.-]/g, '');
const isDev = (h) => /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(h) || /\.(local|test|localhost)$/.test(h);
const inflight = new Map();

/** The live host a pack is for, from its match patterns (https://*.shop.com/* gives shop.com). */
export function hostOf(matches) {
  for (const m of matches || []) {
    const h = String(m).replace(/^[a-z*]+:\/\//i, '').split('/')[0].replace(/^\*\./, '').replace(/:\d+$/, '');
    if (h && !h.includes('*') && !isDev(h)) return h;
  }
  return '';
}

const get = async (url) => {
  const r = await fetch(url, { redirect: 'follow', credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT), headers: { 'user-agent': 'Sqiril-Copilot' } });
  if (!r.ok) return null;
  return { r, buf: Buffer.from(await r.arrayBuffer()) };
};

async function fetchIcon(host) {
  const base = `https://${host}`;
  const urls = [];
  try {
    const page = await get(base + '/');
    if (page && /html/i.test(page.r.headers.get('content-type') || '')) {
      const html = page.buf.toString('utf8', 0, 200000);
      for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
        const tag = m[0];
        if (!/rel\s*=\s*["'][^"']*icon/i.test(tag)) continue;
        const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
        if (href) { try { urls.push(new URL(href, page.r.url).href); } catch { /* skip */ } }
      }
    }
  } catch { /* fall back to /favicon.ico */ }
  urls.push(base + '/favicon.ico');
  for (const u of urls.slice(0, 5)) {
    try {
      const got = await get(u);
      if (!got || got.buf.length < 16 || got.buf.length > MAX) continue;
      let type = (got.r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (/\.svg(\?|$)/i.test(u) && !type.startsWith('image/')) type = 'image/svg+xml';
      if (!type.startsWith('image/')) continue;
      return `data:${type};base64,${got.buf.toString('base64')}`;
    } catch { /* try the next */ }
  }
  return '';
}

/** The data URL of the site's favicon, or '' when there is none (yet). Fetches in the background and calls onNew when one arrives. */
export function iconFor(host, onNew) {
  const k = keyOf(host);
  if (!k) return '';
  const file = path.join(dir(), k + '.json');
  let cached = null;
  try { cached = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* not fetched yet */ }
  if (cached?.icon) return cached.icon;
  if (cached && Date.now() - cached.at < MISS_MS) return '';
  if (!inflight.has(k)) {
    inflight.set(k, fetchIcon(k).then((icon) => {
      try { fs.mkdirSync(dir(), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ at: Date.now(), icon })); } catch { /* not kept */ }
      if (icon && onNew) onNew();
    }).catch(() => {}).finally(() => inflight.delete(k)));
  }
  return '';
}
