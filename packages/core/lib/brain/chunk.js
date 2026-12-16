// Splits a long text into passages for semantic search. One vector per whole page blurs everything it says into one point and
// the embedding model only reads the first few hundred words anyway, so an answer deep inside a long page was never found.
// Passages follow the text's own structure (headings, paragraphs, then sentences), are about 800 characters (about 200 tokens,
// well inside the model's limit and small enough to stay about one thing), and overlap slightly so a fact on a boundary is
// whole in at least one passage. Each is a slice [start, start + len) of the original text, so nothing is stored twice.

export const TARGET = 800;      // preferred passage size, characters
export const MAX = 1100;        // a single paragraph longer than this is split at sentence ends
export const OVERLAP = 150;     // how far the next passage reaches back into the previous one
export const MAX_CHUNKS = 120;  // per item; a longer text gets larger passages instead of more of them
export const GIST = 700;        // the first vector of an item covers its title, keywords and this much of its start

const HEADING = /^\s{0,3}#{1,6}\s+\S/;

/** Units of text with offsets: a heading, a paragraph, or (for a long paragraph) a run of sentences. */
function units(text, max, lim) {
  const out = [];
  let para = null;
  const flush = () => { if (para) { split(para.start, para.end); para = null; } };
  const split = (start, end) => {
    if (end - start <= max) { out.push({ start, end }); return; }
    // too long: cut after sentence ends, then at spaces if a "sentence" is still too long
    const s = text.slice(start, end);
    let from = 0;
    const ends = [...s.matchAll(/[.!?。！？]["')\]]*\s+|\n/g)].map((m) => m.index + m[0].length);
    let last = 0;
    for (const e of [...ends, s.length]) {
      if (e - from > lim && last > from) { out.push({ start: start + from, end: start + last }); from = last; }
      last = e;
      while (last - from > lim) { // one run without a sentence end
        let cut = s.lastIndexOf(' ', from + lim); if (cut <= from) cut = from + lim;
        out.push({ start: start + from, end: start + cut }); from = cut; last = Math.max(last, from);
      }
    }
    if (from < s.length) out.push({ start: start + from, end });
  };
  let pos = 0;
  for (const line of text.split(/(?<=\n)/)) { // lines, each keeping its newline
    const start = pos, end = pos + line.length; pos = end;
    if (!line.trim()) { flush(); continue; }
    if (HEADING.test(line)) { flush(); out.push({ start, end, heading: true }); continue; }
    if (para) para.end = end; else para = { start, end };
  }
  flush();
  return out;
}

/** Nearest markdown heading before each offset, for context ("Visa › Documents"). */
function headingsOf(text) {
  const hs = [];
  for (const m of text.matchAll(/^\s{0,3}(#{1,6})\s+(.+)$/gm)) hs.push({ at: m.index, level: m[1].length, title: m[2].trim().slice(0, 80) });
  return hs;
}
const headingAt = (hs, pos) => {
  const stack = [];
  for (const h of hs) { if (h.at > pos) break; while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop(); stack.push(h); }
  return stack.map((h) => h.title).join(' › ');
};

/** Passages of the text: [{start, len, heading}]. Empty for text that is blank. */
export function chunkText(text) {
  text = String(text || '');
  if (!text.trim()) return [];
  const target = Math.min(1800, Math.max(TARGET, Math.ceil(text.length / MAX_CHUNKS)));
  const max = Math.max(MAX, Math.round(target * 1.35));
  const us = units(text, max, target);
  const chunks = [];
  let cur = null;
  const close = () => { if (cur) { chunks.push(cur); cur = null; } };
  for (const u of us) {
    if (cur && u.end - cur.start > target && cur.end - cur.start >= target * 0.4) close();
    if (cur && u.heading && cur.end - cur.start >= 300) close(); // a heading starts a new passage
    if (!cur) cur = { start: u.start, end: u.end }; else cur.end = u.end;
  }
  close();
  if (chunks.length > 1) { // a last scrap joins the passage before it
    const l = chunks[chunks.length - 1];
    if (l.end - l.start < 200 && chunks[chunks.length - 2].end - chunks[chunks.length - 2].start + (l.end - l.start) <= max) { chunks[chunks.length - 2].end = l.end; chunks.pop(); }
  }
  const hs = headingsOf(text);
  return chunks.map((c, i) => {
    let start = c.start;
    if (i > 0) { // reach back into the previous passage, to a word start
      const floor = Math.max(chunks[i - 1].start + 1, c.start - OVERLAP);
      const sp = text.indexOf(' ', floor); // first space at or after the floor
      start = sp >= 0 && sp < c.start ? sp + 1 : c.start;
    }
    return { start, len: c.end - start, heading: headingAt(hs, c.start) };
  }).filter((c) => text.slice(c.start, c.start + c.len).trim().length >= 40 || chunks.length === 1);
}
