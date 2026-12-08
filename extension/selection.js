// Sqiril Copilot: the floating bar over selected text, and the answer card under it. Runs in every web page.
// (Ported from SqirilBrowser's page script. Where that talked to the app through Electron IPC, this talks to the extension's
// background through chrome.runtime messages, which forwards to the local core.)
(() => {
  if (window.top !== window || !/^https?:$/.test(location.protocol) || window.__sqirilSel) return;
  window.__sqirilSel = true;
  const handlers = new Map();
  const page = () => ({ title: document.title, url: location.href });
  const toastNow = (text, busy = false) => handlers.get('page:toast')?.(null, { text, busy });
  const quoteOf = (sel) => `> ${sel.replace(/\n/g, '\n> ')}\n\n— ${document.title} (${location.href})`;
  const highlightLink = (url, text) => {
    const words = text.replace(/\s+/g, ' ').trim().split(' ');
    const enc = (x) => encodeURIComponent(x).replace(/-/g, '%2D');
    const frag = words.length > 10 ? `${enc(words.slice(0, 5).join(' '))},${enc(words.slice(-5).join(' '))}` : enc(words.join(' '));
    return url.replace(/#.*$/, '') + '#:~:text=' + frag;
  };
  const ipcRenderer = {
    invoke: (ch, ...a) => chrome.runtime.sendMessage({ type: 'sel', ch, args: a, page: page() }),
    send: async (ch, ...a) => {
      if (ch === 'sel:act') {
        const [act, text] = a;
        try {
          if (act === 'copy') { await navigator.clipboard.writeText(text); return toastNow('Copied'); }
          if (act === 'quote') { await navigator.clipboard.writeText(quoteOf(text)); return toastNow('Copied as a quote with its source'); }
          if (act === 'link') { await navigator.clipboard.writeText(highlightLink(location.href, text)); return toastNow('Link to this text copied: it opens here, highlighted'); }
        } catch { return toastNow('Could not copy: the page does not allow it'); }
      }
      try { const r = await chrome.runtime.sendMessage({ type: 'sel', ch, args: a, page: page() }); if (r?.toast) toastNow(r.toast); } catch { /* the extension was reloaded */ }
    },
    on: (ch, fn) => handlers.set(ch, fn),
  };
  chrome.runtime.onMessage.addListener((m) => { if (m?.type === 'page') handlers.get(m.ch)?.(null, m.data); });
  // It lives in a closed shadow root (the page cannot style or read it) and only sends the selected text when you click.
  const ICON = {
    ask: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    explain: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    summarize: '<path d="M3 5h18M3 12h12M3 19h8"/>',
    translate: '<path d="m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  };
  // Built with DOM calls, not innerHTML: sites with Trusted Types (YouTube, Gmail, LinkedIn…) block innerHTML from strings.
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (k) => {
    const el = document.createElementNS(NS, 'svg');
    for (const [a, v] of Object.entries({ viewBox: '0 0 24 24', width: '14', height: '14', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) el.setAttribute(a, v);
    for (const [, tag, attrs] of ICON[k].matchAll(/<(\w+)([^>]*)\/>/g)) {
      const c = document.createElementNS(NS, tag);
      for (const [, a, v] of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) c.setAttribute(a, v);
      el.append(c);
    }
    return el;
  };
  const CSS = `:host{all:initial}
    .bar,.pop,.toast{position:fixed;z-index:2147483647;font:500 12.5px/1 system-ui,-apple-system,"Segoe UI",sans-serif;color:#18181b;background:#fff;border:1px solid #e4e4e7;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.14),0 2px 6px rgba(0,0,0,.06)}
    .bar{display:flex;gap:2px;padding:4px;animation:in .12s ease-out}
    @keyframes in{from{opacity:0;transform:translateY(3px)}}
    button{all:unset;display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:8px;cursor:default;white-space:nowrap}
    button:hover,button:focus-visible{background:#f4f4f5}
    .sep{width:1px;margin:4px 2px;background:#e4e4e7}
    .pop{display:grid;min-width:200px;max-height:320px;overflow:auto;padding:4px}
    .pop button{padding:7px 10px}.pop .lab{padding:6px 10px 4px;color:#71717a;font-size:11px}
    .pop .danger{color:#dc2626}
    .card{position:fixed;z-index:2147483647;display:grid;grid-template-columns:minmax(0,1fr);gap:0;box-sizing:border-box;width:min(440px,calc(100vw - 16px));font:400 13.5px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:#18181b;background:#fff;border:1px solid #e4e4e7;border-radius:14px;box-shadow:0 12px 32px rgba(0,0,0,.16),0 2px 6px rgba(0,0,0,.06);animation:in .12s ease-out;overflow:hidden}
    .hd{display:flex;align-items:center;gap:8px;padding:8px 8px 8px 14px;border-bottom:1px solid #f4f4f5;font-weight:600;font-size:12.5px}
    .hd .q{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#71717a;font-weight:400}
    .bd{padding:10px 14px;max-height:340px;overflow:auto;white-space:normal}
    ::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-button{display:none}::-webkit-scrollbar-track{background:transparent}
    ::-webkit-scrollbar-thumb{background-color:rgba(128,128,128,.45);background-clip:padding-box;border:3px solid transparent;border-radius:999px}::-webkit-scrollbar-thumb:hover{background-color:rgba(128,128,128,.7)}
    .bd p{margin:0 0 8px}.bd ul{margin:0 0 8px;padding-left:18px}.bd li{margin:2px 0}.bd code{font-family:ui-monospace,monospace;font-size:12px;background:#f4f4f5;padding:1px 4px;border-radius:4px}
    .bd .err{color:#dc2626}.busy{display:flex;align-items:center;gap:8px;color:#71717a}
    .busy .spin{border-color:#d4d4d8;border-top-color:#18181b}
    .ft{display:flex;align-items:center;gap:4px;padding:6px 8px;border-top:1px solid #f4f4f5}
    .ft button{padding:5px 8px;font:500 12px/1 system-ui,sans-serif;color:#52525b}
    input.ask{all:unset;flex:1;min-width:0;padding:7px 10px;border:1px solid #e4e4e7;border-radius:8px;font:400 13px/1.2 system-ui,sans-serif}
    input.ask:focus{border-color:#a1a1aa;box-shadow:0 0 0 3px rgba(161,161,170,.25)}
    .x{padding:4px 6px!important;color:#71717a}
    @media (prefers-color-scheme: dark){.card{color:#fafafa;background:#18181b;border-color:#27272a}.hd,.ft{border-color:#27272a}.bd code{background:#27272a}.ft button{color:#d4d4d8}input.ask{border-color:#3f3f46}.busy .spin{border-color:#3f3f46;border-top-color:#fafafa}}
    .toast{left:50%;bottom:24px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:9px 14px;border-radius:999px;background:#18181b;color:#fafafa;border-color:#27272a}
    .spin{width:12px;height:12px;border:2px solid #71717a;border-top-color:#fafafa;border-radius:50%;animation:sp .7s linear infinite}@keyframes sp{to{transform:rotate(1turn)}}
    @media (prefers-color-scheme: dark){.bar,.pop{color:#fafafa;background:#18181b;border-color:#27272a}button:hover,button:focus-visible{background:#27272a}.sep{background:#27272a}.toast{background:#fafafa;color:#18181b;border-color:#e4e4e7}.spin{border-color:#a1a1aa;border-top-color:#18181b}}`;
  const LANGS = ['English', 'Hindi', 'Telugu', 'Tamil', 'Spanish', 'French', 'German', 'Japanese', 'Chinese', 'Arabic'];
  let selHost = null, selRoot = null, selText = '', enabled = null, enabledAt = 0, dismissedFor = '';
  const ensureRoot = () => {
    if (selHost?.isConnected) return selRoot;
    selHost = document.createElement('sqiril-selection'); selRoot = selHost.attachShadow({ mode: 'closed' });
    const st = document.createElement('style'); st.textContent = CSS; selRoot.append(st);
    (document.documentElement || document.body).append(selHost);
    return selRoot;
  };
  const clear = (cls) => { if (selRoot) for (const el of [...selRoot.querySelectorAll(cls)]) el.remove(); };
  const hideBar = () => clear('.bar, .pop');
  const isOn = async () => { if (enabled === null || Date.now() - enabledAt > 30000) { try { enabled = await ipcRenderer.invoke('sel:enabled'); if (typeof enabled !== 'boolean') enabled = true; } catch (e) { enabled = true; enabledAt = 0; console.debug('[Sqiril] could not read the selection-bar setting:', e); } enabledAt = Date.now(); } return enabled; };
  const editable = (n) => { const el = n && (n.nodeType === 1 ? n : n.parentElement); return !!el?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'); };
  const send = (act, extra) => { hideBar(); ipcRenderer.send('sel:act', act, selText, extra); };
  const btn = (label, icon, onClick, cls) => {
    const b = document.createElement('button'); b.type = 'button'; if (cls) b.className = cls;
    if (icon) b.append(svg(icon)); b.append(document.createTextNode(label));
    b.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); }); // keep the selection
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(b); });
    return b;
  };
  const popup = (anchor, items, title) => {
    clear('.pop');
    const r = anchor.getBoundingClientRect(), m = document.createElement('div'); m.className = 'pop';
    if (title) { const l = document.createElement('div'); l.className = 'lab'; l.textContent = title; m.append(l); }
    for (const [label, fn, cls] of items) m.append(btn(label, null, fn, cls));
    ensureRoot().append(m);
    const h = m.offsetHeight, w = m.offsetWidth;
    m.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    m.style.top = (r.bottom + 6 + h < innerHeight ? r.bottom + 6 : Math.max(8, r.top - h - 6)) + 'px';
  };
  // ---- the answer card: the result of Explain / Summarize / Translate / Ask, right under the selected text ----
  let selRect = null, selRange = null, ansSeq = 0, follow = null;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const inline = (t) => { // **bold** and `code` as real nodes
    const f = document.createDocumentFragment();
    for (const part of String(t).split(/(\*\*.+?\*\*|`[^`]+`)/g)) {
      if (!part) continue;
      if (/^\*\*.+\*\*$/.test(part)) f.append(el('b', '', part.slice(2, -2)));
      else if (/^`.+`$/.test(part)) f.append(el('code', '', part.slice(1, -1)));
      else f.append(document.createTextNode(part));
    }
    return f;
  };
  const md = (t) => { // just enough markdown for short answers: paragraphs, bullets, bold, code
    const f = document.createDocumentFragment(); let list = null;
    for (const raw of String(t).replace(/\r/g, '').split('\n')) {
      const line = raw.trim(), m = /^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
      if (m) { if (!list) { list = el('ul'); f.append(list); } const li = el('li'); li.append(inline(m[1])); list.append(li); continue; }
      list = null;
      if (line) { const p = el('p'); p.append(inline(line.replace(/^#+\s*/, ''))); f.append(p); }
    }
    return f;
  };
  const TITLE = { ask: 'Ask', explain: 'Explain', summarize: 'Summary', define: 'Meaning', translate: 'Translation', factcheck: 'Fact-check' };
  const closeCard = () => { ansSeq++; follow = null; clear('.card'); };
  const answer = async (act, extra = '', question = '', past = []) => {
    hideBar(); clear('.card'); follow = null;
    const text = selText, rect = selRect, range = selRange;
    if (!text || !rect) return;
    const c = document.createElement('div'); c.className = 'card';
    const hd = document.createElement('div'); hd.className = 'hd';
    hd.append(document.createTextNode(act === 'translate' ? `Translation · ${extra}` : TITLE[act] || 'Sqiril'), Object.assign(document.createElement('span'), { className: 'q', textContent: '“' + text.replace(/\s+/g, ' ').slice(0, 80) + '”' }));
    const x = btn('✕', null, closeCard, 'x'); x.title = 'Close (Esc)'; hd.append(x);
    const bd = document.createElement('div'); bd.className = 'bd';
    const ft = document.createElement('div'); ft.className = 'ft';
    c.append(hd, bd, ft);
    const askBox = (ph, onAsk) => {
      const i = document.createElement('input'); i.className = 'ask'; i.placeholder = ph;
      i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && i.value.trim()) onAsk(i.value.trim()); if (e.key === 'Escape') closeCard(); });
      for (const t of ['keyup', 'keypress', 'mousedown', 'mouseup']) i.addEventListener(t, (e) => e.stopPropagation());
      return i;
    };
    ensureRoot().append(c);
    // Pinned to the selected text: re-measured from the text's range on every scroll, including scrolls inside panels
    // (LinkedIn, Gmail and YouTube scroll an inner element, not the page). Below the text, or above it if there is no
    // room; the side is chosen when the content changes, not while scrolling, so the card doesn't jump.
    let side = 'below', last = rect;
    const place = (reflow = true) => {
      const now = range?.getBoundingClientRect();
      const r = now && (now.width || now.height) ? now : last; last = r;
      const w = c.offsetWidth, h = c.offsetHeight;
      if (reflow) side = r.bottom + 8 + h <= innerHeight || r.top - h - 8 < 0 ? 'below' : 'above';
      c.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
      c.style.top = (side === 'below' ? r.bottom + 8 : r.top - h - 8) + 'px';
    };
    follow = () => { if (c.isConnected) place(false); else follow = null; };
    if (act === 'ask' && !question) {
      const i = askBox('Ask anything about this text…', (q) => answer('ask', '', q, past));
      bd.append(i); place(); setTimeout(() => i.focus(), 0); return;
    }
    { const busy = el('div', 'busy'); busy.append(el('span', 'spin'), 'Thinking…'); bd.replaceChildren(busy); }
    place();
    const seq = ++ansSeq;
    let r;
    try { r = await ipcRenderer.invoke('sel:answer', { act, text, extra, question, past }); } catch (e) { r = { ok: false, error: String(e.message || e) }; }
    if (seq !== ansSeq || !c.isConnected) return; // closed, or another question was asked meanwhile
    if (!r?.ok) bd.replaceChildren(el('p', 'err', r?.error || 'No answer.'));
    else bd.replaceChildren(md(r.text));
    // Width follows the answer: a one-liner gets a narrow card, a long answer (or one with long lines) a wide one.
    if (r?.ok) {
      const t = String(r.text), longest = Math.max(...t.split('\n').map((l) => l.length));
      const want = Math.round(Math.max(300, Math.min(680, 240 + Math.sqrt(t.length) * 12, Math.max(300, longest * 7.2))));
      c.style.width = `min(${want}px, calc(100vw - 16px))`;
    }
    const said = question ? [...past, { q: question, a: r?.text || '' }] : [...past, { q: TITLE[act] || act, a: r?.text || '' }];
    ft.append(
      askBox('Ask a follow-up…', (q) => answer('ask', '', q, said.slice(-4))),
      btn('Copy', null, () => { if (r?.text) ipcRenderer.send('sel:act', 'copy', r.text); }),
      btn('Open in chat', null, () => { closeCard(); ipcRenderer.send('sel:act', act === 'ask' ? 'ask' : act, text, extra); }),
    );
    place();
  };
  // A right-click menu item asked for an answer about the current selection.
  ipcRenderer.on('sel:inline', (_, m) => {
    const s = getSelection();
    if (s && !s.isCollapsed && s.rangeCount) { selText = String(s).trim().slice(0, 6000); selRange = s.getRangeAt(0).cloneRange(); selRect = selRange.getBoundingClientRect(); }
    if (m && TITLE[m.act]) answer(m.act, m.extra || '');
  });

  const showBar = async () => {
    const s = getSelection();
    const text = s && !s.isCollapsed ? String(s).trim() : '';
    if (!text || text.length < 2 || editable(s.anchorNode) || !s.rangeCount) return hideBar();
    if (text === dismissedFor || !(await isOn())) return;
    const range = s.getRangeAt(0).cloneRange(), rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    selText = text.slice(0, 6000); selRect = rect; selRange = range;
    hideBar();
    const bar = document.createElement('div'); bar.className = 'bar';
    const few = text.split(/\s+/).length <= 3;
    bar.append(
      btn('Ask', 'ask', () => answer('ask')),
      btn('Explain', 'explain', () => answer('explain')),
      few ? btn('Define', 'summarize', () => answer('define')) : btn('Summarize', 'summarize', () => answer('summarize')),
      btn('Translate', 'translate', (b) => popup(b, LANGS.map((l) => [l, () => answer('translate', l)]), 'Translate to')),
      Object.assign(document.createElement('span'), { className: 'sep' }),
      btn('', 'copy', () => send('copy')),
      btn('', 'more', (b) => popup(b, [
        ['Search the web', () => send('search')], ['Fact-check', () => answer('factcheck')],
        ['Copy link to this text', () => send('link')], ['Copy as quote with source', () => send('quote')], ['Save to Brain', () => send('brain')],
        ['Not now', () => { dismissedFor = selText; hideBar(); }], ['Turn off this bar', () => { enabled = false; hideBar(); ipcRenderer.send('sel:off'); }, 'danger'],
      ])),
    );
    bar.children[bar.children.length - 2].title = 'Copy'; bar.lastChild.title = 'More';
    ensureRoot().append(bar);
    const w = bar.offsetWidth, h = bar.offsetHeight;
    bar.style.left = Math.max(8, Math.min(rect.left + rect.width / 2 - w / 2, innerWidth - w - 8)) + 'px';
    bar.style.top = (rect.top - h - 8 > 8 ? rect.top - h - 8 : Math.min(rect.bottom + 8, innerHeight - h - 8)) + 'px';
  };
  let selTimer = 0;
  const later = () => { clearTimeout(selTimer); selTimer = setTimeout(showBar, 30); };
  document.addEventListener('mouseup', (e) => { if (e.button === 0 && !e.composedPath().includes(selHost)) later(); }, true);
  document.addEventListener('keyup', (e) => { if (e.shiftKey || e.key === 'Shift' || ((e.ctrlKey || e.metaKey) && e.key === 'a')) later(); }, true);
  document.addEventListener('mousedown', (e) => { if (!selHost || !e.composedPath().includes(selHost)) { hideBar(); closeCard(); } }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { hideBar(); closeCard(); } }, true);
  document.addEventListener('selectionchange', () => { if (getSelection()?.isCollapsed) hideBar(); });
  window.addEventListener('scroll', () => { hideBar(); follow?.(); }, true); // capture: sees scrolls of inner panels too
  window.addEventListener('resize', () => follow?.());
  window.addEventListener('blur', hideBar);

  // Short messages from Sqiril about what just happened on this page ("Link copied", "Rewriting…").
  let toastTimer = 0;
  ipcRenderer.on('page:toast', (_, m) => {
    if (!m || typeof m.text !== 'string') return;
    clear('.toast');
    const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status');
    if (m.busy) t.append(Object.assign(document.createElement('span'), { className: 'spin' }));
    t.append(document.createTextNode(m.text.slice(0, 200)));
    ensureRoot().append(t);
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), m.busy ? 60000 : 2800);
  });
})();
