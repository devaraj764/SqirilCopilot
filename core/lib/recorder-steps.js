// What a recording is made of: turning watched events into steps, and steps into text. Plain module, no Electron.

/** Merge typed characters into one text step, wheel ticks into one scroll, and a second click on the same spot into a double click. */
export function addStep(steps, ev) {
  const last = steps[steps.length - 1];
  if (ev.k === 'text') {
    if (ev.secret) { if (!last || last.k !== 'secret') steps.push({ k: 'secret' }); return; }
    if (last && last.k === 'text') last.text += ev.text; else steps.push({ k: 'text', text: ev.text });
  } else if (ev.k === 'key') {
    if (ev.secret) return;
    steps.push({ k: 'key', key: ev.key });
  } else if (ev.k === 'scroll') {
    if (last && last.k === 'scroll') last.dy += ev.dy; else steps.push({ k: 'scroll', dy: ev.dy, vw: ev.vw, vh: ev.vh });
  } else if (ev.k === 'click') {
    if (ev.n >= 2 && last && last.k === 'click' && Math.abs(last.x - ev.x) < 6 && Math.abs(last.y - ev.y) < 6) { last.double = true; return; }
    const s = { k: 'click', x: ev.x, y: ev.y, vw: ev.vw, vh: ev.vh };
    if (ev.label) s.label = ev.label;
    if (ev.tag) s.tag = ev.tag;
    if (ev.right) s.right = true;
    steps.push(s);
  } else if (ev.k === 'page') steps.push({ k: 'page', url: ev.url });
}

/** The recording as numbered plain-text steps, for the agent to read. */
export function describe(steps) {
  const out = steps.map((s, i) => {
    const n = `${i + 1}. `;
    if (s.k === 'click') return `${n}${s.right ? 'Right-click' : s.double ? 'Double-click' : 'Click'}${s.label ? ` "${s.label}"` : s.tag ? ` (${s.tag}, no name)` : ''} at (${s.x}, ${s.y}) of a ${s.vw}x${s.vh} page`;
    if (s.k === 'text') return `${n}Type ${JSON.stringify(s.text)}`;
    if (s.k === 'key') return `${n}Press ${s.key}`;
    if (s.k === 'scroll') return `${n}Scroll ${s.dy > 0 ? 'down' : 'up'} ${Math.abs(s.dy)} px`;
    if (s.k === 'secret') return `${n}Type a password (not recorded: the user types it)`;
    if (s.k === 'page') return `${n}(the page changed to ${s.url})`;
    return n + s.k;
  });
  return out.join('\n') || '(nothing was recorded)';
}

export const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'recording';
