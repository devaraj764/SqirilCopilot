// Sqiril Copilot: what shows on the web page itself, so you always know who has the tab.
//   working  a glowing theme-coloured border around the window and a bar with Pause and Take over
//   paused   the border stops moving; the tab is yours until you press Resume
//   waiting  the Copilot needs you (an approval or a question): no animation, a calm bar that says what it needs and opens the chat
//   done     the task ended: "this tab is yours", then everything goes away by itself
// It lives in a closed shadow root (the page cannot read or style it) and is built with DOM calls, not innerHTML (Trusted Types).
(() => {
  if (window.top !== window || !/^https?:$/.test(location.protocol) || window.__sqirilOverlay) return;
  window.__sqirilOverlay = true;

  // The theme colour of the app (--primary in window/src/index.css).
  const CSS = `
    :host{all:initial}
    .edge,.halo{position:fixed;inset:0;pointer-events:none;overflow:hidden;box-sizing:border-box;
      -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}
    .edge{z-index:2147483646;padding:3px}
    .halo{z-index:2147483645;padding:10px;filter:blur(9px);opacity:.75}
    .spin{position:absolute;left:50%;top:50%;width:220vmax;height:220vmax;margin:-110vmax 0 0 -110vmax;
      background:conic-gradient(from 0deg,rgba(252,106,45,.15),#fc6a2d 12%,#ffc2a1 22%,#fc6a2d 32%,rgba(252,106,45,.15) 50%,rgba(252,106,45,.15) 62%,#fc6a2d 78%,#ffc2a1 88%,rgba(252,106,45,.15));animation:turn 5s linear infinite}
    .paused .spin{animation:none;background:#fc6a2d;opacity:.7}
    .waiting .spin{animation:none;background:#fc6a2d;opacity:.35}
    .waiting.halo{display:none}
    @keyframes turn{to{transform:rotate(360deg)}}
    @media (prefers-reduced-motion:reduce){.spin{animation:none}}
    .bar{position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;gap:8px;max-width:min(560px,92vw);padding:5px 6px 5px 12px;font:500 12.5px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;color:#18181b;background:#fff;border:1px solid #fc6a2d;border-radius:999px;box-shadow:0 0 0 3px rgba(252,106,45,.18),0 6px 20px rgba(0,0,0,.18);pointer-events:auto;animation:in .18s ease-out}
    .bar.waiting{border-color:#e4e4e7;box-shadow:0 6px 20px rgba(0,0,0,.18)}
    .bar.done{padding-right:12px;animation:in .18s ease-out,out .4s ease-in 3.6s forwards}
    @keyframes in{from{opacity:0;transform:translate(-50%,-6px)}}
    @keyframes out{to{opacity:0}}
    .txt{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .txt i{font-style:normal;font-weight:400;color:#52525b}
    .dot{flex:none;width:8px;height:8px;border-radius:50%;background:#fc6a2d;animation:pulse 1.4s ease-in-out infinite}
    .bar.paused .dot,.bar.waiting .dot{animation:none}
    .bar.done .dot{animation:none;background:#16a34a}
    @keyframes pulse{50%{opacity:.35}}
    button{all:unset;flex:none;cursor:pointer;padding:5px 10px;border-radius:999px;border:1px solid #e4e4e7;background:#fafafa;font:inherit;font-size:12px}
    button:hover{background:#f4f4f5}
    button.go{background:#fc6a2d;color:#fff;border-color:#fc6a2d}
    button.go:hover{background:#e85a1f}
  `;
  let host = null, root = null, edge = null, halo = null, bar = null, gone = 0;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const ensure = () => {
    if (host) return;
    host = document.createElement('sqiril-overlay');
    root = host.attachShadow({ mode: 'closed' });
    const st = document.createElement('style'); st.textContent = CSS; root.append(st);
    (document.documentElement || document).append(host);
  };
  const act = (a) => { try { chrome.runtime.sendMessage({ type: 'overlay-act', act: a }); } catch { /* the extension was reloaded */ } };
  const clear = () => { clearTimeout(gone); edge?.remove(); halo?.remove(); bar?.remove(); edge = halo = bar = null; };

  const show = (state, text, outcome) => {
    clear();
    if (!state || state === 'off') return;
    ensure();
    bar = el('div', 'bar ' + state);
    const msg = el('span', 'txt');
    const btn = (label, a, cls) => { const b = el('button', cls || '', label); b.onclick = () => act(a); return b; };
    if (state === 'working') {
      msg.textContent = 'Sqiril is controlling this tab';
      bar.append(el('span', 'dot'), msg, btn('Pause', 'pause'), btn('Take over', 'takeover'));
    } else if (state === 'paused') {
      msg.textContent = 'Paused. You have control of this tab.';
      bar.append(el('span', 'dot'), msg, btn('Resume', 'resume', 'go'));
    } else if (state === 'waiting') {
      msg.textContent = 'Sqiril needs you';
      if (text) { const i = el('i', '', ': ' + String(text).replace(/\s+/g, ' ').slice(0, 90)); msg.append(i); }
      bar.append(el('span', 'dot'), msg, btn('Open chat', 'chat', 'go'));
    } else if (state === 'done') {
      msg.textContent = outcome === 'stopped' ? 'Stopped. This tab is yours.' : 'Sqiril is done. This tab is yours.';
      bar.append(el('span', 'dot'), msg);
      gone = setTimeout(clear, 4000);
    }
    if (state !== 'done') {
      edge = el('div', 'edge ' + state); edge.append(el('div', 'spin'));
      halo = el('div', 'halo ' + state); halo.append(el('div', 'spin'));
      root.append(halo, edge);
    }
    root.append(bar);
  };

  chrome.runtime.onMessage.addListener((m, _s, reply) => {
    if (m?.type !== 'overlay' || m.op !== 'control') return;
    show(m.state, m.text, m.outcome);
    reply(true);
  });
  // A page that loads while the Copilot is working here (a click that went to another address) gets the bar back.
  try { chrome.runtime.sendMessage({ type: 'overlay-hello' }).then((r) => { if (r?.state) show(r.state, r.text); }, () => {}); } catch { /* the extension was reloaded */ }
})();
