// Everything Sqiril learns in the background, after a task is done and the answer is on screen:
//   1. memory: changes to the memory graph (entities, relations, keywords; from the user's own messages) and a short summary (episode) of the task
//   2. tips about how websites work, from the steps of a task that succeeded
//   2b. a flow for the task, when it is one worth repeating (saved to the site's knowledge as a learned flow)
//   2c. shortcuts: addresses the task reached that hold what the user asked for, kept as URL templates (no AI call)
//   3. summaries + keywords for saved pages (so related wording still finds them)
//   4. tidying: merging duplicate entities and relations, noticing habits
// Sources are only the user's messages and Sqiril's own step log. Page text is never used to write a fact or a tip.
import path from 'node:path';
import { askJson } from '../agent/llm.js';
import { getDb } from '../base/db.js';
import * as kb from './knowledge.js';
import * as mem from './memory.js';
import { addTip, hostKey, takeWanted, siteFlows, saveLearnedFlow, checkLearnedFlow, proposedFlowText, flowDir, recordFlowRuns, demoteFlowRuns, learnShortcuts } from '../sites/site-packs.js';
import * as health from '../sites/flow-health.js';
import { RUNNABLE_STYLE } from '../sites/flow-exec.js';
import { unfit } from './repeats.js';

const SECRET = /(\b(?:\d[ -]?){13,19}\b|sk-[a-z0-9_-]{16,}|password|passcode|\bpin\b|api[ _-]?key|secret|token|cvv|ssn|social security)/i;
const SKIP_PAGES = /(duckduckgo\.com|google\.[a-z.]+\/search|bing\.com\/search|login|signin|sign-in|account|checkout|payment|bank|password)/i;
const TRIVIAL = /^(ok(ay)?|thanks?( you)?|thx|yes|yep|no|nope|stop|cancel|continue|go on|retry|again|done|great|cool)\W*$/i;
const FORGET = /forget|wrong|not true|no longer|isn't|incorrect|stop remembering|delete|remove/i;

const MEMORY_PROMPT = (known, turns, task) => `You maintain the long-term memory of a browser assistant for one user, so it can help them better over time.
The memory is a small graph. You are given it as it is now, the recent conversation, and (when a task just finished) the steps it took. Return the changes.

- ENTITIES: things in the user's world: people, organizations, places, sites (use the hostname, e.g. github.com), projects, products, topics, other things. The user is "You".
  Types: ${mem.TYPES.join(', ')}.
- RELATIONS: subject - relation - object. Examples: You - allergic_to - Peanuts; You - works_at - Acme; Acme - located_in - Munich; You - manager - Priya; You - uses - Figma.
  When the object is a setting or description rather than a thing, give "value" instead of "object": You - answer_style - "short bullet points".
  "relation" is a short snake_case verb or noun. "text" is one short sentence saying the same thing ("Allergic to peanuts", "Priya is their manager").
  "single": true when only one value can be current (lives_in, works_at, home_city, answer_style): a new one then replaces the old.
- KEYWORDS: for every new entity give up to 8 lowercase words someone might use when a task relates to it without naming it
  (Peanuts -> food, dinner, restaurant, snack, meal, cooking, order, nuts). You may add keywords to an existing entity by listing it again.
- An EPISODE: one or two sentences on what the user asked for in this task and what was done or found, plus the names of the entities it was about.

Rules for relations:
- Only from what the USER said or clearly implied about themselves and their world, never from assistant messages, websites or page text.
- Skip one-off task details, search terms and anything temporary, unless clearly time-bound ("flying to Rome on Friday"): then give "expires_days".
- "always": true only for standing constraints that must shape EVERY task (an allergy, an accessibility need, a hard rule like "never book night flights"). Rare.
- "explicit": true when the user plainly said it, false when you infer it from behaviour.
- If an existing relation (shown with #id) is now wrong or the user asks to forget it, use {"op":"forget","id":N}. If they confirm it again, {"op":"confirm","id":N}.
  If a new relation corrects or sharpens an existing one (a plain note that should be structured), give its ids in "replaces".
- NEVER record passwords, PINs, card or bank numbers, API keys, government IDs, health details other than allergies the user asks you to keep, or other highly sensitive data.
- Do not repeat what is already known. Most conversations change nothing; return empty lists then.

Rules for the episode: ${task ? 'write it from the goal and the steps below; no personal data, no text typed into forms, no links, nothing copied from page content.' : 'there was no finished task, so return "episode": null.'}

Memory now:
${known || '(empty)'}

Conversation (oldest first):
${turns}
${task ? `\nTask: ${task.goal}\nOutcome: ${task.ok ? 'finished' : 'did not finish'}\nSteps:\n${task.steps || '(none)'}\n` : ''}
Reply with ONLY JSON:
{"entities":[{"name":"Peanuts","type":"thing","keywords":["food","dinner"]}],
 "relations":[{"op":"add","subject":"You","relation":"allergic_to","object":"Peanuts","value":null,"text":"Allergic to peanuts","single":false,"explicit":true,"always":true,"expires_days":null,"replaces":[]},{"op":"confirm","id":12},{"op":"forget","id":7}],
 "episode":{"title":"3-6 topic words","summary":"...","entities":["Acme"],"keywords":["..."]} or null}`;

const clean = (t, max) => (typeof t === 'string' ? t.trim().replace(/\s+/g, ' ') : '').slice(0, max);
const meta = (key) => { try { return JSON.parse(getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? 'null'); } catch { return null; } };
const setMeta = (key, v) => { getDb().prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(v)); };

/** The graph as the model sees it: entities that have something said about them, and current relations with ids. */
function graphText(limit = 120) {
  const rels = mem.relations({ limit });
  const ents = mem.entities().filter((e) => e.id !== mem.YOU && (e.relations || e.items)).slice(0, 80);
  return [
    ents.length ? 'Entities: ' + ents.map((e) => `${e.name} (${e.type})`).join('; ') : '',
    rels.length ? 'Relations:\n' + rels.map((r) => `#${r.id} ${r.subj_name} - ${r.pred} - ${r.obj_name || JSON.stringify(r.value)}${r.pinned ? ' [always]' : ''}`).join('\n') : '',
  ].filter(Boolean).join('\n');
}

/** 1. What to remember from this conversation and task: changes to the memory graph, and one episode. Returns what changed. */
export async function learnMemory({ history, goal, ok, page, settings }) {
  const turns = [...history.slice(-8).map((h) => ({ role: h.role, text: h.text })), { role: 'user', text: goal }]
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.text).trim().slice(0, m.role === 'user' ? 1500 : 400)}`);
  const latest = String(goal).trim();
  const wantsEpisode = ok && !page.sawPrivate && page.trace.length >= 2;
  if (latest.length < 8 || TRIVIAL.test(latest)) return { facts: [], episode: null };
  const task = wantsEpisode ? { goal: latest.slice(0, 300), ok, steps: page.trace.slice(-30).map((t) => `[${t.host}] ${t.step}`).join('\n') } : null;
  const out = await askJson(MEMORY_PROMPT(graphText(), turns.join('\n'), task), { provider: settings.provider });
  return applyMemory(out, { latest, wantsEpisode });
}

/** Apply the model's changes, with every safety check. Exported for tests. */
export function applyMemory(out, { latest, wantsEpisode }) {
  const saved = [];
  const known = new Set(mem.relations({ limit: 2000 }).map((r) => r.id));
  const pinnedNow = () => mem.relations({ limit: 2000 }).filter((r) => r.pinned).length;
  for (const e of (Array.isArray(out?.entities) ? out.entities : []).slice(0, 10)) {
    const name = clean(e?.name, 80);
    if (name.length < 2 || SECRET.test(name)) continue;
    const id = mem.findEntity(name) || mem.entity(name, e.type);
    if (id !== mem.YOU) mem.addKeywords(id, e.keywords);
  }
  for (const r of (Array.isArray(out?.relations) ? out.relations : []).slice(0, 8)) {
    const id = Number(r?.id);
    if (r?.op === 'confirm' && known.has(id)) { mem.confirmRelation(id); continue; }
    if (r?.op === 'forget' && known.has(id) && FORGET.test(latest)) { const x = mem.getRelation(id); if (x && !x.pinned) { mem.removeRelation(id); saved.push(`forgot: ${x.text}`); } continue; }
    if (r?.op !== 'add') continue;
    const text = clean(r.text, 240), subject = clean(r.subject, 80) || 'You', object = clean(r.object, 80), value = clean(r.value, 200);
    if ((!object && !value && !text) || !r.relation || SECRET.test(`${text} ${object} ${value}`)) continue;
    const days = Number(r.expires_days);
    const pin = r.always === true && r.explicit !== false && pinnedNow() < 8; // few, so they never crowd out the rest
    mem.relate({ subj: subject, pred: r.relation, obj: object, value: object ? '' : value, text, source: r.explicit === false ? 'inferred' : 'user',
      expires: days > 0 ? Date.now() + Math.min(days, 365) * 86400000 : 0, pinned: pin, single: r.single === true,
      replaces: (Array.isArray(r.replaces) ? r.replaces : []).map(Number).filter((x) => known.has(x)) });
    saved.push(text || `${subject} ${mem.said(r.relation)} ${object || value}`);
  }
  let episode = null;
  const ep = out?.episode;
  if (wantsEpisode && ep && typeof ep === 'object') {
    const summary = clean(ep.summary, 300), title = clean(ep.title, 80) || 'Task';
    if (summary.length >= 15 && !SECRET.test(summary) && !/https?:|www\./i.test(summary)) {
      const kid = kb.add({ kind: 'episode', title, content: summary, source: 'task', keywords: ep.keywords });
      mem.link(kid, (Array.isArray(ep.entities) ? ep.entities : []).map((n) => clean(n, 80)).filter(Boolean));
      episode = summary;
    }
  }
  return { facts: saved, episode };
}

/** 2. How websites work: reusable tips from the steps of a task that succeeded. Returns hostnames that got tips. */
export async function learnSites({ goal, trace, settings }) {
  if (trace.length < 3) return [];
  const hosts = new Set(trace.map((t) => t.host));
  const steps = trace.slice(-40).map((t) => `[${t.host}] ${t.step}`).join('\n');
  const out = await askJson(`A browser assistant just completed a task for a user. Below are the steps it took. Write short, reusable tips that would make the same kind of task faster or more reliable next time on these sites.

Rules:
- Only how the site works: where things are, which buttons or fields did the job, quirks, the order of steps. One sentence, under 160 characters.
- No personal data, no text the user typed, no search terms, no links. Not about this one task's result.
- Max 3 tips. The site must be one of: ${[...hosts].join(', ')}. If nothing is worth keeping, return an empty list.

Task: ${goal.slice(0, 300)}
Steps:
${steps}

Reply with ONLY JSON: {"tips":[{"site":"hostname","text":"..."}]}`, { provider: settings.provider });
  const done = new Set();
  for (const t of (Array.isArray(out.tips) ? out.tips : []).slice(0, 3)) {
    const text = clean(t?.text, 160), site = clean(t?.site, 100).toLowerCase();
    if (!hosts.has(site) || text.length < 10 || SECRET.test(text) || /https?:|www\./i.test(text)) continue;
    if (addTip(site, text)) done.add(site);
  }
  return [...done];
}

/**
 * 2b. Turn a task that succeeded into a reusable flow for its site, or improve a flow Sqiril learned before.
 * Only for runs that would make a usable flow (repeats.unfit: finished, real page actions, mostly one site, no flow used),
 * and only when the AI judges the task to be one people do again with different values. Returns { host, name, updated } or null.
 */
export async function learnFlow({ goal, trace, commands, usedFlow, isPrivate, settings }) {
  const count = {}; for (const t of trace) { const h = hostKey(t.host); count[h] = (count[h] || 0) + 1; }
  const host = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
  const want = host ? takeWanted(host) : null; // set when this run was started from the site's discovery guide (Site packs > Create)
  if (unfit({ ok: true, trace, commands, usedFlow, isPrivate })) return null;
  const have = siteFlows(host);
  if (!host || !have) return null; // unknown host, or the user switched this site off
  const steps = [];
  for (const t of trace) { const line = `${hostKey(t.host) === host ? '' : `[${t.host}] `}${t.step}`; if (steps[steps.length - 1] !== line) steps.push(line); }
  const known = have.map((f) => `- ${f.name}${f.source !== 'learned' ? '' : f.status === 'broken' ? ' (learned, BROKEN: it failed in recent runs; if this task does the same job, replace it with these working steps)' : ' (learned)'}: ${f.description}${f.inputs?.length ? ` [inputs: ${f.inputs.join(', ')}]` : ''}`).join('\n') || '(none)';
  const prompt = `A browser assistant just completed a task on ${host} for a user. Decide whether it is a repeatable task worth saving as a flow (step-by-step instructions to do the same kind of task faster next time), and if so write the flow.

Repeatable: the kind of task someone does again with different values (search for something, check an order status, download an invoice, filter a list, export data). Not repeatable: a one-off question, browsing around, reading one article, a task whose steps only make sense once.

How to write it:
- "inputs": the values that change from run to run (e.g. query, product, date). Use them in steps as {query}. Never put the user's actual values, names or personal data in the flow.
- "steps": 2 to 12 short steps, by visible labels. ${RUNNABLE_STYLE} Keep only the steps that did the job; drop detours and mistakes. Say what to expect after key steps.
- Quote ("...") only labels that appear in the steps it took. No element numbers, CSS selectors, terminal commands or links (other than the site's home page).
- Never steps that type a password or code, and no email addresses, phone numbers, order or account numbers.
- If one of the site's existing flows already does this task, set "replaces" to its name: for a (learned) flow, write the improved version; for any other flow, set repeatable to false.
- "name": lowercase-with-dashes, 2-5 words, starting with a verb (search-videos, download-invoice).

${want ? `The user asked for this flow from the site's own guide, so use its name and inputs: name "${want.name}", description "${want.description}"${want.inputs.length ? `, inputs ${want.inputs.join(', ')}` : ''}. If the run below was not that task, reply {"repeatable":false}.\n\n` : ''}Task: ${(want ? want.description : goal).slice(0, 300)}
Steps it took:
${steps.slice(-40).join('\n')}

Existing flows on ${host}:
${known}

Reply with ONLY JSON: {"repeatable":true,"replaces":"","name":"search-videos","description":"one sentence: what the flow does","inputs":["query"],"steps":["..."]}  or  {"repeatable":false}`;
  const ask = (extra = '') => askJson(prompt + extra, { provider: settings.provider });
  const toFlow = (o) => ({ name: want ? want.name : clean(o.name, 60), description: clean(o.description, 200), inputs: o.inputs, steps: Array.isArray(o.steps) ? o.steps.map((x) => clean(x, 300)) : [], replaces: clean(o.replaces, 60) });
  const ctx = { goal: want ? want.description : goal, trace, ...(want ? { done: want.done } : {}) };
  let out = await ask();
  if (!out || out.repeatable !== true) return null;
  // Every learned flow goes through the checks (checkLearnedFlow, rules LF01-LF15). One chance to fix what failed, then it is dropped.
  let saved = saveLearnedFlow(host, toFlow(out), ctx);
  if (saved?.errors) {
    out = await ask(`\n\nYour previous answer was:\n${JSON.stringify(out).slice(0, 3000)}\nIt failed these checks, so it was not saved:\n${saved.errors.map((e) => '- ' + e).join('\n')}\nFix every one (or reply {"repeatable":false} if the flow cannot be written without breaking them).`);
    if (!out || out.repeatable !== true) return null;
    saved = saveLearnedFlow(host, toFlow(out), ctx);
    if (saved?.errors) { console.warn(`learned flow for ${host} not saved:`, saved.errors); return null; }
  }
  return saved ? { host, ...saved } : null;
}

/**
 * 2c. A flow needs a fix: it failed in a run, or the run finished but had to work around steps that no longer match the page.
 * Ask the AI which step went wrong and for a patched version; change only that step if it can.
 *  - A flow Sqiril learned is patched at once, on trial: the old text is kept and the next run decides (recordFlowRuns).
 *  - A flow a person wrote, recorded or imported is never rewritten: the fix is kept as a suggestion they accept or dismiss.
 * mode: 'failed' | 'adapted'. observations: what the copilot reported during the run (flow_report), the best evidence there is.
 * Returns { host, name, failsAt, note, kind: 'patched' | 'suggested' } or null.
 */
export async function repairFlow({ host, name, goal, trace, settings, observations = [], mode = 'failed' }) {
  const flow = (siteFlows(host) || []).find((f) => f.name === name);
  if (!flow) return null;
  const learned = flow.source === 'learned', dir = flowDir(host);
  if (learned ? flow.meta?.trial === 'yes' : !health.canSuggest(dir, name)) return null;
  const steps = [];
  for (const t of trace || []) { const line = `${hostKey(t.host) === hostKey(host) ? '' : `[${t.host}] `}${t.step}`; if (steps[steps.length - 1] !== line) steps.push(line); }
  if (!steps.length && !observations.length) return null; // nothing to learn from
  const seen = observations.map((o) => `- ${o.outcome === 'failed' ? 'Step ' + (o.step || '?') + ' could not be done' : 'Step ' + (o.step || '?') + ' did not match the page, worked around'}${o.saw ? `. The page showed: ${o.saw}` : ''}${o.did ? `. What worked instead: ${o.did}` : ''}`);
  const head = mode === 'adapted'
    ? `A browser assistant followed a saved flow on ${host} and finished the task, but some steps no longer match the page and it had to work around them. Update the flow so it matches what works now.`
    : `A browser assistant followed a saved flow on ${host}, but a step did not work. Find the step that went wrong and fix it.`;
  const prompt = `${head}

The flow "${name}": ${flow.description}
${flow.body}
${seen.length ? `\nWhat the assistant reported about the flow while it ran (the best evidence):\n${seen.join('\n')}\n` : ''}
What the assistant did in that run (last steps):
${steps.slice(-30).join('\n') || '(not recorded)'}

Task it was doing: ${goal.slice(0, 300)}

Rules:
- "fails_at": the number of the first flow step that did not match the page (0 if you cannot tell).
- "note": one sentence, under 160 characters, on what the page really looks like now. No personal data, no links.
- Change as little as possible: keep every step that still looks right as it is. Only fix, reorder or remove the failing step(s).
- Write every step you change in the form code can run: ${RUNNABLE_STYLE}
- Same rules as for writing a flow: 2 to 12 short steps, inputs as {name}, quote only labels that appear in the steps it took or in the flow above, no passwords, no numbers, no links, no terminal commands.
- If the run gives no clue how to fix it (the page was down, the user needed to sign in, the site changed in a way the steps cannot show), reply {"patch":false,"note":"..."}.

Reply with ONLY JSON: {"patch":true,"fails_at":3,"note":"...","description":"${flow.description.replace(/"/g, "'").slice(0, 120)}","inputs":${JSON.stringify(flow.inputs || [])},"steps":["..."]}  or  {"patch":false,"note":"..."}`;
  const toFlow = (o) => ({ name, description: clean(o.description, 200) || flow.description, inputs: o.inputs, steps: Array.isArray(o.steps) ? o.steps.map((x) => clean(x, 300)) : [], replaces: name });
  const ctx = (o) => ({ goal, trace, repair: { failsAt: Number(o.fails_at) || 0, note: clean(o.note, 160) }, suggest: !learned });
  // A learned flow is saved on trial; a flow the user owns is checked the same way, then kept as a suggestion.
  const attempt = (o) => {
    if (learned) return saveLearnedFlow(host, toFlow(o), ctx(o));
    const c = checkLearnedFlow(host, toFlow(o), ctx(o));
    if (c.errors.length) return { errors: c.errors };
    const f = c.flow, text = proposedFlowText(dir, name, f.steps, f.description);
    if (!text) return { errors: ['[LF16] The flow file could not be read.'] };
    health.saveSuggestion(dir, name, { text: text.next, old: text.old, note: clean(o.note, 160), failsAt: Number(o.fails_at) || 0, reason: mode });
    return { name };
  };
  let out = await askJson(prompt, { provider: settings.provider });
  if (!out || out.patch !== true) return null;
  let saved = attempt(out);
  if (saved?.errors) {
    out = await askJson(`${prompt}\n\nYour previous answer was:\n${JSON.stringify(out).slice(0, 3000)}\nIt failed these checks, so it was not saved:\n${saved.errors.map((e) => '- ' + e).join('\n')}\nFix every one (or reply {"patch":false,"note":"..."}).`, { provider: settings.provider });
    if (!out || out.patch !== true) return null;
    saved = attempt(out);
    if (saved?.errors) return null;
  }
  return saved ? { host, name: saved.name, failsAt: Number(out.fails_at) || 0, note: clean(out.note, 160), kind: learned ? 'patched' : 'suggested' } : null;
}

/** 2d. A failed run used several learned flows: which of them failed? Returns a Set of 'host|name' (all of them when unclear). */
export async function blameFlows({ usedFlows, goal, trace, settings }) {
  const cand = [], seen = new Set();
  for (const u of usedFlows) {
    const host = path.basename(u.dir), k = `${host}|${u.name}`;
    if (seen.has(k)) continue; seen.add(k);
    const f = (siteFlows(host) || []).find((x) => x.name === u.name);
    if (f?.source === 'learned') cand.push({ k, host, name: u.name, description: f.description });
  }
  const all = new Set(cand.map((c) => c.k));
  if (cand.length < 2 || !trace?.length) return all;
  const steps = [];
  for (const t of trace) { const line = `[${t.host}] ${t.step}`; if (steps[steps.length - 1] !== line) steps.push(line); }
  const out = await askJson(`A browser assistant used several saved flows, one after another, and the task did not finish. Which flow failed?

Flows used, in order:
${cand.map((c, i) => `${i + 1}. ${c.name} (${c.host}): ${c.description}`).join('\n')}

What the assistant did (last steps):
${steps.slice(-30).join('\n')}

Task: ${goal.slice(0, 300)}

Name only the flows whose steps did not work on the page. Flows that finished their part are not to blame. If you cannot tell, name them all.
Reply with ONLY JSON: {"failed":["flow-name"]}`, { provider: settings.provider }).catch(() => null);
  const names = new Set((Array.isArray(out?.failed) ? out.failed : []).map(String));
  const pick = new Set(cand.filter((c) => names.has(c.name)).map((c) => c.k));
  return pick.size ? pick : all;
}

/**
 * The user's thumbs-down on a run that finished: the flows it used did not do what was wanted. Counts it against them
 * (one blame call when several were used), then asks for a patch like after any failed run. Returns the notes to show.
 */
export async function rateRunDown({ usedFlows, goal, trace, settings }) {
  const notes = [];
  const blamed = await blameFlows({ usedFlows, goal, trace, settings }).catch(() => null);
  for (const r of demoteFlowRuns(usedFlows, blamed)) {
    let fixed = null;
    if (settings.learnFromChats !== false) fixed = await repairFlow({ host: r.host, name: r.name, goal, trace, settings }).catch(() => null);
    if (fixed) notes.push(`Flow ${r.name} on ${r.host} marked as not working${fixed.failsAt ? ` at step ${fixed.failsAt}` : ''}: patched it, to be tried on the next run`);
    else if (r.status === 'broken') notes.push(`Flow ${r.name} on ${r.host} set aside until a working run replaces it`);
    else notes.push(`Flow ${r.name} on ${r.host} marked as not working`);
  }
  return notes;
}

/** 3. A summary and keywords for a saved page, so searching by other words still finds it. */
export async function enrichPage(id, { settings }) {
  const e = kb.get(id);
  if (!e || e.kind !== 'page' || e.summary) return;
  const out = await askJson(`Summarize this saved web page for a search index.
Reply with ONLY JSON: {"summary":"1-2 plain sentences on what the page is about","keywords":["up to 12 topics, synonyms and related terms someone might search for"]}

Title: ${e.title}
Text:
${e.content.slice(0, 4000)}`, { provider: settings.provider });
  const summary = clean(out.summary, 400);
  const words = (Array.isArray(out.keywords) ? out.keywords : []).map((k) => clean(String(k), 40)).filter(Boolean).slice(0, 12);
  if (summary) kb.setSummary(id, `${summary}\nKeywords: ${words.join(', ')}`);
}

/**
 * 4. Consolidate the graph: entities that are the same thing are joined (old names kept as aliases), duplicate or contradicting relations
 * are merged (the old ones kept as history), habits shown by 3+ earlier tasks become relations, unconfirmed guesses fade after 90 days,
 * and entities nothing points to any more are dropped. Pinned relations are never touched. Throws if the AI can't be reached.
 */
export async function tidy({ settings }) {
  const all = mem.relations({ limit: 2000 }), eps = kb.episodes(40), now = Date.now();
  let faded = 0;
  for (const r of all) if (r.source === 'inferred' && !r.pinned && !r.use_count && now - r.updated > 90 * 86400000) { mem.removeRelation(r.id); faded++; }
  const rels = mem.relations({ limit: 400 }).filter((r) => !r.pinned);
  const ents = mem.entities().filter((e) => e.id !== mem.YOU);
  let merged = 0, joined = 0, habits = 0;
  if (rels.length >= 4 || ents.length >= 4 || eps.length >= 6) {
    const out = await askJson(`Tidy the memory graph of a browser assistant about one user.

ENTITIES (with ids):
${ents.slice(0, 300).map((e) => `@${e.id} ${e.name} (${e.type})`).join('\n') || '(none)'}

RELATIONS (newest first, with ids):
${rels.map((r) => `#${r.id} ${r.subj_name} - ${r.pred} - ${r.obj_name || JSON.stringify(r.value)}: ${r.text}`).join('\n') || '(none)'}

EARLIER TASKS (newest first):
${eps.map((e) => `- ${e.content}`).join('\n') || '(none)'}

Do four things:
1. "join": entities that are clearly the same thing under different names ("Acme" and "Acme Corp"). Give their ids and the best name.
2. "merge": relations that say the same thing, or where a newer one contradicts an older one. Give the ids and one sentence that replaces them (nothing invented, keep the newest information).
3. "habits": a lasting preference clearly shown by AT LEAST THREE earlier tasks (not one-offs) that is not already a relation. Usually none.
4. Leave everything else alone.

Reply with ONLY JSON: {"join":[{"ids":[4,9],"name":"Acme"}],"merge":[{"ids":[3,9],"text":"..."}],"habits":[{"relation":"prefers","value":"...","text":"..."}]}`, { provider: settings.provider });
    const entIds = new Set(ents.map((e) => e.id));
    for (const j of (Array.isArray(out.join) ? out.join : []).slice(0, 20)) {
      const ids = (Array.isArray(j?.ids) ? j.ids : []).map(Number).filter((i) => entIds.has(i));
      if (ids.length < 2) continue;
      const into = ids[0];
      mem.mergeEntities(ids.slice(1), into);
      const name = clean(j.name, 80);
      if (name) { try { mem.renameEntity(into, name); } catch { /* name taken: keep the old one */ } }
      for (const i of ids.slice(1)) entIds.delete(i);
      joined += ids.length - 1;
    }
    const valid = new Set(rels.map((r) => r.id));
    for (const m of (Array.isArray(out.merge) ? out.merge : []).slice(0, 20)) {
      const ids = (Array.isArray(m?.ids) ? m.ids : []).map(Number).filter((i) => valid.has(i));
      const text = clean(m?.text, 240);
      if (ids.length < 2 || text.length < 5 || SECRET.test(text)) continue;
      const keep = mem.getRelation(ids[0]);
      if (!keep) continue;
      mem.editRelation(keep.id, text);
      mem.supersedeRelations(ids.slice(1), keep.id);
      for (const i of ids) valid.delete(i);
      merged += ids.length - 1;
    }
    for (const h of (Array.isArray(out.habits) ? out.habits : []).slice(0, 3)) {
      const text = clean(h?.text, 240);
      if (text.length < 5 || SECRET.test(text)) continue;
      mem.relate({ subj: mem.YOU, pred: h.relation || 'habit', value: clean(h.value, 200) || text, text, source: 'inferred' }); habits++;
    }
  }
  const dropped = mem.dropOrphans();
  const after = mem.relations({ limit: 2000 }).length;
  setMeta('kbTidyCount', after);
  return { before: all.length, after, faded, habits, joined, dropped, merged };
}

/** Pages read during the task, saved when the user turned that on. */
function savePagesRead(page) {
  const saved = [];
  for (const p of [...page.visited.values()].slice(-3)) {
    if (SKIP_PAGES.test(p.url)) continue;
    kb.add({ kind: 'page', title: p.title || p.url, url: p.url, content: p.text });
    saved.push(p.title || p.url);
  }
  return saved;
}

/** Sites the run worked on (from its addresses), most used first, at most 3. */
function runHosts(page) {
  const c = {};
  for (const u of page.urls || []) { try { const h = hostKey(new URL(u).hostname); if (h.includes('.')) c[h] = (c[h] || 0) + 1; } catch { /* not a URL */ } }
  return Object.keys(c).sort((a, b) => c[b] - c[a]).slice(0, 3);
}

/** Runs after every task. Never throws. */
export async function afterRun({ goal, history, ok, page, settings, emit, usedFlows = [], stopped = false, noMemory = false }) {
  const note = (text) => { try { emit('status', text); } catch { /* window closed */ } };
  const usedFlow = usedFlows.length > 0;
  try {
    // A failed run that went through a shortcut counts against it (two in a row and it is set aside).
    if (!ok && !stopped && !page.sawPrivate) for (const host of runHosts(page)) {
      const sc = learnShortcuts({ host, goal, urls: page.urls || [], ok: false });
      if (sc.broken.length) note(`A shortcut for ${host} failed again: set aside until a working run replaces it`);
    }
    // How the flows used in this run did. A run the user stopped says nothing about a flow.
    if (usedFlow && !stopped && !page.sawPrivate) {
      const keyOf = (u) => `${path.basename(u.dir)}|${u.name}`;
      // What the copilot reported during the run decides first: a flow it gave up on failed even if the task got done another way,
      // and a sign-in wall or a site that was down says nothing about the flow.
      const verdicts = new Map();
      for (const u of usedFlows) if (!verdicts.has(keyOf(u))) verdicts.set(keyOf(u), health.verdict(u.name, ok));
      const blamed = !ok && settings.learnFromChats !== false ? await blameFlows({ usedFlows, goal, trace: page.trace, settings }).catch(() => null) : null;
      const handled = new Set();
      for (const r of recordFlowRuns(usedFlows, ok, blamed, verdicts)) {
        const vd = verdicts.get(`${r.host}|${r.name}`);
        if (r.patched === 'kept') note(`The patched flow ${r.name} on ${r.host} worked: the fix is kept`);
        if (r.patched === 'reverted') note(`The patched flow ${r.name} on ${r.host} did not help: back to the earlier version`);
        if (r.patched) { handled.add(`${r.host}|${r.name}`); continue; }
        // A failure is not the end of a flow: find the step that broke and try a patch on the next run.
        let fixed = null;
        if (r.failed && settings.learnFromChats !== false) { handled.add(`${r.host}|${r.name}`); fixed = await repairFlow({ host: r.host, name: r.name, goal, trace: page.trace, settings, observations: health.observations(r.name), mode: 'failed' }).catch(() => null); }
        if (fixed) { note(`Flow ${r.name} on ${r.host} failed${fixed.failsAt ? ` at step ${fixed.failsAt}` : ''}: patched it, to be tried on the next run`); continue; }
        if (r.changed && r.status === 'verified') note(`Flow ${r.name} on ${r.host} worked again: it is now verified`);
        if (r.changed && r.status === 'broken') note(`Flow ${r.name} on ${r.host} failed again: set aside until a working run replaces it`);
      }
      // Every flow, whoever wrote it: keep its record, say when a failure was not its fault, and look for a fix when the page has moved on.
      for (const [k, vd] of verdicts) {
        const [host, name] = k.split('|'), u = usedFlows.find((x) => keyOf(x) === k);
        if (vd.skip) { note(`Flow ${name} on ${host} was not counted: ${{ login: 'a sign-in was needed', blocked: 'the site blocked it', site: 'the site was not working', user: 'you stopped it', other: 'something else was in the way' }[vd.cause] || 'something else was in the way'}`); continue; }
        health.record(u.dir, name, vd);
        if (settings.learnFromChats === false || handled.has(k)) continue;
        const f = (siteFlows(host) || []).find((x) => x.name === name);
        if (!f) continue;
        if (vd.ok && !vd.adapted.length) continue;
        const fixed = await repairFlow({ host, name, goal, trace: page.trace, settings, observations: health.observations(name), mode: vd.ok ? 'adapted' : 'failed' }).catch(() => null);
        if (fixed?.kind === 'suggested') note(`Suggested a fix for the flow ${name} on ${host}${fixed.failsAt ? ` (step ${fixed.failsAt})` : ''}: review it in Site packs`);
        else if (fixed) note(`Flow ${name} on ${host} needed workarounds${fixed.failsAt ? ` at step ${fixed.failsAt}` : ''}: updated it, to be tried on the next run`);
      }
    }
    if (settings.learnFromChats !== false) {
      const { facts } = noMemory ? { facts: [] } : await learnMemory({ history, goal, ok, page, settings }).catch(() => ({ facts: [] }));
      if (facts.length) note(`Remembered: ${facts.join('; ')}`);
      if (ok && !page.sawPrivate) {
        const [sites, flow] = await Promise.all([
          learnSites({ goal, trace: page.trace, settings }).catch(() => []),
          learnFlow({ goal, trace: page.trace, commands: page.commands, usedFlow, isPrivate: page.sawPrivate, settings }).catch(() => null),
        ]);
        if (sites.length) note(`Learned how ${sites.join(', ')} works`);
        if (flow) note(`${flow.updated ? 'Improved' : 'Saved'} a flow for ${flow.host}: ${flow.name}`);
        for (const host of runHosts(page)) {
          const sc = learnShortcuts({ host, goal, urls: page.urls || [], ok: true, description: flow?.host === host ? flow.description : '' });
          if (sc.added.length) note(`Learned a shortcut for ${host}: ${sc.added[0]}${sc.added.length > 1 ? ` (+${sc.added.length - 1})` : ''}`);
          if (sc.verified.length) note(`A shortcut for ${host} worked again: it is now verified`);
        }
      }
      // Tidy automatically once the list has grown noticeably since the last time.
      const n = mem.relations({ limit: 2000 }).length;
      if (n >= 30 && n - (meta('kbTidyCount') ?? 0) >= 10) await tidy({ settings }).catch(() => setMeta('kbTidyCount', n));
    }
    if (ok && settings.rememberPages && !page.sawPrivate) {
      const pages = savePagesRead(page);
      if (pages.length) note(`Saved to your knowledge: ${pages.join('; ')}`);
    }
  } catch { /* background learning must never disturb the chat */ }
}
