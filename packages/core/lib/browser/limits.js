// limits: what on this page locators cannot reach, found by code, so nobody (the AI included) has to guess. Read-only.
// Each finding says what it is, how many, how far locators get (reach: none | partial), why, and which way in exists (method), for the AI and the runner to act on:
//   canvas            drawn pixels, no elements                 -> a screenshot and a click at coordinates
//   cross-origin-frame a frame from another site               -> the same, and it cannot be read by script at all
//   (open shadow roots and same-origin frames are read like the page: resolve and the candidate list walk into them)
//   closed-shadow?    a component that probably hides its parts in a closed shadow root (cannot be detected for sure)
//   captcha           a human check                             -> only the user
//   file-input        a file chooser                            -> the upload tool, never a click
//   plugin            embed / object content                    -> not elements
import { defang } from '../safety/action-guard.js';
import { helpersSource } from './dom-helpers.js';

// Runs inside the page (it is turned into source text, so it must not use anything from this file).
function limitsInPage(o, H) {
  const { visible, deepAll } = H;
  const out = [];
  const add = (kind, count, reach, why, method) => { if (count) out.push({ kind, count, reach, why, method }); };
  const big = (e) => { const r = e.getBoundingClientRect(); return r.width >= 50 && r.height >= 30; };
  add('canvas', [...document.querySelectorAll('canvas')].filter((e) => visible(e) && big(e)).length, 'none', 'drawn pixels, not elements: only a screenshot and a click at coordinates can reach it', 'coordinates');
  let cross = 0, captcha = 0;
  for (const f of deepAll('iframe')) { // frames of the page and of its open shadow roots and same-origin frames
    if (!visible(f)) continue;
    if (/recaptcha|hcaptcha|turnstile|challenges\.cloudflare|arkoselabs|funcaptcha/i.test(f.getAttribute('src') || '')) { captcha++; continue; }
    if (!big(f)) continue;
    let d = null; try { d = f.contentDocument; } catch { d = null; }
    if (!d) cross++; // a same-origin frame is read like the page
  }
  captcha += [...document.querySelectorAll('.g-recaptcha,.h-captcha,.cf-turnstile')].filter(visible).length;
  add('cross-origin-frame', cross, 'none', 'a frame from another site: a page script cannot read inside it; the snapshot and click tools can, or a click at coordinates', 'frame-tools');
  add('captcha', captcha, 'none', 'a captcha or human check: only the user can pass it', 'user');
  let closed = 0, scanned = 0;
  for (const e of document.querySelectorAll('*')) {
    if (++scanned > o.maxScan) break;
    if (!e.shadowRoot && e.tagName.includes('-') && !e.children.length && !(e.textContent || '').trim() && visible(e) && big(e) && window.customElements && customElements.get(e.tagName.toLowerCase())) closed++;
  }
  add('closed-shadow?', closed, 'none', 'a component that may keep its parts in a closed shadow root: its parts cannot be reached by script', 'coordinates');
  add('file-input', document.querySelectorAll('input[type=file]').length, 'partial', 'a file input: a click cannot choose files; use the upload tool', 'upload-tool');
  add('plugin', [...document.querySelectorAll('embed,object')].filter(visible).length, 'none', 'embedded plugin or document content: not elements', 'screenshot');
  return { url: location.href, findings: out, scanned };
}

/** The tools that are the way in for each method (the names the agent's own tools have). */
export const METHOD_TOOLS = {
  coordinates: 'a map step "point" (a real click inside the box of a canvas or frame), or screenshot, then click_at (and type_keys once it has focus)',
  'frame-tools': 'snapshot (it reads inside frames) and click by element number',
  'upload-tool': 'upload_file',
  'key-presses': 'click the box, then type_keys',
  screenshot: 'screenshot',
  user: 'the user, in the tab',
};
export const METHODS = new Set(Object.keys(METHOD_TOOLS));

export const limitsScript = (o = {}) => `(${limitsInPage.toString()})(${JSON.stringify({ maxScan: 6000, ...o })}, ${helpersSource})`;

/** What locators cannot reach on the page `wc` shows. Read-only. */
export async function pageLimits(wc) { return await wc.executeJavaScript(limitsScript()); }

/** The findings as the AI reads them, wrapped as untrusted page content (the url and the reasons are ours, but the url is the page's). */
export function limitsText(res) {
  if (!res) return '<page_limits>unknown</page_limits>';
  const q = (s) => defang(String(s == null ? '' : s)).replace(/"/g, '%22');
  const lines = (res.findings || []).map((f) => `${f.kind} x${f.count} (reach: ${f.reach}): ${f.why}. Way in: ${f.method} (${METHOD_TOOLS[f.method] || f.method}).`);
  return `<page_limits url="${q(res.url)}">\n${lines.join('\n') || 'no known limits: every element found by code can be reached by locators'}\n</page_limits>`;
}
