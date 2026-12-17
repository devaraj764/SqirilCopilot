// The format of a site's GUIDE.md: what a person (or Sqiril) writes so the Copilot knows how a website works and how to do
// each thing on it. Plain markdown that reads well on its own; this file reads it into data, checks it, and picks the part
// that fits what the user asked for. The full description is docs/site-guide.md.
//
//   # Site name                       (optional title)
//   A short paragraph: what the site is for.        <- About
//
//   ## Rules                          bullets: "Always: ...", "Never: ...", "Ask first: ...", or a plain rule
//   ## Pages                          "### Page name" entries with "- **URL:**", "- **Has:**", "- **Elements:**"
//   ## Operations                     "### Name of the thing to do" entries (the part the Copilot follows):
//        - **Use when:** one sentence, the request this fits
//        - **Inputs:** `query` (required) — what to search for
//        - **Start:** /search
//        - **Steps:** a numbered list; {query} is filled from the request
//        - **Done when:** how to tell it worked
//        - **Ask first:** what to ask the user before doing it ("nothing" when there is nothing)
//        - **If it goes wrong:** "Symptom: what to do" bullets
//   ## Pitfalls                       bullets: things that trip people up on this site
//
// Anything else in the file (other headings, free text) is kept and shown as it is, so an older, free-form guide still works.
// Nothing here is a script: the Copilot reads an operation, checks each step against the page it really sees, and adapts.

export const GUIDE_MAX = 8000;
export const OPERATIONS_MAX = 20;
export const STEPS_MAX = 12;

const OP_FIELDS = { 'use when': 'useWhen', inputs: 'inputs', start: 'start', steps: 'steps', 'done when': 'doneWhen', 'ask first': 'askFirst', 'if it goes wrong': 'ifWrong' };
const PAGE_FIELDS = { url: 'url', has: 'has', elements: 'elements' };
const SECTION_ALIASES = { about: 'about', rules: 'rules', rule: 'rules', pages: 'pages', operations: 'operations', operation: 'operations', tasks: 'operations', pitfalls: 'pitfalls', notes: 'pitfalls', 'learned tips': 'tips' };
const RISKY = /\b(buy|purchase|pay|checkout|place (the |an |your )?order|order now|delete|remove|cancel (the |an |your )?(order|subscription|account)|send|post|publish|submit|transfer|unsubscribe|confirm (the )?(order|payment))\b/i;
const STOP = new Set('the and for with that this from into your you are can how what when where which have has was were not but all any out one use get set let new add see its our their then than them they will would should could about over under also just like want need please help'.split(' '));

const clean = (s, n = 300) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
/** A word without its plural or -est/-er/-ing/-ed ending, so "laptops" meets "laptop" and "cheapest" meets "cheap". Crude on purpose: it only has to make two phrasings of one request overlap. */
const stem = (w) => { let x = w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.endsWith('s') && !w.endsWith('ss') && w.length > 3 ? w.slice(0, -1) : w; for (const e of ['est', 'ing', 'er', 'ed']) if (x.endsWith(e) && x.length - e.length >= 4) { x = x.slice(0, -e.length); break; } return x; };
export const words = (s) => new Set((String(s || '').toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter((w) => !STOP.has(w)).map(stem));
const bulletText = (line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim();
const isBullet = (line) => /^\s*(?:[-*+]|\d+[.)])\s+/.test(line);

/** "- **Key:** value" (also "* **Key**: value", "**Key:** value", "- Key: value" for the known keys) -> { key, rest } or null. */
function fieldLine(line, known) {
  let m = /^\s*(?:[-*+]\s+)?\*\*\s*([^*:]+?)\s*:?\s*\*\*\s*:?\s*(.*)$/.exec(line);
  if (!m) { m = /^\s*(?:[-*+]\s+)?([A-Za-z][A-Za-z ]{1,24}?)\s*:\s*(.*)$/.exec(line); if (m && !(m[1].toLowerCase() in known)) m = null; }
  return m ? { key: m[1].trim().toLowerCase(), rest: m[2].trim() } : null;
}

/** Items of a field: its inline value (when it is not empty) and every list line under it. */
const itemsOf = (f) => [...(f.rest ? [f.rest] : []), ...f.lines.filter((l) => l.trim()).map(bulletText)].map((x) => x.trim()).filter(Boolean);

function parseInputs(f) {
  const out = [];
  const raw = f ? (f.lines.length ? itemsOf(f) : f.rest.split(/[—–]| - /.test(f.rest) ? /;/ : /[;,]/).map((x) => x.trim()).filter(Boolean)) : [];
  for (const it of raw) {
    const m = /^[`{]*([a-z_][a-z0-9_]*)[`}]*\s*(?:\(\s*(required|optional)\s*\))?\s*(?:[—–:-]+\s*(.*))?$/i.exec(it);
    if (m) out.push({ name: m[1].toLowerCase(), required: (m[2] || 'required').toLowerCase() !== 'optional', note: clean(m[3] || '', 160) });
  }
  return out;
}

/** Read a GUIDE.md into { title, about, rules, pages, operations, pitfalls, tips, other, unknown }. Never throws: whatever is not in the format is kept as text. */
export function parseGuide(md) {
  const text = String(md ?? '').replace(/\r\n?/g, '\n');
  const g = { title: '', about: '', rules: [], pages: [], operations: [], pitfalls: [], tips: [], other: [], unknown: [] };
  let section = 'about', other = null, entry = null, field = null, aboutLines = [];
  const closeField = () => { field = null; };
  const closeEntry = () => {
    if (entry) {
      const known = section === 'operations' ? OP_FIELDS : PAGE_FIELDS, byKey = {};
      for (const f of entry.fields) { const k = known[f.key]; if (k) byKey[k] = f; else g.unknown.push({ where: entry.name, field: f.key }); }
      if (section === 'operations') {
        const items = (k) => (byKey[k] ? itemsOf(byKey[k]) : []);
        const steps = items('steps').map((s) => clean(s, 400));
        g.operations.push({
          name: clean(entry.name, 80), id: slug(entry.name), useWhen: byKey.useWhen ? clean(itemsOf(byKey.useWhen).join(' '), 300) : '',
          inputs: parseInputs(byKey.inputs), start: byKey.start ? clean(itemsOf(byKey.start)[0] || '', 300) : '', steps,
          doneWhen: items('doneWhen').map((s) => clean(s, 300)), askFirst: items('askFirst').map((s) => clean(s, 300)).filter((s) => !/^(nothing|none|no|n\/a|-)\.?$/i.test(s)),
          ifWrong: items('ifWrong').map((s) => clean(s, 300)), fields: Object.keys(byKey),
        });
      } else {
        g.pages.push({
          name: clean(entry.name, 80), url: byKey.url ? clean(itemsOf(byKey.url)[0] || '', 200) : '', has: byKey.has ? clean(itemsOf(byKey.has).join('; '), 300) : '',
          elements: (byKey.elements ? itemsOf(byKey.elements) : []).slice(0, 30).map((e) => { const i = e.indexOf(':'); return i > 0 ? { name: clean(e.slice(0, i), 80), how: clean(e.slice(i + 1), 200) } : { name: clean(e, 80), how: '' }; }),
        });
      }
    }
    entry = null; field = null;
  };
  for (const line of text.split('\n')) {
    const h1 = /^#\s+(.+?)\s*#*\s*$/.exec(line), h2 = /^##\s+(.+?)\s*#*\s*$/.exec(line), h3 = /^###\s+(.+?)\s*#*\s*$/.exec(line);
    if (h1 && !g.title && !aboutLines.length && section === 'about' && !other) { g.title = clean(h1[1], 100); continue; }
    if (h2) {
      closeEntry(); other = null;
      const key = SECTION_ALIASES[h2[1].trim().toLowerCase()];
      if (key) section = key; else { section = 'other'; other = { title: clean(h2[1], 80), lines: [] }; g.other.push(other); }
      continue;
    }
    if (h3 && (section === 'operations' || section === 'pages')) { closeEntry(); entry = { name: h3[1], fields: [] }; continue; }
    if ((section === 'operations' || section === 'pages') && entry) {
      const f = fieldLine(line, section === 'operations' ? OP_FIELDS : PAGE_FIELDS);
      if (f) { field = { key: f.key, rest: f.rest, lines: [] }; entry.fields.push(field); }
      else if (field && line.trim()) field.lines.push(line);
      continue;
    }
    if (section === 'about') { aboutLines.push(line); continue; }
    if (section === 'other') { other.lines.push(line); continue; }
    if (section === 'rules' || section === 'pitfalls' || section === 'tips') {
      if (!isBullet(line)) { if (line.trim() && g[section].length) g[section][g[section].length - 1].text += ' ' + line.trim(); continue; }
      const t = bulletText(line);
      if (section === 'rules') { const m = /^(always|never|ask first)\s*:\s*(.*)$/i.exec(t); g.rules.push({ kind: m ? m[1].toLowerCase() : 'rule', text: m ? m[2] : t }); } else g[section].push({ text: t });
      continue;
    }
  }
  closeEntry();
  g.about = aboutLines.join('\n').trim();
  g.other = g.other.map((o) => ({ title: o.title, text: o.lines.join('\n').trim() })).filter((o) => o.text);
  g.pitfalls = g.pitfalls.map((p) => p.text); g.tips = g.tips.map((p) => p.text);
  return g;
}

/**
 * Join the guides of several packs that cover one page (the user's own, then the one the website publishes) into one.
 * list: [{ guide (parsed), pack (name), owner ('' or the website that published it) }]. The first pack wins an operation name.
 * Text from a website's own guide is marked "[from <site>]" so the Copilot can tell it from what the user or Sqiril wrote.
 */
export function mergeGuides(list) {
  const out = { title: '', about: '', rules: [], pages: [], operations: [], pitfalls: [], tips: [], other: [], unknown: [] };
  const seen = new Set();
  for (const { guide: g, pack = '', owner = '' } of list) {
    const mark = (t) => (owner ? `[from ${owner}] ${t}` : t);
    out.title ||= g.title;
    if (g.about) out.about = out.about ? `${out.about}\n${mark(g.about)}` : mark(g.about);
    out.rules.push(...g.rules.map((r) => ({ ...r, text: mark(r.text) })));
    out.pages.push(...g.pages.map((x) => ({ ...x, pack, owner })));
    out.pitfalls.push(...g.pitfalls.map(mark)); out.tips.push(...g.tips);
    out.other.push(...g.other.map((o) => ({ ...o, text: mark(o.text) })));
    for (const op of g.operations) if (!seen.has(op.id)) { seen.add(op.id); out.operations.push({ ...op, pack, owner }); }
  }
  return out;
}

/**
 * Check a guide. Errors are what would make the Copilot misread it; warnings are what makes it weaker. A free-form guide with no
 * operations is fine (it is still read as text). host: the site's address, to catch a start address on another site.
 * Returns { ok, errors[], warnings[], guide, summary } with every message starting with its code (SG01...).
 */
export function validateGuide(md, { host = '' } = {}) {
  const errors = [], warnings = [], g = parseGuide(md);
  const text = String(md ?? '');
  if (text.length > GUIDE_MAX) warnings.push(`[SG20] The guide is ${text.length} characters; only the first ${GUIDE_MAX} are used. Shorten it, or keep the details in fewer operations.`);
  if (g.operations.length > OPERATIONS_MAX) warnings.push(`[SG18] ${g.operations.length} operations; the Copilot lists at most ${OPERATIONS_MAX}. Merge the ones that do nearly the same thing.`);
  const seen = new Map();
  for (const op of g.operations) {
    const at = `Operation "${op.name}"`;
    if (seen.has(op.id)) errors.push(`[SG01] ${at}: another operation has the same name. Give each a different name.`); seen.set(op.id, true);
    if (!op.steps.length) errors.push(`[SG02] ${at} has no steps. Add a "Steps:" list, or remove it.`);
    if (!op.useWhen) warnings.push(`[SG10] ${at} has no "Use when:", so the Copilot cannot tell when it fits.`);
    if (!op.doneWhen.length) warnings.push(`[SG11] ${at} has no "Done when:", so nobody can tell it worked.`);
    if (op.steps.length > STEPS_MAX) warnings.push(`[SG14] ${at} has ${op.steps.length} steps; more than ${STEPS_MAX} is hard to follow. Split it into two operations.`);
    const used = new Set(op.steps.flatMap((s) => [...s.matchAll(/\{([a-z_][a-z0-9_]*)\}/gi)].map((m) => m[1].toLowerCase())).concat((op.start.match(/\{([a-z_][a-z0-9_]*)\}/gi) || []).map((x) => x.slice(1, -1).toLowerCase())));
    const declared = new Set(op.inputs.map((i) => i.name));
    for (const u of used) if (!declared.has(u)) warnings.push(`[SG12] ${at} uses {${u}} but does not list it under "Inputs:".`);
    for (const d of declared) if (!used.has(d)) warnings.push(`[SG13] ${at} lists the input "${d}" but no step uses {${d}}.`);
    if (RISKY.test(op.steps.join(' ')) && !op.askFirst.length) warnings.push(`[SG15] ${at} sends, buys, deletes or posts something but has no "Ask first:". Say what to confirm with the user, or write "Ask first: nothing" if that is really fine.`);
    if (/\b(password|passcode|one[- ]time code|card number|cvv|cvc)\b/i.test(op.steps.join(' ')) && !/\b(user|person|you)\b.*\b(type|enter|sign)/i.test(op.steps.join(' '))) warnings.push(`[SG17] ${at} mentions a password or card. The Copilot never types those: write that the user enters it themselves.`);
    if (host && /^https?:\/\//i.test(op.start)) { try { const h = new URL(op.start).hostname.replace(/^www\./, ''); const want = String(host).replace(/^www\./, ''); if (h !== want && !h.endsWith('.' + want) && !want.endsWith('.' + h)) warnings.push(`[SG16] ${at} starts on ${h}, which is not ${want}.`); } catch { /* not an address */ } }
  }
  for (const u of g.unknown) warnings.push(`[SG19] ${u.where}: "${u.field}" is not a field the Copilot reads. Known: ${Object.keys(g.operations.length || !g.pages.length ? OP_FIELDS : PAGE_FIELDS).join(', ')}.`);
  return { ok: !errors.length, errors, warnings, guide: g, summary: { operations: g.operations.length, pages: g.pages.length, rules: g.rules.length, pitfalls: g.pitfalls.length, chars: text.length } };
}

/** The operations that fit a request, best first: [{ op, score }] (score 0..1). Words in the name and "Use when" are what is matched. */
export function rankOperations(guide, goal) {
  const gw = words(goal), out = [];
  if (!gw.size) return out;
  for (const op of guide.operations) {
    const ow = words(`${op.name} ${op.useWhen}`);
    if (!ow.size) continue;
    let hit = 0; for (const w of ow) if (gw.has(w)) hit++;
    const nameWords = words(op.name); let nameHit = 0; for (const w of nameWords) if (gw.has(w)) nameHit++;
    const score = Math.min(1, (hit / Math.sqrt(ow.size * gw.size)) * 1.2 + (nameWords.size && nameHit === nameWords.size ? 0.3 : 0));
    if (hit) out.push({ op, score });
  }
  return out.sort((a, b) => b.score - a.score);
}
export const FITS = 0.3; // a score at or above this is a fit worth putting in front of the Copilot without being asked
export const MARGIN = 0.08; // ... and only when it beats the next one by this much; a close call shows the Copilot the whole list instead

/** The one operation that clearly fits a request, or null (nothing fits, or two fit about as well: then the Copilot chooses from the list). */
export function bestFit(guide, goal) {
  const r = rankOperations(guide, goal);
  if (!r.length || r[0].score < FITS) return null;
  if (r[1] && r[0].score - r[1].score < MARGIN) return null;
  return r[0].op;
}

/** One operation as the Copilot reads it. */
export function operationText(op) {
  const l = [`Operation: ${op.name}`];
  if (op.useWhen) l.push(`Use when: ${op.useWhen}`);
  if (op.inputs.length) l.push(`Inputs: ${op.inputs.map((i) => `{${i.name}}${i.required ? '' : ' (optional)'}${i.note ? ' — ' + i.note : ''}`).join('; ')}. Fill them from what the user asked; ask if a required one is not clear.`);
  if (op.start) l.push(`Start: ${op.start} (go there only if you are not already on that page)`);
  if (op.steps.length) l.push('Steps:', ...op.steps.map((s, i) => `${i + 1}. ${s}`));
  if (op.doneWhen.length) l.push(`Done when: ${op.doneWhen.join(' ')}`);
  l.push(op.askFirst.length ? `Ask the user first: ${op.askFirst.join(' ')}` : 'Ask the user first: nothing in this operation, apart from the usual confirmation before sending, buying, deleting or posting.');
  if (op.ifWrong.length) l.push('If it goes wrong:', ...op.ifWrong.map((s) => `- ${s}`));
  return l.join('\n');
}

/** What every operation needs in front of it: the site in a line, its rules and pitfalls, and where the pages are. Cut to `max` characters. */
export function contextText(guide, max = 1800) {
  const l = [];
  if (guide.about) l.push(clean(guide.about, 500));
  const rules = guide.rules.map((r) => `- ${r.kind === 'rule' ? '' : r.kind[0].toUpperCase() + r.kind.slice(1) + ': '}${r.text}`);
  if (rules.length) l.push('Rules:', ...rules);
  if (guide.pitfalls.length) l.push('Pitfalls:', ...guide.pitfalls.map((p) => `- ${p}`));
  if (guide.pages.length) l.push('Pages:', ...guide.pages.map((p) => `- ${p.name}${p.url ? ` (${p.url})` : ''}${p.has ? `: ${p.has}` : ''}${p.elements.length ? `. Elements: ${p.elements.map((e) => `${e.name}${e.how ? ' = ' + e.how : ''}`).join('; ')}` : ''}`));
  return l.join('\n').slice(0, max);
}

/** The list the Copilot sees before it chooses: one line per operation. */
export const indexText = (guide, limit = OPERATIONS_MAX) => guide.operations.slice(0, limit).map((o) => `- ${o.name}${o.useWhen ? ': ' + o.useWhen : ''}${o.inputs.length ? ` (inputs: ${o.inputs.map((i) => i.name).join(', ')})` : ''}`).join('\n');

/** A starting file for a site: every section, with one example operation to replace. */
export function template(host = 'example.com', name = '') {
  const site = clean(name, 80) || String(host).replace(/^www\./, '');
  return `# ${site}

What ${site} is for, in one or two sentences, and who uses it.

## Rules
- Always: check the page title or heading before you type into a form.
- Never: use an account the user did not name.
- Ask first: before sending, buying, deleting or posting anything.

## Pages
### Search results
- **URL:** /search?q=*
- **Has:** a list of results, filters on the left
- **Elements:**
  - Search box: textbox "Search" (id \`q\`)
  - Result: each item in the list (\`[data-testid=result]\`)

## Operations
### Search for something
- **Use when:** the user wants to find or compare things on ${site}
- **Inputs:** \`query\` (required) — what to search for
- **Start:** /
- **Steps:**
  1. Type {query} into the Search box and press Enter.
  2. Wait for the results list, then read the first few results.
- **Done when:** the page lists results for {query}.
- **Ask first:** nothing
- **If it goes wrong:**
  - No results: try fewer or simpler words, once.
  - A sign-in page appears: stop and ask the user to sign in.

## Pitfalls
- The results redraw after you type; wait for them before reading.
`;
}

// ---------------------------------------------------------------------------------------------------------------- writing

const inputLine = (i) => `\`${i.name}\` (${i.required ? 'required' : 'optional'})${i.note ? ' — ' + i.note : ''}`;

/** An operation as the markdown the format defines (what parseGuide reads back). */
export function operationMarkdown(op) {
  const l = [`### ${clean(op.name, 80)}`];
  if (op.useWhen) l.push(`- **Use when:** ${clean(op.useWhen, 300)}`);
  if (op.inputs?.length) l.push(`- **Inputs:** ${op.inputs.map(inputLine).join('; ')}`);
  if (op.start) l.push(`- **Start:** ${clean(op.start, 300)}`);
  l.push('- **Steps:**', ...(op.steps || []).map((s, i) => `  ${i + 1}. ${clean(s, 400)}`));
  if (op.doneWhen?.length) l.push(`- **Done when:** ${op.doneWhen.map((d) => clean(d, 300)).join(' ')}`);
  l.push(`- **Ask first:** ${op.askFirst?.length ? op.askFirst.map((d) => clean(d, 300)).join(' ') : 'nothing'}`);
  if (op.ifWrong?.length) l.push('- **If it goes wrong:**', ...op.ifWrong.map((d) => `  - ${clean(d, 300)}`));
  return l.join('\n');
}

/**
 * Put an operation into a guide: replace the one with the same name (unless replace is false, then the existing one stays), or add it at the
 * end of the "## Operations" section (made when there is none). Everything else in the file is left exactly as it was.
 */
export function upsertOperation(md, op, { replace = true } = {}) {
  const text = String(md ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  const lines = text ? text.split('\n') : [];
  const block = operationMarkdown(op);
  const sec = lines.findIndex((l) => /^##\s+(operations?|tasks)\s*#*\s*$/i.test(l));
  if (sec < 0) return (text ? text + '\n\n' : '') + '## Operations\n\n' + block + '\n';
  let end = lines.findIndex((l, i) => i > sec && /^##\s/.test(l) && !/^###/.test(l));
  if (end < 0) end = lines.length;
  let at = -1, to = end;
  for (let i = sec + 1; i < end; i++) {
    if (!/^###\s/.test(lines[i])) continue;
    if (at >= 0) { to = i; break; }
    if (slug(lines[i].replace(/^###\s+/, '').replace(/\s*#*\s*$/, '')) === op.id) at = i;
  }
  if (at >= 0) { if (!replace) return text + '\n'; lines.splice(at, to - at, ...block.split('\n'), ''); return lines.join('\n').replace(/\s+$/, '') + '\n'; }
  let insert = end; while (insert > sec + 1 && !lines[insert - 1].trim()) insert--;
  lines.splice(insert, 0, '', ...block.split('\n'));
  return lines.join('\n').replace(/\s+$/, '') + '\n';
}

/** Join an incoming guide into the one a site already has: its operations are added (an operation of the same name is replaced when `overwrite`), its rules and pitfalls that are not there yet are added too. */
export function mergeGuideText(curMd, addMd, { overwrite = true } = {}) {
  const cur = String(curMd ?? '').trim(), add = String(addMd ?? '').trim();
  if (!add) return cur;
  if (!cur) return add;
  const a = parseGuide(add), c = parseGuide(cur);
  if (!a.operations.length && !a.rules.length && !a.pitfalls.length && !a.pages.length) return cur.includes(add.slice(0, 200)) ? cur : `${cur}\n\n## Imported\n${add}`;
  let out = cur;
  for (const op of a.operations) out = upsertOperation(out, op, { replace: overwrite });
  const haveRule = new Set(c.rules.map((r) => r.text.toLowerCase())), havePit = new Set(c.pitfalls.map((r) => r.toLowerCase()));
  const newRules = a.rules.filter((r) => !haveRule.has(r.text.toLowerCase())), newPit = a.pitfalls.filter((r) => !havePit.has(r.toLowerCase()));
  const addList = (md, head, items) => {
    if (!items.length) return md;
    const ls = md.replace(/\s+$/, '').split('\n'), i = ls.findIndex((l) => new RegExp(`^##\\s+${head}\\s*#*\\s*$`, 'i').test(l));
    if (i < 0) return ls.join('\n') + `\n\n## ${head}\n${items.map((x) => '- ' + x).join('\n')}\n`;
    let e = ls.findIndex((l, k) => k > i && /^##\s/.test(l) && !/^###/.test(l)); if (e < 0) e = ls.length;
    while (e > i + 1 && !ls[e - 1].trim()) e--;
    ls.splice(e, 0, ...items.map((x) => '- ' + x));
    return ls.join('\n') + '\n';
  };
  out = addList(out, 'Rules', newRules.map((r) => (r.kind === 'rule' ? r.text : `${r.kind[0].toUpperCase() + r.kind.slice(1)}: ${r.text}`)));
  out = addList(out, 'Pitfalls', newPit);
  return out.replace(/\s+$/, '') + '\n';
}

/** An operation from what a tool or a form sends: { name, use_when, inputs: [name | { name, required, note }], start, steps[], done_when, ask_first, if_wrong[] }. Throws a plain message when it is not usable. */
export function operationFromInput(i = {}) {
  const list = (v, n = 400) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).map((x) => clean(x, n)).filter(Boolean);
  const name = clean(i.name, 80);
  if (!name) throw new Error('Give the operation a name: the thing a user would ask for, e.g. "Reorder the last order".');
  const steps = list(i.steps).map((x) => x.replace(/^\s*(?:\d+[.)]|[-*])\s+/, ''));
  if (!steps.length) throw new Error('Give the operation at least one step.');
  if (steps.length > STEPS_MAX) throw new Error(`An operation has at most ${STEPS_MAX} steps; this has ${steps.length}. Split it into two operations.`);
  const inputs = (Array.isArray(i.inputs) ? i.inputs : []).map((x) => (typeof x === 'string' ? { name: x } : x || {})).map((x) => ({ name: String(x.name || '').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, ''), required: x.required !== false, note: clean(x.note || '', 160) })).filter((x) => /^[a-z_][a-z0-9_]*$/.test(x.name));
  return { name, id: slug(name), useWhen: clean(i.use_when ?? i.useWhen, 300), inputs, start: clean(i.start, 300), steps, doneWhen: list(i.done_when ?? i.doneWhen, 300), askFirst: list(i.ask_first ?? i.askFirst, 300).filter((x) => !/^(nothing|none|no|n\/a|-)\.?$/i.test(x)), ifWrong: list(i.if_wrong ?? i.ifWrong, 300) };
}
