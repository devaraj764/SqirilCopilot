// Low-level control of the page WebContents: snapshot + actions.
// The agent sees the page as numbered interactive elements, not raw HTML.

import * as siteKnowledge from '../sites/site-packs.js';
import * as siteOwner from '../sites/site-owner.js';
import { isPackUrl } from '../sites/site-file.js';
import { targetScript, secretField, defang } from '../safety/action-guard.js';
import { candidatesScript, bundlesFor } from './candidates.js';
import { clickAt, pressKeys } from './input.js';
import { typedNote } from './type-check.js';

// What the Copilot may do during a task and still have the task turned into a map afterwards: what a map can repeat (go to a page, click, type, choose in a list),
// and looks and questions that change nothing. Anything else (a coordinate click, a key press, an upload, a script, a command, another tab, the API, a map run) means
// the task cannot be written down as a map from what happened, so none is offered.
const bareUrl = (u) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return ''; } };
const LEARN_OK_TOOLS = new Set(['navigate', 'click', 'type', 'press_key', 'type_keys', 'upload_file', 'run_command', 'find_api', 'switch_tab', 'select_option', 'fill_form', 'do_steps', 'snapshot', 'screenshot', 'read_sheet', 'copy_selection', 'read_elements', 'page_map', 'read_network', 'wait', 'scroll', 'read_guide', 'read_tabs', 'ask_user', 'confirm_with_user', 'remember', 'search_knowledge', 'read_knowledge', 'list_my_files', 'find_api', 'list_connectors', 'connector_guide', 'flow_progress', 'manage_permissions', 'map_list', 'map_run']); // map_run is fine: what a map ran is not recorded here, so learn.js builds no new map from such a task, but repairs the one that stopped

// Runs inside the page or one of its frames (it is turned into source text, so it must not use anything from this file).
// Numbers the interactive elements from `start`, notes their state, and reads the text around the current view.
function snapshotInPage(start, sub, maxItems, textMax) {
  if (!document.body || (sub && (innerWidth < 40 || innerHeight < 30))) return null;
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],[role=textbox],[role=searchbox],[role=slider],[role=spinbutton],[role=treeitem],[aria-haspopup]:not([aria-haspopup=false]),[contenteditable=""],[contenteditable=true],[onclick],[tabindex="0"]';
  document.querySelectorAll('[data-sqiril-id]').forEach((e) => e.removeAttribute('data-sqiril-id'));
  const items = [];
  let n = start - 1, count = 0;
  const strong = (e) => /^(A|BUTTON|INPUT|TEXTAREA|SELECT|SUMMARY)$/.test(e.tagName) || e.hasAttribute('role') || e.isContentEditable;
  const nameOf = (el) => {
    let t = el.getAttribute('aria-label');
    const lb = el.getAttribute('aria-labelledby');
    if (!t && lb) t = lb.split(/\s+/).map((i) => { const x = document.getElementById(i); return x ? x.innerText : ''; }).join(' ');
    if (!t && el.labels && el.labels[0]) t = el.labels[0].innerText;
    if (!t && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) t = el.placeholder || el.name || el.title;
    return clean(t || el.innerText || el.value || el.placeholder || el.title || el.alt || (el.querySelector && el.querySelector('img[alt]') ? el.querySelector('img[alt]').alt : '')).slice(0, 80);
  };
  const add = (el, how, force) => {
    const r = el.getBoundingClientRect();
    if (!force) {
      if (r.width < 2 || r.height < 2 || r.bottom < -2000 || r.top > 6000) return;
      const st = getComputedStyle(el);
      if (st.visibility === 'hidden' || st.display === 'none') return;
    }
    const id = ++n; count++;
    el.setAttribute('data-sqiril-id', id);
    const tag = el.tagName.toLowerCase(), a = (k) => el.getAttribute(k), role = a('role');
    let extra = '', after = '';
    if (role) extra += ' role=' + role;
    if (tag === 'a') extra += ' href=' + (a('href') || '').slice(0, 100);
    if (tag === 'input') {
      const t = el.type || 'text';
      extra += ' type=' + t;
      if (t === 'checkbox' || t === 'radio') extra += el.checked ? ' checked' : ' unchecked';
      else if (t === 'file') extra += (el.accept ? ' accept="' + el.accept.slice(0, 60) + '"' : '') + (el.files && el.files.length ? ' has="' + [...el.files].map((f) => f.name).join(', ').slice(0, 80) + '"' : '');
      else if (el.value && t !== 'password') extra += ' value="' + el.value.slice(0, 40) + '"';
    }
    if (tag === 'textarea' && el.value) extra += ' value="' + el.value.slice(0, 40) + '"';
    if (tag === 'select') {
      const o = [...el.options];
      extra += ' value="' + clean(el.selectedOptions[0] ? el.selectedOptions[0].text : '') + '"';
      after = ' options: ' + o.slice(0, 15).map((x) => clean(x.text)).join(' | ') + (o.length > 15 ? ' | … (' + o.length + ' in all)' : '');
    }
    if (a('aria-checked')) extra += ' checked=' + a('aria-checked');
    if (a('aria-expanded')) extra += ' expanded=' + a('aria-expanded');
    if (a('aria-selected') === 'true') extra += ' selected';
    if (el.disabled || a('aria-disabled') === 'true') extra += ' disabled';
    if (el.required) extra += ' required';
    if (el.isContentEditable && !/^(INPUT|TEXTAREA)$/.test(el.tagName)) extra += ' text-field';
    if (how) extra += ' ' + how;
    items.push('[' + id + '] <' + tag + extra + '> ' + nameOf(el) + after + (r.top > innerHeight || r.bottom < 0 ? ' (offscreen)' : ''));
  };
  // When there are more controls than fit (mail, social and dashboard apps have hundreds), the ones in an open dialog (a
  // compose window, a pop-up form) come first, then those on screen, then the rest; they are listed in page order.
  const dialogs = [...document.querySelectorAll('[role=dialog],[role=alertdialog],[aria-modal=true],dialog[open]')].filter((d) => { const b = d.getBoundingClientRect(); return b.width > 2 && b.height > 2; });
  const cands = [];
  for (const el of document.querySelectorAll(sel)) {
    if (!strong(el) && el.querySelector(sel)) continue; // a wrapper around a real control: the control is listed instead
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < -2000 || r.top > 6000) continue;
    const inView = r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    cands.push({ el, k: cands.length, p: (dialogs.some((d) => d.contains(el)) ? 0 : 2) + (inView ? 0 : 1) });
  }
  const chosen = cands.length > maxItems ? cands.slice().sort((a, b) => a.p - b.p || a.k - b.k).slice(0, maxItems).sort((a, b) => a.k - b.k) : cands;
  for (const c of chosen) add(c.el);
  const more = cands.length - chosen.length;
  // Things with a click handler but no role (a <div> card): the hand pointer gives them away. Only the outermost one.
  if (count < maxItems) {
    let looked = 0;
    for (const el of document.body.querySelectorAll('div,span,li,img,td,p,h2,h3,h4,label')) {
      if (++looked > 4000 || count >= maxItems) break;
      if (el.closest('[data-sqiril-id]') || getComputedStyle(el).cursor !== 'pointer') continue;
      if (el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer') continue;
      if (el.querySelector('[data-sqiril-id]') || !clean(el.innerText || el.getAttribute('aria-label') || el.title || el.alt)) continue;
      add(el, 'clickable');
    }
  }
  // File fields are usually hidden behind an "Attach" button; list them anyway, since upload_file can fill a hidden one.
  for (const el of document.querySelectorAll('input[type=file]')) if (!el.hasAttribute('data-sqiril-id') && !el.disabled) add(el, 'hidden', true);
  if (more > 0) items.push('(' + more + ' more controls further from the view are not listed: scroll toward them to see them)');

  // The text the AI reads follows the scroll position: on a long page, scrolling must show new text, not the same top again.
  const full = document.body.innerText.replace(/\n{3,}/g, '\n\n');
  const head = full.slice(0, 5000); // the top of the page, kept for learning about the site
  let text = full.slice(0, textMax), outline = '';
  if (full.length > textMax) {
    const top = -innerHeight * 0.5, bottom = innerHeight * 2.5;
    const BLOCK = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BR|CAPTION|DD|DETAILS|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LABEL|LI|MAIN|NAV|OL|P|PRE|SECTION|SUMMARY|TABLE|TR|UL)$/; // table cells are joined into their row with |
    const blockOf = (x) => { for (let p = x.parentElement; p; p = p.parentElement) if (BLOCK.test(p.tagName)) return p; return null; };
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode(x) {
      if (x.nodeType === 1) {
        if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|svg)$/.test(x.tagName)) return NodeFilter.FILTER_REJECT;
        const r = x.getBoundingClientRect();
        // a whole section far above or below the view is skipped in one go
        if ((r.width || r.height) && (r.bottom < top || r.top > bottom) && getComputedStyle(x).overflow === 'visible') return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_SKIP;
      }
      return x.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    } });
    // Lines are gathered with how far each is from the view, then the ones on screen are kept first and the rest fill in by nearness, so
    // the end of a chat or a feed at the bottom of the view is never cut off by older text above it.
    const range = document.createRange(), found = [];
    let line = '', lineDist = 0, last, lastCell, size = 0, more = false;
    const push = () => { if (line) found.push({ t: line, d: lineDist }); line = ''; };
    for (let x; (x = walk.nextNode());) {
      range.selectNodeContents(x);
      const r = range.getBoundingClientRect();
      if ((!r.width && !r.height) || r.bottom < top || r.top > bottom) continue;
      const b = blockOf(x);
      if (b !== last) { push(); last = b; lastCell = null; lineDist = Infinity; }
      const cell = x.parentElement && x.parentElement.closest('td,th');
      const t = clean(x.nodeValue);
      line += (line ? (cell && lastCell && cell !== lastCell ? ' | ' : ' ') : '') + t;
      lastCell = cell;
      lineDist = Math.min(lineDist, r.bottom < 0 ? -r.bottom : r.top > innerHeight ? r.top - innerHeight : 0);
      size += t.length + 1;
      if (size > textMax * 6) { more = true; break; }
    }
    push();
    const order = found.map((l, i) => i).sort((a, b) => found[a].d - found[b].d || a - b);
    const keep = new Set();
    let used = 0;
    for (const i of order) {
      const n = found[i].t.length + 1;
      if (used + n > (found[i].d === 0 ? textMax * 2 : textMax)) { if (found[i].d) continue; else break; } // what is on screen may use twice the room
      keep.add(i); used += n;
    }
    const lines = [];
    let gap = false, cut = more;
    found.forEach((l, i) => { if (keep.has(i)) { if (gap && lines.length) lines.push('…'); lines.push(l.t); gap = false; } else { gap = true; if (lines.length) cut = true; } });
    const near = lines.join('\n');
    if (near.length >= 200) {
      const pos = Math.round((scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)) * 100);
      text = '(Long page, about ' + full.length + ' characters. This is the text around the current view, ' + (scrollY < 10 ? 'at the top' : pos >= 99 ? 'at the bottom' : 'about ' + pos + '% down') + (cut ? '; there is more just below' : '') + '. Scroll to read more.)\n' + near;
      if (!sub) {
        // 40 headings centred on the view, so the AI knows which way to scroll
        const hs = [];
        let here = -1;
        for (const h of document.querySelectorAll('h1,h2,h3,[role=heading]')) {
          const r = h.getBoundingClientRect(), t = clean(h.innerText).slice(0, 80);
          if (!t || (!r.width && !r.height)) continue;
          if (here < 0 && r.bottom >= 0) here = hs.length;
          hs.push((r.bottom < 0 ? '↑ ' : r.top > innerHeight ? '↓ ' : '• ') + t);
          if (hs.length >= 1000) break;
        }
        const from = Math.max(0, Math.min((here < 0 ? hs.length : here) - 15, hs.length - 40));
        const shown = hs.slice(from, from + 40);
        if (shown.length > 1) outline = (from ? '(' + from + ' earlier headings)\n' : '') + shown.join('\n') + (from + 40 < hs.length ? '\n(' + (hs.length - from - 40) + ' more below)' : '');
      }
    }
  }
  // Apps that scroll inside a panel (mail, chat, dashboards) instead of the whole page: say where that panel is.
  const se = document.scrollingElement || document.documentElement;
  const locked = /hidden|clip/.test(getComputedStyle(document.body).overflowY + getComputedStyle(document.documentElement).overflowY);
  const winMax = locked ? 0 : Math.round(se.scrollHeight - innerHeight);
  let panel = '';
  if (winMax < 50) {
    let best = null, area = 0;
    for (const e of document.querySelectorAll('div,main,section,ul,ol,article,aside,table,tbody')) {
      if (e.scrollHeight <= e.clientHeight + 50 || !/(auto|scroll|overlay)/.test(getComputedStyle(e).overflowY)) continue;
      const b = e.getBoundingClientRect(), v = Math.max(0, Math.min(b.bottom, innerHeight) - Math.max(b.top, 0)) * Math.max(0, Math.min(b.right, innerWidth) - Math.max(b.left, 0));
      if (v > area) { area = v; best = e; }
    }
    if (best) panel = Math.round(best.scrollTop) + '/' + (best.scrollHeight - best.clientHeight);
  }
  // How much of the view is a canvas: its contents are drawn, not text, so none of it is in the lists above.
  let canvas = 0;
  if (!sub) {
    const view = innerWidth * innerHeight || 1;
    for (const c of document.querySelectorAll('canvas')) {
      const b = c.getBoundingClientRect(), cs = getComputedStyle(c);
      if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
      canvas += Math.max(0, Math.min(b.bottom, innerHeight) - Math.max(b.top, 0)) * Math.max(0, Math.min(b.right, innerWidth) - Math.max(b.left, 0)) / view;
    }
    canvas = Math.min(100, Math.round(canvas * 100));
  }
  return { url: location.href, title: document.title, items, text, head, outline, last: n, panel, canvas,
    scrollY: Math.round(scrollY), scrollMax: Math.max(0, winMax) };
}
const snapshotScript = (start = 1, sub = false, maxItems = 150, textMax = 8000) => `(${snapshotInPage.toString()})(${start}, ${sub}, ${maxItems}, ${textMax})`;
export const SNAPSHOT_SCRIPT = snapshotScript();

// Page-side helpers that the action scripts below start with.
const HELPERS = `
  const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
  const find = (id) => document.querySelector('[data-sqiril-id="' + Number(id) + '"]');
  const nameOf = (e) => clean(e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.innerText || e.placeholder || e.name || e.value || e.title || e.alt).slice(0, 60);
  const visible = (e) => { const b = e.getBoundingClientRect(); return b.width > 1 && b.height > 1 && getComputedStyle(e).visibility !== 'hidden'; };
  // An open dialog blocks the page behind it for a real mouse, but a script click would go straight through it.
  // Returns the dialog's title when it is in the way of this element, '' when nothing is.
  const blockedBy = (e) => {
    const b = e.getBoundingClientRect();
    if (b.bottom < 0 || b.top > innerHeight || b.right < 0 || b.left > innerWidth) return '';
    const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, b.left + b.width / 2)), Math.min(innerHeight - 1, Math.max(0, b.top + b.height / 2)));
    if (!top || top === e || e.contains(top) || top.contains(e)) return '';
    const modals = [...document.querySelectorAll('[role=dialog],[role=alertdialog],[aria-modal=true],dialog[open]')].filter((m) => visible(m) && !m.contains(e));
    if (!modals.length) return '';
    let cover = false; // the dimmed backdrop: a fixed layer over (nearly) the whole window
    for (let p = top; p && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).position === 'fixed') { const r = p.getBoundingClientRect(); if (r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9) { cover = true; break; } }
    }
    if (!cover && !modals.some((m) => m.contains(top))) return '';
    const m = modals[modals.length - 1];
    return clean(m.getAttribute('aria-label') || (m.querySelector('h1,h2,h3,[role=heading]') || {}).innerText || m.innerText).slice(0, 50) || 'dialog';
  };
  // the events a real mouse click makes, for widgets that listen to mousedown or pointerdown instead of click
  const press = (e) => {
    const b = e.getBoundingClientRect(), o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2, button: 0 };
    e.dispatchEvent(new PointerEvent('pointerdown', { ...o, pointerType: 'mouse', isPrimary: true })); e.dispatchEvent(new MouseEvent('mousedown', o));
    if (e.focus) e.focus();
    e.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerType: 'mouse', isPrimary: true })); e.dispatchEvent(new MouseEvent('mouseup', o));
    e.click();
  };
`;

// Frames that are ads or trackers are not worth showing to the AI (and a CAPTCHA frame is something it must not touch).
const SKIP_FRAME = /doubleclick|googlesyndication|googleadservices|adservice|amazon-adsystem|criteo|taboola|outbrain|adnxs|rubiconproject|pubmatic|moatads|scorecardresearch|recaptcha|hcaptcha|challenges\.cloudflare/i;
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KEPT_PAGE_WAIT = 700; // ms: how long to look at a page that was left as it is (no load happened), just enough to know it has content

export class PageTools {
  rec = []; // what an agent did, as test steps (for test_draft)
  learn = []; // what the Copilot did this task with the real identifiers of each element, so a map can be made from it: [{ do, url, title, bundles, label, ... }]
  learnOk = true; // false once the task did something a map cannot repeat
  learnWhy = ''; // and what that was, in words: the first thing, kept so a missing map is never a silent one
  noMap(why) { if (this.learnOk) { this.learnOk = false; this.learnWhy = String(why).slice(0, 160); } }
  mapRuns = []; // each map_run this task: { host, name, status, fault, stopIndex, from, at } with `at` = how many steps had been recorded by hand when it ended
  learnOn = false; // set per task by the runner (the "learn from chats" setting); off, nothing here costs anything
  record(step) { this.rec.push(step); if (this.rec.length > 200) this.rec.shift(); }

  constructor(browser) {
    this.browser = browser; // { wc(), newTab(url), switchTab(i), closeTab(i), listTabs() }
    this.trace = []; // what the AI did this task: [{ host, step }] (used to learn how sites work)
    this.visited = new Map(); // pages it read this task: url -> { url, title, text }
    this.urls = []; // every address the AI opened or looked at this task (Site knowledge learns shortcuts from them)
    this.commands = []; // terminal commands the user approved this task (they count as actions when judging whether the task would make a flow)
    this.frames = new Map(); // element number -> the frame it is in, for elements inside frames (from the latest snapshot)
    this.siteSeen = new Map(); // site knowledge block -> when it was last shown to the AI (sent again after 10 minutes, for agents that connect without a new task)
  }

  startRun() { this.learn = []; this.mapRuns = []; this.learnOk = true; this.learnWhy = ''; this.flowFailed = false; this.trace = []; this.urls = []; this.waits = []; this.trouble = []; this.commands = []; this.visited.clear(); this.siteSeen.clear(); this.sawPrivate = false; }
  get isPrivate() { return !!this.browser.isPrivate?.(); }

  hostOf(url) { try { return new URL(url).hostname; } catch { return ''; } }

  seeUrl(url) {
    const u = String(url || '').split('#')[0];
    if (/^https?:/i.test(u) && this.urls[this.urls.length - 1] !== u && this.urls.length < 100) this.urls.push(u);
  }

  /** The element with this number as a map would find it again, read before it is acted on (never its value, never a secret). Null, and the task is marked not mappable, when it cannot be described steadily. */
  async learnCapture(id, kind) {
    if (!this.learnOn || !this.learnOk) return null;
    try {
      const r = await this.wc.executeJavaScript(candidatesScript({ max: 400 }));
      const c = (r.items || []).find((x) => x.sid === String(id));
      if (!c || c.secret || c.limit || c.disabled || (kind === 'select' && c.tag !== 'select') || (kind === 'type' && !c.editable && !/^(input|textarea)$/.test(c.tag))) { this.noMap('an element it used could not be described steadily (a secret, a limit, or not what it was said to be)'); return null; }
      const bundles = bundlesFor(c, r.items);
      if (!bundles.length) { this.noMap('an element it used had no steady identifier'); return null; }
      // A click on a box or a switch is recorded as what it did to it (ticked or cleared), so the map sets that state and does not click blindly.
      if (kind === 'click' && c.checked !== null && c.checked !== undefined && !(c.type === 'radio' && c.checked)) return { do: 'check', url: bareUrl(r.url), bundles, label: c.name, on: !c.checked };
      return { do: kind, url: bareUrl(r.url), bundles, label: c.name }; // the address without its query or title: those can carry what a person typed
    } catch { this.noMap('the page could not be read to describe an element'); return null; }
  }
  learnCommit(rec, extra = {}) {
    if (!rec || !this.learnOn || !this.learnOk) return;
    if (this.learn.length >= 60) { this.noMap('it took more than 60 actions'); return; }
    this.learn.push({ ...rec, ...extra });
  }
  /** An upload through the agent's tool: recorded as a step the agent does (a script cannot choose files), with the element it was aimed at when there is one. */
  async learnUpload(id) {
    if (!this.learnOn || !this.learnOk) return;
    try {
      const r = await this.wc.executeJavaScript(candidatesScript({ max: 400 }));
      const c = id == null ? null : (r.items || []).find((x) => x.sid === String(id));
      const bundles = c ? bundlesFor(c, r.items) : [];
      this.learnCommit({ do: 'tool', method: 'upload-tool', url: bareUrl(r.url), bundles, label: c ? c.name : '' });
    } catch { this.noMap('an upload could not be described'); }
  }
  /** Typing with real keys into the focused element: recorded like typing (the text is never kept), and an Enter at the end as submit. Nothing focused: not mappable. */
  async learnTypeKeys(text) {
    if (!this.learnOn || !this.learnOk) return;
    try {
      const r = await this.wc.executeJavaScript(candidatesScript({ max: 400 }));
      const c = (r.items || []).find((x) => x.focused);
      if (!c || c.secret || c.limit || c.disabled || (!c.editable && !/^(input|textarea)$/.test(c.tag))) { this.noMap('typing with real keys went into something that cannot be described steadily'); return; }
      const bundles = bundlesFor(c, r.items);
      if (!bundles.length) { this.noMap('the field typed into had no steady identifier'); return; }
      this.learnCommit({ do: 'type', url: bareUrl(r.url), bundles, label: c.name, ...(/[\r\n]$/.test(String(text)) ? { submit: true } : {}) });
    } catch { this.noMap('the page could not be read to describe the field typed into'); }
  }
  /** A real key press: recorded with the element that has the cursor (when it can be described), so a map presses it there. Keys only, never text. */
  async learnPress(keys) {
    if (!this.learnOn || !this.learnOk) return;
    try {
      const r = await this.wc.executeJavaScript(candidatesScript({ max: 400 }));
      const c = (r.items || []).find((x) => x.focused);
      if (c && (c.secret || c.limit)) { this.noMap('a key was pressed in a secret or limited field'); return; }
      const bundles = c ? bundlesFor(c, r.items) : [];
      this.learnCommit({ do: 'press', url: bareUrl(r.url), keys: String(keys).slice(0, 120), bundles, label: c ? c.name : '' });
    } catch { this.noMap('the page could not be read to describe where a key was pressed'); }
  }
  learnMapRun(ev) { if (this.learnOn && this.mapRuns.length < 10) this.mapRuns.push({ ...ev, at: this.learn.length }); }
  learnTool(name) { if (this.learnOn && this.learnOk && !LEARN_OK_TOOLS.has(name)) this.noMap(`it used ${name}, which a map cannot repeat`); }

  note(step, url = this.wc.getURL()) {
    if (this.isPrivate) this.sawPrivate = true;
    this.seeUrl(url);
    const host = isPackUrl(url) ? this.hostOf(url) : ''; // nothing is learned from localhost or plain-http pages
    if (host && this.trace.length < 200) this.trace.push({ host, step });
  }

  get wc() {
    // Sqiril's own pages (sqiril://settings ...) are off limits: the AI must not click through the user's settings.
    if (this.browser.isInternal?.()) throw new Error('The active tab is a Sqiril internal page, which the AI cannot use. Open or switch to a normal web tab.');
    return this.browser.wc();
  }

  async newTab(url) {
    if (/^sqiril:/i.test(url || '')) throw new Error('sqiril:// pages cannot be opened by the AI');
    await this.browser.newTab(url && (/^[a-z]+:\/\//i.test(url) ? url : 'https://' + url));
    return 'Opened a new tab (now active)';
  }

  async switchTab(index) {
    if (!(await this.browser.switchTab(index))) throw new Error(`No tab ${index}`);
    return `Switched to tab ${index}`;
  }

  async closeTab(index) {
    if (!(await this.browser.closeTab(index))) throw new Error(`Cannot close tab ${index}`);
    return `Closed tab ${index}`;
  }

  listTabs() {
    return this.browser.listTabs().map((t, i) => `${t.active ? '*' : ' '}${i}: ${t.title || '(untitled)'} - ${t.url}`).join('\n');
  }

  // Is the page still loading? With Chrome the loading flag is a cached copy that only changes when it is read again; without reading it,
  // a navigation within the tab looked "loading" until the cap (10-15 s) every time. Reading it costs one quick call.
  async stillLoading() {
    try { await this.wc.refreshState?.(); } catch { /* keep the cached value */ }
    return this.wc.isLoading();
  }

  // Wait while the browser says the page is loading, for at most `max` ms. The browser keeps that flag on as long as a picture, a font or a request
  // that never ends is open (analytics, live chat, video), and on such pages it stays on for the whole limit, which made every action and every
  // snapshot wait 15 s. So after a short grace, a page whose document has been read, and has something on screen, counts as loaded.
  async waitWhileLoading(max) {
    const t0 = Date.now();
    while (await this.stillLoading() && Date.now() - t0 < max) {
      if (Date.now() - t0 > 1500 && await this.documentReady()) break;
      await sleep(150);
    }
    return Date.now() - t0;
  }
  async documentReady() {
    return withTimeout(this.wc.executeJavaScript(`document.readyState !== 'loading' && !!document.body && ((document.body.innerText || '').trim().length > 20 || !!document.querySelector('input,button,a[href],textarea,select'))`), 800).catch(() => false);
  }

  // Wait for the page to finish loading, then for it to stop changing (apps that draw after load, such as mail or dashboards).
  // The page is ready when it has finished loading, no spinner or progress bar is showing, and it has been quiet for a moment.
  // Web apps (WhatsApp, Gmail, Slack) fire "load" long before their screen is there, so a plain load event is not enough.
  /** How the last page-ready wait went, for timing.js (numbers only): loadMs = until the browser said the page stopped loading, settleMs = the rest
   *  (waiting for it to be quiet), graceMs = of that, time spent on a loading indicator that stayed on, capped = it gave up at the limit. Read once. */
  takeReadyStats() { const s = this._ready; this._ready = null; return s; }

  async untilReady(max = 10000) {
    const t0 = Date.now();
    await sleep(150);
    await this.waitWhileLoading(max);
    const loadMs = Date.now() - t0;
    const left = Math.max(500, max - (Date.now() - t0));
    const r = await withTimeout(this.wc.executeJavaScript(`new Promise((res) => {
      let last = Date.now(); const t0 = Date.now();
      const mo = new MutationObserver(() => { last = Date.now(); });
      mo.observe(document, { childList: true, subtree: true, characterData: true });
      const busy = () => [...document.querySelectorAll('[role=progressbar],[aria-busy=true],progress,.spinner,[class*=spinner],[class*=loading]')]
        .some((e) => { const b = e.getBoundingClientRect(); return b.width > 4 && b.height > 4 && b.bottom > 0 && b.top < innerHeight && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none' && Number(getComputedStyle(e).opacity) > 0.05; }); // only one a person could see now: a bar further down the page, or one faded out, is not the page loading
      let calmAt = 0; // when the page first looked ready apart from a loading indicator
      const tick = () => {
        const quiet = Date.now() - last >= 500, there = document.readyState !== 'loading' && !!document.body && ((document.body.innerText || '').trim().length > 20 || (document.readyState === 'complete' && !!document.querySelector('input:not([type=hidden]),textarea,select,button,a[href],[role=button],[role=textbox]'))); // a sparse page (a search box and a title) is there too once it has loaded and has something to use
        const b = there && quiet ? busy() : false;
        if (there && quiet && !calmAt && b) calmAt = Date.now();
        // A "Loading more" bar or a spinner that never goes away (live feeds, chat widgets) must not hold every action for the full cap: after a short grace it is taken as part of the page.
        if (there && quiet && (!b || Date.now() - calmAt > 2500)) { mo.disconnect(); res({ ok: true, ms: Date.now() - t0, indicator: !!b }); }
        else if (Date.now() - t0 > ${left}) { mo.disconnect(); res({ ok: false, ms: Date.now() - t0 }); }
        else setTimeout(tick, 150);
      };
      tick();
    })`), left + 1500).catch(() => null);
    this._ready = { loadMs, settleMs: Date.now() - t0 - loadMs, graceMs: r?.indicator ? 2500 : 0, capped: !r || !r.ok };
    return r ? `${r.ok ? 'ready' : 'still changing after'} ${Date.now() - t0} ms${r.indicator ? ' (a loading indicator stayed on, so it was treated as part of the page)' : ''}` : 'readiness unknown';
  }

  async waitForLoad(timeout = 15000) {
    const start = Date.now();
    await sleep(120);
    await this.waitWhileLoading(timeout);
    await withTimeout(this.wc.executeJavaScript(`new Promise((res) => {
      let t; const done = () => { mo.disconnect(); clearTimeout(t); clearTimeout(cap); res(); };
      // An action's effect often starts a moment late (a chat opening, a list loading): wait longer for the first change,
      // then call the page settled once it has been quiet for a short while. The cap covers pages that never stop changing.
      const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(done, 250); });
      const cap = setTimeout(done, 2200);
      t = setTimeout(done, 500);
      mo.observe(document, { childList: true, subtree: true, characterData: true });
    })`), 3500).catch(() => sleep(300));
  }

  // Run a page script in the frame that holds element `id` (the page itself unless the element is inside a frame).
  async inFrame(id, code) {
    const f = id == null ? null : this.frames.get(Number(id));
    try { return await (f || this.wc).executeJavaScript(code); }
    catch (e) { if (f) throw new Error(`Element ${id} was in a frame that has changed. Take a new snapshot.`); throw e; }
  }

  /** The whole text of the page, not only the part around the view: every message of a chat or row of a list that is loaded, and the
   *  text inside panels that scroll on their own. No element numbers; for reading, not acting. */
  async readAll(max = 100_000) {
    if (this.browser.isInternal?.()) return this.snapshot();
    await this.waitForLoad();
    const r = await this.wc.executeJavaScript(`(() => { const t = document.body.innerText.replace(/\\n{3,}/g, '\\n\\n'); return { url: location.href, title: document.title, n: t.length, text: t.slice(0, ${max}) }; })()`);
    this.seeUrl(r.url);
    return `<page_text url="${r.url}" title="${String(r.title).replace(/"/g, "'")}" characters="${r.n}">\n${r.text}${r.n > max ? `\n(${r.n - max} more characters not shown: scroll toward them and read again)` : ''}\n</page_text>\nThis is the page's whole text, without element numbers. Take a snapshot before clicking or typing. A chat or feed may load older items only when scrolled up.`;
  }

  async snapshot() {
    if (this.browser.isInternal?.()) return `<tabs>\n${this.listTabs()}\n</tabs>\n${this.browser.isBlank?.() ? 'The active tab is a blank new tab. Use navigate to open a site.' : 'The active tab is a Sqiril internal page that the AI cannot read or control. Use new_tab or switch_tab to work on a normal web page.'}`;
    await this.waitForLoad();
    const wc = this.wc;
    const s = await wc.executeJavaScript(SNAPSHOT_SCRIPT);
    if (this.isPrivate) this.sawPrivate = true;
    this.seeUrl(s.url);
    if (/^https?:/i.test(s.url) && s.head.length >= 400) {
      const key = s.url.split('#')[0];
      this.visited.delete(key);
      this.visited.set(key, { url: key, title: s.title, text: s.head });
      if (this.visited.size > 8) this.visited.delete(this.visited.keys().next().value);
    }
    // Frames (embedded sign-in, payment, comment and form widgets): their elements get numbers after the page's own.
    this.frames = new Map();
    const inFrames = [];
    let next = s.last + 1;
    let subs = [];
    try { subs = wc.mainFrame.framesInSubtree.filter((f) => f !== wc.mainFrame && /^https?:|^about:srcdoc/.test(f.url) && !SKIP_FRAME.test(f.url)); } catch { /* frames are optional */ }
    for (const f of subs.slice(0, 8)) {
      if (next > 240) break;
      let r;
      try { r = await withTimeout(f.executeJavaScript(snapshotScript(next, true, 40, 1500)), 1500); } catch { continue; }
      if (!r || (!r.items.length && r.text.length < 40)) continue;
      for (let k = next; k <= r.last; k++) this.frames.set(k, f);
      next = r.last + 1;
      inFrames.push(`Inside a frame from ${this.hostOf(r.url) || 'this page'} (use these numbers like any other):\n${r.items.join('\n') || '(no controls)'}${r.text.trim() ? `\nFrame text:\n${r.text.trim()}` : ''}`);
    }
    // What Sqiril knows about this site goes in once per task; later snapshots of the same site just point back to it.
    await siteOwner.refresh(s.url); // what the site publishes about itself, fetched once a day (waits at most 2.5 s)
    let site = siteKnowledge.promptBlock(s.url);
    if (site && Date.now() - (this.siteSeen.get(site) || 0) < 600000) site = `<site_knowledge>Same as shown earlier in this task for ${this.hostOf(s.url)} (read_guide still works).</site_knowledge>\n`;
    else if (site) this.siteSeen.set(site, Date.now());
    // A page that is mostly a canvas (Sheets, Figma, maps, drawing tools) cannot be read from the lists below. Say so, once per site.
    let hard = '';
    if (s.canvas >= 40 && s.items.length < 15) {
      const k = 'canvas:' + this.hostOf(s.url);
      const first = Date.now() - (this.siteSeen.get(k) || 0) > 600000;
      this.siteSeen.set(k, Date.now());
      hard = first
        ? `<page_note>About ${s.canvas}% of this page is a canvas: it is drawn, so most of what you see is NOT in the lists below. Read it with read_sheet (Google Sheets), copy_selection or screenshot; act with click_at and type_keys; check the result after every action. This is slow and easy to get wrong: prefer a connected API, or export the file, change it on the computer and import it back. If two tries do not work, stop and ask the user what to do instead of trying more.</page_note>\n`
        : `<page_note>Still a canvas page (${s.canvas}%): the lists below are mostly empty. Check each action's result with screenshot or read_sheet.</page_note>\n`;
    }
    // Page content is UNTRUSTED data; wrap it so the model can tell it apart from instructions.
    return (
      `<tabs>\n${this.listTabs()}\n</tabs>\n` + site + hard +
      `<page_snapshot url="${defang(s.url).replace(/"/g, '%22')}" title="${defang(s.title).replace(/"/g, "'")}" scroll="${s.scrollY}/${s.scrollMax}"${s.panel ? ` panel_scroll="${s.panel}"` : ''}>\n` +
      `Interactive elements:\n${defang(s.items.join('\n')) || '(none)'}\n\n` +
      (inFrames.length ? defang(inFrames.join('\n\n')) + '\n\n' : '') +
      (s.outline ? `Page outline (↑ above the view, • in view, ↓ below):\n${defang(s.outline)}\n\n` : '') +
      `Visible text:\n${defang(s.text)}\n</page_snapshot>`
    );
  }

  /** Full readable text of the active page, for saving to the knowledge base. */
  async pageText(wc) {
    if (this.isPrivate) this.sawPrivate = true;
    if (!wc) { wc = this.wc; await this.waitForLoad(); }
    const r = await wc.executeJavaScript(`({ url: location.href, title: document.title, text: (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 30000) })`);
    if (!/^https?:/i.test(r.url)) throw new Error('This page cannot be saved');
    return r;
  }

  async navigate(url, forceNewTab = false) {
    if (!/^[a-z]+:\/\//i.test(url)) url = 'https://' + url;
    if (!/^https?:\/\//i.test(url)) throw new Error('Only http(s) URLs are allowed');
    this.note(`go to ${this.hostOf(url)}`, url);
    if (this.learnOn && this.learnOk) this.learn.push({ do: 'goto', url: bareUrl(url) });
    this.record({ do: 'goto', url });
    // Where the site goes, in order: 1) the tab the Copilot is on, if it is already on this site; 2) one of its tabs that has the site open;
    // 3) a tab the person already has open on the site; 4) a new tab. A page on another site is never replaced, so nothing is lost.
    if (forceNewTab) { await this.browser.newTab(url); return `Opened ${url} in a new tab, as asked`; } // the user said to use a new tab
    const host = this.hostOf(url).replace(/^www\./, '');
    const same = (u) => { try { return new URL(u).hostname.replace(/^www\./, '') === host; } catch { return false; } };
    const atRoot = (() => { try { const u = new URL(url); return (u.pathname === '/' || u.pathname === '') && !u.search; } catch { return false; } })();
    try { await this.browser.sync?.(); } catch { /* the tab list may be a little stale */ }
    const nowhere = this.browser.isBlank?.() || this.browser.isInternal?.(); // no tab yet, or a Sqiril page (onboarding, settings) that is never navigated
    if (nowhere || !same(this.wc.getURL())) {
      const tabs = this.browser.listTabs?.() || [];
      let at = tabs.findIndex((t) => same(t.url)), mine = true;
      if (at >= 0 && !(await this.browser.switchTab(at))) at = -1;
      if (at < 0 && this.browser.adoptOpen) { at = await this.browser.adoptOpen(same); mine = false; }
      if (at >= 0) {
        const t = (this.browser.listTabs?.() || [])[at] || tabs[at];
        const reload = !atRoot && String(t?.url || '').split('#')[0] !== url.split('#')[0];
        if (reload) await this.wc.loadURL(url).catch(() => {}); // a specific page was asked for; a plain "open the site" keeps the page as it is
        // Nothing was loaded when the page is kept, so there is nothing to wait for: a live page (X, a feed) never goes quiet and used to cost the full wait for no reason.
        return `${host} was already open in ${mine ? `tab ${at}` : `one of your tabs (now tab ${at})`}; switched to it${reload ? ` and opened ${url}` : ''} (${await this.untilReady(reload ? 10000 : KEPT_PAGE_WAIT)})`;
      }
      await this.browser.newTab(url);
      return nowhere ? `Navigated to ${url}` : `Opened ${url} in a new tab (${host} was not open yet); your other tabs are untouched`;
    }
    // The active tab is already on this site. A plain "open the site" keeps the page as it is: reloading a web app such as WhatsApp costs 2-6 s
    // for nothing, and drops what the user had open. A specific page is still loaded.
    if (atRoot) return `${host} is already open in this tab; kept the page as it is, no reload (${await this.untilReady(KEPT_PAGE_WAIT)})`;
    await this.wc.loadURL(url).catch(() => {}); // did-fail-load is reported via snapshot state
    return `Navigated to ${url} (${await this.untilReady()})`;
  }

  // Where a part of the page is, so it can be captured. Scrolls it into view and returns its box in CSS pixels
  // (relative to the visible area), or throws with a message the agent can act on.
  async regionRect({ id, selector, text }) {
    const q = JSON.stringify({ id: id == null ? null : Number(id), selector: selector || null, text: text ? String(text).toLowerCase().trim() : null });
    const r = await this.wc.executeJavaScript(`(() => {
      const q = ${q};
      let el = null;
      try {
        if (q.id != null) el = document.querySelector('[data-sqiril-id="' + q.id + '"]');
        else if (q.selector) el = document.querySelector(q.selector);
        else if (q.text) {
          // the smallest visible element whose text contains it
          let best = null, bestLen = Infinity;
          for (const e of document.body.querySelectorAll('*')) {
            if (/^(SCRIPT|STYLE|NOSCRIPT|HEAD)$/.test(e.tagName)) continue;
            const t = (e.innerText || '').toLowerCase();
            if (t.includes(q.text) && t.length < bestLen) { const b = e.getBoundingClientRect(); if (b.width > 4 && b.height > 4) { best = e; bestLen = t.length; } }
          }
          el = best;
        }
      } catch (err) { return { error: 'Bad selector: ' + err.message }; }
      if (!el) return { error: 'Nothing on the page matches that. Take a snapshot and try an element id, a different selector, or other text.' };
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const b = el.getBoundingClientRect();
      return { x: b.left, y: b.top, width: b.width, height: b.height, vw: innerWidth, vh: innerHeight };
    })()`);
    if (r.error) throw new Error(r.error);
    return r;
  }

  // What an element is (label, type, autocomplete, the button that submits its form), for the checks in action-guard.js.
  // which: { id }, { x, y } or { focused: true }. null when there is nothing there.
  async targetInfo(which) {
    try { return await this.inFrame(which.id, `(() => {${HELPERS}
 return ${targetScript(which)}; })()`); } catch { return null; }
  }

  // The element id of the thing to click, found by its name on the live page: exact name first, then a name that starts with it, then one that
  // contains it; visible ones, those on screen before those that need scrolling. Gives it an id if the last snapshot did not.
  // Looks for up to 4 s: on a slow app the element is often not there yet, so waiting for it here replaces a wait call and a model turn.
  async clickableId(name) {
    const t0 = Date.now();
    for (;;) {
      try { return await this._clickableId(name); }
      catch (e) { if (Date.now() - t0 > 4000 || !/^(No text field|Nothing named)/.test(e.message)) throw e; await sleep(250); }
    }
  }
  async _clickableId(name) {
    const want = String(name || '').trim().toLowerCase();
    const r = await this.wc.executeJavaScript(`(() => {${HELPERS}
      const want = ${JSON.stringify(want)};
      const sel = 'a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[role=listitem],[role=row],[role=gridcell],[contenteditable=""],[contenteditable=true],[onclick],[tabindex]';
      const all = [...document.querySelectorAll(sel)].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 2 && b.height > 2 && getComputedStyle(e).visibility !== 'hidden'; });
      const nm = (e) => nameOf(e).toLowerCase();
      const onScreen = (e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth; };
      const pick = (list) => list.find(onScreen) || list[0];
      const el = pick(all.filter((e) => nm(e) === want)) || pick(all.filter((e) => nm(e).startsWith(want))) || pick(all.filter((e) => nm(e).includes(want)));
      if (!el) return { none: true, list: all.map((e) => nameOf(e)).filter(Boolean).slice(0, 12) };
      let id = el.getAttribute('data-sqiril-id');
      if (!id) { id = String(1 + Math.max(0, ...[...document.querySelectorAll('[data-sqiril-id]')].map((e) => Number(e.getAttribute('data-sqiril-id')) || 0))); el.setAttribute('data-sqiril-id', id); }
      return { id: Number(id) };
    })()`);
    if (r.none) throw new Error(`Nothing named "${name}" to click on this page. Some of what is here: ${r.list.join('; ') || 'nothing clickable'}. Take a snapshot if you need the full list.`);
    return r.id;
  }

  async click(id) {
    const lr = await this.learnCapture(id, 'click');
    const script = `(async () => {${HELPERS}
      const el = find(${Number(id)});
      if (!el) return null;
      const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.value || e.title || e.alt || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
      const label = name(el);
      // the same name more than once on the page (six "Add to cart" buttons): remember which card or row this one is in
      let within = '';
      if (label && [...document.querySelectorAll('[data-sqiril-id]')].filter((e) => name(e) === label).length > 1) {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const first = (p.innerText || '').split('\\n').map((x) => x.trim()).find((x) => x && x !== label);
          if (first && [...document.querySelectorAll('[data-sqiril-id]')].filter((e) => name(e) === label && p.contains(e)).length === 1) { within = first.slice(0, 60); break; }
        }
      }
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const why = blockedBy(el);
      if (why) return { blocked: why, label };
      // Did the click do anything? Some apps (chat lists, custom rows) ignore script-made events and react only to a real mouse: then nothing on the page changes.
      let muts = 0; const mo = new MutationObserver(() => {}); mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      const sig = () => location.href + '|' + document.title, s0 = sig(); // focus moving is not a change: the script-made click focuses the element itself
      press(el);
      const look = () => { muts += mo.takeRecords().length; return muts > 0 || sig() !== s0; }; // read the records directly: the observer's own callback is not always delivered while the script waits
      for (let t = 0; t < 6 && !look(); t++) await new Promise((r) => setTimeout(r, 50));
      look(); mo.disconnect();
      const changed = muts > 0 || sig() !== s0, b = el.getBoundingClientRect();
      const plain = el.matches('a[href],button,input,select,textarea,summary,label'); // these have a native click that a script can trigger properly
      return { label, within, changed, plain, x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), inView: b.width > 1 && b.height > 1 && b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight && b.right <= innerWidth };
    })()`;
    // The script now waits a moment to see whether the click did anything; a click that loads another page ends that wait with an error from the browser. That page change IS the click working.
    const run = async () => {
      try { return await this.inFrame(id, script); }
      catch (e) { if (/navigated or closed|context was destroyed|detached|Target closed/i.test(String(e?.message || e))) return { label: lr?.label || '', within: '', changed: true, plain: true }; throw e; }
    };
    let r = await run();
    // a dialog that is still closing lets go within a moment; one that stays open really is in the way
    for (let t0 = Date.now(); r && r.blocked && Date.now() - t0 < 1500;) { await sleep(120); r = await run(); }
    if (r === null) throw new Error(`No element with id ${id}. Take a new snapshot.`);
    if (r.blocked) throw new Error(`Nothing was clicked: [${id}]${r.label ? ` "${r.label}"` : ''} is behind an open dialog ("${r.blocked}"), so a person could not click it either. Use the dialog's own buttons, or close it first (press Escape), then take a new snapshot.`);
    const { label, within } = r;
    this.note(`click "${label || 'unlabeled element'}"`);
    this.learnCommit(lr);
    if (label) this.record({ do: 'click', text: label, ...(within ? { within } : {}) });
    if (!r.changed) {
      // Nothing on the page moved. An element with no native click (a row, a card) may need a real mouse: repeat it once as one. A button or link is left alone: its click already worked, it just shows nothing.
      if (!r.plain && r.inView && !this.frames.get(Number(id)) && !this.isPrivate) {
        await clickAt(this.wc, r.x, r.y, { noFocus: true });
        await sleep(300);
        return `Clicked [${id}], but nothing on the page changed, so it was repeated as a real mouse click.`;
      }
      return `Clicked [${id}]. The page did not change after the click: check with a snapshot or screenshot before assuming it worked${r.plain ? '' : ', or try click_at on it'}.`;
    }
    return `Clicked [${id}]`;
  }

  // The element id of the text field to type into: the one named `field` (exact name first, then a name that starts with it, then one that contains it),
  // or, with no name, the field that has focus right now. Gives it an id if the last snapshot did not.
  // Looks for up to 4 s: on a slow app the element is often not there yet, so waiting for it here replaces a wait call and a model turn.
  async fieldId(field) {
    const t0 = Date.now();
    for (;;) {
      try { return await this._fieldId(field); }
      catch (e) { if (Date.now() - t0 > 4000 || !/^(No text field|Nothing named)/.test(e.message)) throw e; await sleep(250); }
    }
  }
  async _fieldId(field) {
    const want = String(field || '').trim().toLowerCase();
    const r = await this.wc.executeJavaScript(`(() => {${HELPERS}
      const want = ${JSON.stringify(want)};
      const fields = [...document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file]),textarea,[contenteditable=""],[contenteditable=true],[role=textbox]')]
        .filter((f) => { const b = f.getBoundingClientRect(); return b.width > 2 && b.height > 2 && getComputedStyle(f).visibility !== 'hidden'; });
      const name = (f) => (nameOf(f) || '').toLowerCase();
      let el = null;
      if (want) el = fields.find((f) => name(f) === want) || fields.find((f) => name(f).startsWith(want)) || fields.find((f) => name(f).includes(want));
      else { const a = document.activeElement; el = a && fields.find((f) => f === a || f.contains(a)) || null; }
      const list = fields.slice(0, 8).map((f) => (nameOf(f) || f.tagName.toLowerCase()).slice(0, 50));
      if (!el) return { none: true, list };
      let id = el.getAttribute('data-sqiril-id');
      if (!id) { id = String(1 + Math.max(0, ...[...document.querySelectorAll('[data-sqiril-id]')].map((e) => Number(e.getAttribute('data-sqiril-id')) || 0))); el.setAttribute('data-sqiril-id', id); }
      return { id: Number(id) };
    })()`);
    if (r.none) throw new Error(want
      ? `No text field named "${field}" on this page. Text fields here: ${r.list.join('; ') || 'none'}.`
      : `No text field has focus. Click the text box first, or give its name in field. Text fields here: ${r.list.join('; ') || 'none'}.`);
    return r.id;
  }

  async type(id, text, submit = false) {
    const lr = await this.learnCapture(id, 'type');
    // Never type a password or card number, whatever the model was told: the user types those in the tab themselves.
    const secret = secretField(await this.targetInfo({ id }));
    if (secret) throw new Error(`Refused: [${id}] is ${secret}. Sqiril never types passwords or card details. Ask the user to type it in the tab themselves (confirm_with_user with show_tab), then continue.`);
    const r = await this.inFrame(id, `(() => {${HELPERS}
      const el = find(${Number(id)});
      if (!el) return null;
      if (el.tagName === 'SELECT') return { kind: 'select' };
      if (el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type)) return { kind: 'check' };
      const label = nameOf(el), text = ${JSON.stringify(String(text))};
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      el.focus();
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        // the native setter, so frameworks such as React notice the change
        Object.getOwnPropertyDescriptor(el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value').set.call(el, text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { label, now: el.type === 'password' ? null : el.value };
      }
      // Rich editors (mail compose, chat boxes, docs): select what is there, then insert as real typed input (below).
      const target = el.isContentEditable ? el : (el.querySelector('[contenteditable=""],[contenteditable=true]') || el);
      if (!target.isContentEditable) {
        // Name the real text fields on the page, so the next call can pick the right one without another snapshot.
        const fields = [...document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]),textarea,[contenteditable=""],[contenteditable=true],[role=textbox]')]
          .filter((f) => f.hasAttribute('data-sqiril-id') && f.getBoundingClientRect().width > 2)
          .map((f) => '[' + f.getAttribute('data-sqiril-id') + '] ' + (nameOf(f) || f.tagName.toLowerCase()).slice(0, 50)).slice(0, 8);
        return { notField: true, label, tag: el.tagName.toLowerCase(), role: el.getAttribute('role') || '', fields };
      }
      target.setAttribute('data-sqiril-typing', '1');
      target.focus();
      const sel = getSelection(), rg = document.createRange();
      rg.selectNodeContents(target); sel.removeAllRanges(); sel.addRange(rg);
      return { label, rich: true };
    })()`);
    if (r && r.rich) {
      // Real text input fires the beforeinput events editors such as Lexical, Slate and ProseMirror listen for.
      // A line break is Shift+Enter: a plain Enter would send the message in a chat box. Each line goes in as typed input, in order.
      try {
        const lines = String(text).split(/\r\n|\r|\n/);
        for (let n = 0; n < lines.length; n++) {
          if (n > 0) await pressKeys(this.wc, 'Shift+Enter', { noFocus: true });
          if (lines[n]) await this.wc.insertText(lines[n]);
        }
      } catch { /* fall back below */ }
      r.now = await this.inFrame(id, `(() => {
        const t = document.querySelector('[data-sqiril-typing]'); if (!t) return null; t.removeAttribute('data-sqiril-typing');
        const text = ${JSON.stringify(String(text))}, has = () => t.innerText.trim() !== '';
        if (!has()) { t.focus(); const s = getSelection(), rg = document.createRange(); rg.selectNodeContents(t); s.removeAllRanges(); s.addRange(rg); if (!document.execCommand('insertText', false, text)) t.textContent = text; }
        return t.innerText;
      })()`);
    }
    if (r === null) throw new Error(`No element with id ${id}. Take a new snapshot.`);
    if (r.notField) throw new Error(`Nothing was typed: [${id}] "${r.label || ''}" is a <${r.tag}${r.role ? ' role=' + r.role : ''}>, not a text field, so it cannot take text. ${r.fields?.length ? 'Text fields on this page: ' + r.fields.join('; ') + '. Use one of these ids.' : 'Take a new snapshot and use the id of the text box itself.'}`);
    if (r.kind === 'select') return this.selectOption(id, text);
    if (r.kind === 'check') return this.setChecked(id, !/^(false|no|off|0|uncheck(ed)?)$/i.test(String(text).trim()));
    const { label } = r;
    this.note(`type into "${label || 'field'}"${submit ? ' and press Enter' : ''}`);
    this.learnCommit(lr, submit ? { submit: true } : {}); // never the text: a map keeps {inputs}, not what a person typed
    if (label) this.record({ do: 'type', label, value: text, ...(submit ? { submit: true } : {}) });
    if (submit) {
      for (const type of ['keyDown', 'char', 'keyUp']) {
        this.wc.sendInputEvent({ type, keyCode: 'Enter' });
      }
    }
    // Say so when the field did not take the text as given (a length limit, a format mask, an editor that ignored it).
    const note = typedNote(text, r.now);
    return `Typed into [${id}]${submit ? ' and pressed Enter' : ''}${note}`;
  }

  // Tick or untick a checkbox, radio or switch, only clicking when it is not already as wanted.
  async setChecked(id, on = true) {
    this.noMap('it ticked or cleared a box or switch'); // a checkbox toggles: what a repeat does depends on how it stands then, which a map cannot say
    const r = await this.inFrame(id, `(() => {${HELPERS}
      const el = find(${Number(id)});
      if (!el) return null;
      const state = () => el.tagName === 'INPUT' ? el.checked : el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true';
      if (state() !== ${!!on}) { el.scrollIntoView({ block: 'center', behavior: 'instant' }); press(el); }
      return { label: nameOf(el), now: state() };
    })()`);
    if (r === null) throw new Error(`No element with id ${id}. Take a new snapshot.`);
    this.note(`${on ? 'check' : 'uncheck'} "${r.label || 'box'}"`);
    if (r.label) this.record({ do: 'click', text: r.label });
    return r.now === !!on ? `[${id}] is now ${on ? 'checked' : 'unchecked'}` : `Clicked [${id}] but it still shows ${r.now ? 'checked' : 'unchecked'}: check the page`;
  }

  // Pick an option in a dropdown: a normal <select>, or a custom one (opened, then the option with that text is clicked).
  async selectOption(id, option) {
    const lr = await this.learnCapture(id, 'select');
    const r = await this.inFrame(id, `(async () => {${HELPERS}
      const el = find(${Number(id)});
      if (!el) return null;
      const want = clean(${JSON.stringify(String(option))}).toLowerCase();
      const pick = (list, txt) => list.find((o) => txt(o).toLowerCase() === want) || list.find((o) => txt(o).toLowerCase().startsWith(want)) || list.find((o) => txt(o).toLowerCase().includes(want));
      const label = nameOf(el);
      if (el.tagName === 'SELECT') {
        const opts = [...el.options];
        const o = pick(opts, (x) => clean(x.text)) || opts.find((x) => x.value.toLowerCase() === want);
        if (!o) return { error: 'No option matches "' + want + '". The options are: ' + opts.slice(0, 40).map((x) => clean(x.text)).join(' | ') };
        el.focus();
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, o.value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { label, done: clean(o.text) };
      }
      const before = new Set([...document.querySelectorAll('li,[data-value]')].filter(visible));
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      press(el);
      let opts = [];
      for (let t = 0; t < 20; t++) {
        await new Promise((res) => setTimeout(res, 100));
        const ctl = document.getElementById(el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || '-');
        opts = [...(ctl || document).querySelectorAll('[role=option],[role=menuitemradio],[role=menuitem],[role=treeitem]')].filter(visible);
        if (!opts.length) opts = [...document.querySelectorAll('li,[data-value]')].filter((e) => visible(e) && !before.has(e));
        const o = pick(opts, (x) => clean(x.innerText || x.getAttribute('aria-label')));
        if (o) { o.scrollIntoView({ block: 'nearest', behavior: 'instant' }); press(o); return { label, done: clean(o.innerText || o.getAttribute('aria-label')).slice(0, 80) }; }
      }
      if (opts.length) return { error: 'The list opened but no option matches "' + want + '". The options are: ' + opts.slice(0, 40).map((x) => clean(x.innerText).slice(0, 60)).join(' | ') };
      return { error: 'Clicked it, but no list of options appeared. Take a snapshot: the options may need typing first, or a click on an option by its number.' };
    })()`);
    if (r === null) throw new Error(`No element with id ${id}. Take a new snapshot.`);
    if (r.error) throw new Error(r.error);
    this.note(`choose "${r.done}" in "${r.label || 'dropdown'}"`);
    this.learnCommit(lr, { option: r.done });
    if (r.label) this.record({ do: 'type', label: r.label, value: r.done });
    return `Chose "${r.done}" in [${id}]`;
  }

  // Fill several fields in one go: text boxes are typed into, dropdowns get the option, checkboxes are set to true/false.
  async fillForm(fields, submit) {
    if (!Array.isArray(fields) || !fields.length) throw new Error('Give fields as a list of { field or id, value }.');
    const out = [];
    for (const f of fields.slice(0, 40)) {
      try {
        if (f._err) throw new Error(f._err);
        const kind = await this.inFrame(f.id, `(() => { const el = document.querySelector('[data-sqiril-id="${Number(f.id)}"]'); if (!el) return null; return el.tagName === 'SELECT' || el.getAttribute('role') === 'combobox' && !('value' in el) ? 'select' : (el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type)) || /^(checkbox|switch|radio|menuitemcheckbox)$/.test(el.getAttribute('role') || '') ? 'check' : 'text'; })()`);
        if (kind === null) throw new Error(`no element ${f.id}`);
        const v = f.value;
        out.push(kind === 'select' ? await this.selectOption(f.id, String(v))
          : kind === 'check' ? await this.setChecked(f.id, v === true || /^(true|yes|on|1|check(ed)?)$/i.test(String(v).trim()))
          : await this.type(f.id, String(v ?? '')));
      } catch (e) { out.push(`[${f.field || f.id}] failed: ${String(e.message || e)}`); }
    }
    if (submit != null) { try { out.push(await this.click(submit)); } catch (e) { out.push(`Submit [${submit}] failed: ${String(e.message || e)}`); } }
    return out.join('\n');
  }

  // Scroll the page, or the panel that holds element `id`. When the page itself cannot move (mail, chat and dashboard
  // apps scroll inside a panel), the biggest scrollable panel in view is scrolled instead.
  async scroll(direction, id) {
    const dir = direction === 'up' ? -1 : 1;
    const r = await this.inFrame(id, `(() => {
      const dir = ${dir}, id = ${id == null ? 'null' : Number(id)};
      const can = (e) => /(auto|scroll|overlay)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 4;
      const room = (e) => dir > 0 ? e.scrollTop + e.clientHeight < e.scrollHeight - 2 : e.scrollTop > 0;
      let target = null;
      if (id != null) {
        const el = document.querySelector('[data-sqiril-id="' + id + '"]');
        if (!el) return { error: 'No element with id ' + id + '. Take a new snapshot.' };
        for (let p = el; p && p !== document.body && p !== document.documentElement; p = p.parentElement) if (can(p)) { target = p; break; }
      }
      const se = document.scrollingElement || document.documentElement;
      const locked = /hidden|clip/.test(getComputedStyle(document.body).overflowY + getComputedStyle(document.documentElement).overflowY);
      if (!target && (locked || !(dir > 0 ? se.scrollTop + innerHeight < se.scrollHeight - 2 : se.scrollTop > 0))) {
        let area = 0;
        for (const e of document.querySelectorAll('div,main,section,ul,ol,article,aside,table,tbody')) {
          if (e.scrollHeight <= e.clientHeight + 4 || !can(e) || !room(e)) continue;
          const b = e.getBoundingClientRect(), v = Math.max(0, Math.min(b.bottom, innerHeight) - Math.max(b.top, 0)) * Math.max(0, Math.min(b.right, innerWidth) - Math.max(b.left, 0));
          if (v > area) { area = v; target = e; }
        }
      }
      const el = target || se, before = el.scrollTop;
      el.scrollBy({ top: dir * (target ? el.clientHeight : innerHeight) * 0.8, behavior: 'instant' });
      return { moved: el.scrollTop !== before, panel: !!target };
    })()`);
    if (r.error) throw new Error(r.error);
    if (!r.moved) return `Could not scroll ${direction}: already at the ${dir > 0 ? 'bottom' : 'top'}. Do not scroll this way again; read what is shown or try another approach.`;
    return `Scrolled ${r.panel ? 'the panel ' : ''}${direction}`;
  }

  async back() {
    if (this.wc.navigationHistory.canGoBack()) this.wc.navigationHistory.goBack();
    return 'Went back';
  }

  // Waits up to `ms`, but returns as soon as the page has finished loading and stopped changing for a moment,
  // so asking for 8 seconds on a page that is ready after 1 does not cost 8 seconds.
  async wait(ms) {
    const max = Math.max(0, Math.min(Number(ms) || 0, 10000)), t0 = Date.now();
    await sleep(Math.min(300, max));
    await this.waitWhileLoading(Math.max(0, max - (Date.now() - t0)));
    const left = max - (Date.now() - t0);
    let settled = false;
    if (left > 400) {
      settled = await withTimeout(this.wc.executeJavaScript(`new Promise((res) => {
        let t; const done = (v) => { mo.disconnect(); clearTimeout(t); clearTimeout(cap); res(v); };
        const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => done(true), 800); });
        const cap = setTimeout(() => done(false), ${left});
        t = setTimeout(() => done(true), 800);
        mo.observe(document, { childList: true, subtree: true, characterData: true });
      })`), left + 500).catch(() => false);
    }
    const took = Date.now() - t0;
    return `Waited ${took} ms${settled && took < max ? ' (the page had finished loading and stopped changing, so it did not wait the full time)' : ''}`;
  }

  /**
   * Wait until something happens on the page, and no longer: `text` appears, `gone` disappears, element `id` appears or goes, or
   * (`settled`) the page stops changing, for a streamed reply. Checked every half second for up to `timeout_s` (max 600). `shouldStop`
   * ends it early (the user pressed Stop). Returns what happened, in words.
   */
  async waitUntil({ text = '', gone = '', id = null, id_gone = false, settled = false, timeout_s = 900, ask_after_s = 90 } = {}, shouldStop = () => false, checkIn = null) {
    const max = Math.max(1, Math.min(Number(timeout_s) || 900, 3600)) * 1000, t0 = Date.now();
    const low = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const want = low(text), lose = low(gone);
    if (!want && !lose && id == null && !settled) throw new Error('Say what to wait for: text (appears), gone (disappears), id (an element), or settled: true (the page stops changing).');
    const probe = `(() => { const t = document.body ? document.body.innerText.toLowerCase().replace(/\\s+/g, ' ') : '';
      const el = ${id == null ? 'null' : `document.querySelector('[data-sqiril-id="${Number(id)}"]')`};
      const shown = !!(el && el.isConnected && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
      return { has: ${JSON.stringify(want)} ? t.includes(${JSON.stringify(want)}) : null, lost: ${JSON.stringify(lose)} ? !t.includes(${JSON.stringify(lose)}) : null, shown, size: t.length, sig: t.length + ':' + t.slice(-400) }; })()`;
    let lastSig = '', stableSince = Date.now(), met = '', checks = 0;
    // After 90 s, and every 5 minutes after "Keep waiting", the user is asked whether it is done; the question closes if the wait ends first.
    const what = [want && `"${text}" to show`, lose && `"${gone}" to go away`, id != null && `element ${id} to ${id_gone ? 'go away' : 'show'}`, settled && 'the page to stop changing'].filter(Boolean).join(' and ');
    let asking = null, said = '', nextAsk = max >= 600_000 || ask_after_s < 90 ? Math.max(1, Number(ask_after_s) || 90) * 1000 : Infinity, quiet = false;
    try {
    while (Date.now() - t0 < max) {
      if (shouldStop()) return `Stopped waiting after ${Math.round((Date.now() - t0) / 1000)} s: the user pressed Stop.`;
      const el = Date.now() - t0;
      if (checkIn && !asking && !quiet && el >= nextAsk) { asking = checkIn(what, el / 1000); asking.answer.then((a) => { said = a; }); }
      if (said) {
        if (said === 'wait') { asking = null; said = ''; nextAsk = el + 300_000; }
        else if (said === 'none' || said === 'closed') { asking = null; said = ''; quiet = true; }
        else { const a = said; asking = null; return checkIn.result(a, what, el / 1000); }
      }
      let r = null;
      try { r = await withTimeout(this.wc.executeJavaScript(probe), 4000); } catch { /* the page is navigating: try again */ }
      checks++;
      if (r) {
        if (r.sig !== lastSig) { lastSig = r.sig; stableSince = Date.now(); }
        const ok = (!want || r.has) && (!lose || r.lost) && (id == null || r.shown !== !!id_gone);
        // settled alone: quiet for 3 s; with a condition: the condition, then quiet for 2 s (a reply that is still being written)
        const quiet = Date.now() - stableSince >= (want || lose || id != null ? 2000 : 3000);
        if (ok && (!settled || quiet)) {
          try { if (!this.isPrivate && Date.now() - t0 >= 4000) (this.waits ||= []).push({ host: this.hostOf(this.wc.getURL()), text: want ? text : '', gone: lose ? gone : '', settled: !!settled, secs: Math.round((Date.now() - t0) / 1000) }); } catch { /* no page */ }
          met = [want && `"${text}" appeared`, lose && `"${gone}" is gone`, id != null && `element ${id} ${id_gone ? 'is gone' : 'is shown'}`, settled && 'the page stopped changing'].filter(Boolean).join(', ');
          break;
        }
      }
      await sleep(500);
    }
    } finally { asking?.close(); }
    const secs = Math.round((Date.now() - t0) / 1000);
    return met ? `Done waiting after ${secs} s: ${met}.` : `Waited the full ${secs} s and it did not happen (${[want && `"${text}" has not appeared`, lose && `"${gone}" is still there`, id != null && `element ${id} ${id_gone ? 'is still shown' : 'is not shown'}`, settled && 'the page kept changing'].filter(Boolean).join(', ')}). Look at the page below and decide: wait again, or tell the user.`;
  }

}

