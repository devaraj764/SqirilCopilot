// Random draws for choosing between flows that do the same task (Thompson sampling); chooseAmongFlows in site-packs.js uses them.
export const rng = { next: Math.random }; // replaceable in tests
export const gauss = () => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
export function gamma(k) { // Marsaglia-Tsang, k >= 1
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) { let x, v; do { x = gauss(); v = 1 + c * x; } while (v <= 0); v = v * v * v; const u = rng.next(); if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v; }
}
export const beta = (a, b) => { const x = gamma(a), y = gamma(b); return x / (x + y); };
/** Beta(successes + prior, fails + 1): your own flows start ahead, a flow on trial starts level. */
export const flowDraw = (f) => beta((Number(f.meta?.successes) || 0) + (f.source === 'user' ? 3 : 1), (Number(f.meta?.fails) || 0) + 1);
