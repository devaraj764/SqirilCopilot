// Decides whether a finished task would make a usable flow (learn.js then asks the AI whether it is worth saving).
// It qualifies only when it finished, took real page actions, mostly on one site, without wandering, and no flow already did it.

/** Would this run make a usable flow? Returns the reason it would not, or ''. */
export function unfit({ ok, trace, commands, usedFlow, isPrivate }) {
  if (!ok) return 'did not finish';
  if (isPrivate) return 'private tab';
  if (usedFlow) return 'a flow already does it';
  const steps = dedupe(trace);
  const acts = steps.filter((t) => !/^go to /.test(t.step)).length + (commands?.length || 0);
  if (acts < 2) return 'too few actions';
  if (steps.length > 40) return 'too long to repeat reliably';
  if (steps.length) {
    const top = primaryHost(steps);
    if (steps.filter((t) => String(t.host).replace(/^www\./, '') === top).length / steps.length < 0.6) return 'spread over many sites';
  }
  return '';
}

const dedupe = (trace) => { const out = []; for (const t of trace || []) { const l = out[out.length - 1]; if (!l || l.host !== t.host || l.step !== t.step) out.push(t); } return out; };
const primaryHost = (steps) => { const c = {}; for (const t of steps) c[t.host] = (c[t.host] || 0) + 1; return (Object.keys(c).sort((a, b) => c[b] - c[a])[0] || '').replace(/^www\./, ''); };
