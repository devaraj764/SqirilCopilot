// What one run teaches about a site, read from what the core saw (not from a model): how a long wait ended, and where the Copilot
// got stuck or needed the user. Each lesson is a tip in the site's TIPS.md, so it reaches the next task on that site through the
// same prompt as every other tip, and the person can read, edit or delete it in Site packs. Nothing here costs a model call.
const one = (t, n) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Tips from a run: { host, tip } pairs. `ok` decides what is safe to learn: a wait that ended a task that failed proves nothing. */
export function lessonsFrom({ waits = [], trouble = [], ok = false }) {
  const out = [], seen = new Set();
  const add = (host, tip) => { const k = `${host}|${tip.toLowerCase()}`; if (host && !seen.has(k)) { seen.add(k); out.push({ host, tip }); } };
  if (ok) for (const w of waits) {
    if (!w.host || !(w.text || w.gone || w.settled)) continue;
    // A done signal needs a real condition; "the page stopped changing" alone says nothing about this site.
    if (w.text) add(w.host, `When waiting for a result here, it is done when "${one(w.text, 60)}" appears (about ${w.secs} s last time): wait for that text instead of a fixed time.`);
    else if (w.gone) add(w.host, `When waiting for a result here, it is done when "${one(w.gone, 60)}" goes away (about ${w.secs} s last time): wait for that instead of a fixed time.`);
  }
  for (const t of trouble) if (t.host && t.what) add(t.host, `Known trouble: ${one(t.what, 160)}. Try another way first, or ask the user early.`);
  return out;
}

/** Save the lessons as tips (never for a private tab: the caller leaves those lists empty). Returns what was newly learned. */
export function learnLessons(run, addTip) {
  const added = [];
  for (const l of lessonsFrom(run)) { try { if (addTip(l.host, l.tip, { quiet: false })) added.push(l); } catch { /* a tip that cannot be saved is not worth a failed run */ } }
  return added;
}
