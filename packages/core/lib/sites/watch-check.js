// Page watchers, the part with no Electron: reading a number out of text and deciding whether a check should notify the user.
// A watcher looks at a whole page or one part of it and fires when the text changes, when a text appears or goes away, or when the
// first number in it goes below or above a value. No AI is used: the same page gives the same answer.

export const KINDS = ['change', 'contains', 'gone', 'below', 'above'];
export const EVERY = { 15: 'Every 15 minutes', 60: 'Hourly', 360: 'Every 6 hours', 1440: 'Daily' };

export const norm = (s) => String(s ?? '').replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();

/** The first number in the text: "₹2,49,999" -> 249999, "$1,299.50" -> 1299.5, "1.299,00 €" -> 1299, "12 left" -> 12. */
export function parseNumber(text) {
  const m = /\d(?:[\d.,   ]*\d)?/.exec(String(text ?? ''));
  if (!m) return null;
  let s = m[0].replace(/[   ]/g, '');
  const dot = s.lastIndexOf('.'), comma = s.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) s = dot > comma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.'); // the last one is the decimal mark
  else if (comma >= 0) s = /,\d{1,2}$/.test(s) && (s.match(/,/g) || []).length === 1 ? s.replace(',', '.') : s.replace(/,/g, '');
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, ''); // 1.299.000; a single dot is a decimal mark
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Lines of `now` that were not in `before`. With `numbersToo` false (whole-page watchers), a line that differs from an old one only
 * in its digits ("Updated 7 min ago", a clock, a view count) does not count: those change on every load.
 */
export function addedLines(before, now, numbersToo = false) {
  const lines = norm(before).split('\n');
  const old = new Set(lines), shape = (l) => l.replace(/\d+/g, '#'), oldShapes = new Set(lines.map(shape));
  return norm(now).split('\n').filter((l) => l && !old.has(l) && (numbersToo || !oldShapes.has(shape(l))) && /\S/.test(l));
}

/** Whether the condition holds for this text (for 'change': whether it differs from the last text in a way that matters). */
export function holds(w, text) {
  const t = norm(text);
  switch (w.kind) {
    case 'contains': return t.toLowerCase().includes(String(w.text || '').toLowerCase());
    case 'gone': return !t.toLowerCase().includes(String(w.text || '').toLowerCase());
    case 'below': { const n = parseNumber(t); return n != null && n < Number(w.value); }
    case 'above': { const n = parseNumber(t); return n != null && n > Number(w.value); }
    default: return w.last != null && addedLines(w.last, t, !!w.selector).length > 0;
  }
}

/**
 * One check: the watcher's next stored fields and, when the user should hear about it, a message. A condition notifies once when it
 * becomes true, not on every check while it stays true; 'change' notifies on every change.
 */
export function evaluate(w, text) {
  const t = norm(text).slice(0, 20000);
  const on = holds(w, t);
  const number = parseNumber(t);
  const next = { last: t, number, hit: on, error: '' };
  if (!on || (w.kind !== 'change' && w.hit)) return { next, message: '' };
  const quote = (s) => (s.length > 140 ? s.slice(0, 137) + '…' : s);
  const message = w.kind === 'change' ? `Changed: ${quote(addedLines(w.last, t, !!w.selector).slice(0, 3).join(' · '))}`
    : w.kind === 'contains' ? `Now shows “${w.text}”.`
    : w.kind === 'gone' ? `“${w.text}” is no longer there.`
    : `Now ${number} (${w.kind} ${w.value}).`;
  return { next, message };
}

/** A short description of what a watcher waits for. */
export function describe(w) {
  const where = w.selector ? 'this part' : 'the page';
  return w.kind === 'contains' ? `When ${where} shows “${w.text}”`
    : w.kind === 'gone' ? `When “${w.text}” goes away from ${where}`
    : w.kind === 'below' ? `When the number drops below ${w.value}`
    : w.kind === 'above' ? `When the number goes above ${w.value}`
    : `When ${where} changes`;
}
