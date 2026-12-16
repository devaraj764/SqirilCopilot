// Shortcuts: URL templates that open a result directly (shortcuts.json in the site folder), and the rules for learning them from the
// addresses a run visited. Pure except the two file helpers; counting runs and saving live in site-packs.js (learnShortcuts).
import fs from 'node:fs';
import path from 'node:path';
import { hostKey, slug, VERIFY_AFTER, BROKEN_AFTER } from './site-shared.js';
// ---- Shortcuts: URL templates that open a result directly (shortcuts.json in the site folder) ----
// { shortcuts: [{ url: "https://www.youtube.com/results?search_query={query}", inputs: ["query"], description, source: "learned",
//   status: learned|verified|broken, successes, fails, created, updated, last_used }] }
export const SHORTCUTS_MAX = 20;
export const shortcutsFile = (dir) => path.join(dir, 'shortcuts.json');
export function readShortcuts(dir) {
  try { const j = JSON.parse(fs.readFileSync(shortcutsFile(dir), 'utf8')); return (Array.isArray(j.shortcuts) ? j.shortcuts : []).filter((x) => x && typeof x.url === 'string').slice(0, SHORTCUTS_MAX); } catch { return []; }
}
export const writeShortcuts = (dir, list) => fs.writeFileSync(shortcutsFile(dir), JSON.stringify({ shortcuts: list.slice(0, SHORTCUTS_MAX) }, null, 2) + '\n');

const SEARCH_KEYS = new Set(['q', 'query', 'search_query', 'search', 'k', 'keyword', 'keywords', 'term', 's', 'text', 'searchterm', 'search_term', 'p', 'kw']);
const TRACKING = /^(utm_\w+|ref|ref_|referrer|fbclid|gclid|dclid|msclkid|mc_\w+|igshid|si|feature|source|src|from|spm|_ga|pf_rd_\w+|qid|sprefix|crid|ved|ei|oq|gs_\w+|sca_esv|sxsrf|uact|iflsig)$/i;
const SESSIONY_KEY = /(session|sess|sid|token|auth|key|sig|signature|nonce|state|code|csrf|xsrf|ticket|otp|password|pwd|email|phone)/i;
const RANDOMISH = (v) => v.length >= 16 && /\d/.test(v) && /[a-z]/i.test(v) && !/\s/.test(v);
const SKIP_URL = /(login|log-in|signin|sign-in|signup|sign-up|logout|account|checkout|payment|billing|cart|basket|password|oauth|auth\/|\/settings|\/admin)/i;
// Route words: a path part or value like these is part of the site's address scheme, never the user's input.
const ROUTE = new Set('search results result videos video watch shorts channel channels user users u r c p s t home explore trending top hot new latest popular best issues issue pulls pull wiki blob tree commits releases tags tag topics topic products product category categories shop store items item list lists page pages news images maps shopping books music movies about all any recent mail inbox sent drafts compose spam starred mails email emails messages message chat calendar drive docs sheets relevance date rating price newest oldest week month year today hour'.split(' '));
const valNorm = (s) => String(s || '').toLowerCase().replace(/[+_]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const SENTINEL = (k) => `__sqin_${k}__`;
export const tplParse = (tpl) => { try { return new URL(String(tpl).replace(/\{([a-z][a-z0-9_]*)\}/g, (m, k) => SENTINEL(k))); } catch { return null; } };
export const isSentinel = (v) => /__sqin_[a-z][a-z0-9_]*__/.test(v);

/**
 * Shortcut templates from the addresses a run visited on one site: a query value or path part that is something the user asked for
 * (it appears in the goal) becomes an {input}; tracking parameters are dropped; a URL with anything session-like is skipped.
 * Pure (reads nothing). Returns [{ url, inputs }].
 */
export function shortcutsFromRun({ host, goal, urls }) {
  const h = hostKey(host), g = ` ${valNorm(goal)} `;
  const fromGoal = (v) => { const n = valNorm(v); return n.length >= 3 && !ROUTE.has(n) && g.includes(` ${n} `); };
  const out = new Map();
  for (const raw of urls || []) {
    let u; try { u = new URL(raw); } catch { continue; }
    const uh = hostKey(u.hostname);
    if (u.protocol !== 'https:' || (uh !== h && !uh.endsWith('.' + h)) || SKIP_URL.test(u.pathname + u.search)) continue;
    const inputs = [], name = (base) => { let n = base, i = 2; while (inputs.includes(n)) n = `${base}${i++}`; inputs.push(n); return n; };
    const parts = u.pathname.split('/');
    const isInput = parts.map((seg) => { let d = seg; try { d = decodeURIComponent(seg); } catch { /* keep */ } return !!seg && fromGoal(d); });
    const path2 = parts.map((seg, i) => {
      if (!isInput[i]) return seg;
      const prev = (parts[i - 1] || '').replace(/[^a-z]/gi, '').toLowerCase(); // /r/{r}, /user/{user}; never named after another input
      return `{${name(prev && !isInput[i - 1] && prev.length <= 12 ? prev : 'value')}}`;
    }).join('/');
    let bad = false; const q = [];
    for (const [k, v] of u.searchParams) {
      if (TRACKING.test(k)) continue;
      const key = () => name(SEARCH_KEYS.has(k.toLowerCase()) ? 'query' : slug(k).replace(/-/g, '_') || 'value');
      if (fromGoal(v)) { q.push(`${encodeURIComponent(k)}={${key()}}`); continue; }
      // Search operators stay, the words after them are the input: q=is:issue hydration -> q=is:issue {query}
      const ops = v.split(/\s+/).filter((w) => w.includes(':')), rest = v.split(/\s+/).filter((w) => w && !w.includes(':')).join(' ');
      if (ops.length && rest && fromGoal(rest)) { q.push(`${encodeURIComponent(k)}=${encodeURIComponent(ops.join(' ') + ' ')}{${key()}}`); continue; }
      if (SESSIONY_KEY.test(k) || RANDOMISH(v) || /@|\d{6,}/.test(v)) { bad = true; break; }
      q.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
    }
    if (bad || !inputs.length) continue;
    const url = `https://${u.host}${path2}${q.length ? '?' + q.join('&') : ''}`;
    if (!out.has(url)) out.set(url, { url, inputs });
  }
  return [...out.values()];
}

/** Does this address fit the shortcut template (same site and path shape, its fixed values, every input filled)? */
export function matchesShortcut(tpl, url) {
  const t = tplParse(tpl); let u; try { u = new URL(url); } catch { return false; }
  if (!t || hostKey(t.hostname) !== hostKey(u.hostname)) return false;
  const fits = (tv, got) => (got != null && got !== '') && (tv.includes('__sqin_') ? new RegExp(`^${tv.split(/__sqin_[a-z][a-z0-9_]*__/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`, 's').test(got) : tv === got);
  const tp = t.pathname.split('/'), up = u.pathname.split('/');
  if (tp.length !== up.length || tp.some((s, i) => (s ? !fits(s, up[i]) : up[i] !== ''))) return false;
  for (const [k, v] of t.searchParams) if (!fits(v, u.searchParams.get(k))) return false;
  return true;
}

/** Checks a shortcut must pass before it is saved (rules SC01-SC06). Returns error strings. */
export function checkShortcut(host, sc, count = 0) {
  const errors = [], h = hostKey(host), t = tplParse(sc.url);
  if (!t || t.protocol !== 'https:' || (hostKey(t.hostname) !== h && !hostKey(t.hostname).endsWith('.' + h))) errors.push(`[SC01] A shortcut is an https address on ${h}.`);
  const used = [...String(sc.url).matchAll(/\{([a-z][a-z0-9_]*)\}/g)].map((m) => m[1]);
  if (!used.length || used.length > 4) errors.push('[SC02] A shortcut has 1 to 4 {inputs} (an address without one is a bookmark, not a shortcut).');
  if (t) for (const [k, v] of t.searchParams) if (!isSentinel(v) && (SESSIONY_KEY.test(k) || RANDOMISH(v) || /@|\d{6,}/.test(v))) errors.push(`[SC03] "${k}" looks like a session, token or personal value; it cannot be part of a shortcut.`);
  if (t) { // [SC07] a path input needs a fixed word before it (/r/{r}, /user/{user}); a bare /{value}/... is a common word taken for an input
    const tp = t.pathname.split('/'), inQuery = [...t.searchParams.values()].some(isSentinel);
    if (!inQuery && !tp.some((seg, i) => isSentinel(seg) && i > 1 && tp[i - 1] && !isSentinel(tp[i - 1]))) errors.push('[SC07] The {input} must be in the query or follow a fixed path word (like /user/{user}); an address that only opens a section of the site is not a shortcut.');
  }
  if (SKIP_URL.test(String(sc.url))) errors.push('[SC04] No shortcuts to sign-in, account, cart, checkout, payment or settings pages.');
  if (String(sc.url).length > 500) errors.push('[SC05] A shortcut is at most 500 characters.');
  if (count >= SHORTCUTS_MAX) errors.push(`[SC06] This site already has ${SHORTCUTS_MAX} shortcuts.`);
  return errors;
}
