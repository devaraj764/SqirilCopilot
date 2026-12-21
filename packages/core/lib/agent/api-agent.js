// "Model API" provider: drives the browser with any OpenAI-compatible chat API (OpenAI, OpenRouter, Groq, DeepSeek, Ollama, LM Studio...)
// instead of a coding agent. Sqiril runs the loop itself and calls its own tool server, so the approvals, the secret-field checks
// and the prompt-injection guards in the tools apply exactly as they do for the coding agents.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const MAX_STEPS = 80;
const WARN_AT = 60;
const TRIM_BATCH = 4; // how many old results are cut at once (see trimOld)
const TRIMMED = '\n…[older result trimmed; read the page again if you need it]';
const KEEP_FULL = 4; // the newest tool results stay whole; older page reads are cut down so the chat stays small and fast
const OLD_LIMIT = 1500;

/** The API address, tidied: https anywhere, http only on this computer (so a key never travels in the clear). Returns '' when not usable. */
export function cleanApiUrl(v) {
  let u; try { u = new URL(String(v || '').trim()); } catch { return ''; }
  const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(u.hostname);
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local)) || u.username || u.password) return '';
  return (u.origin + u.pathname).replace(/\/+$/, '');
}

export const apiHeaders = (key) => ({ 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) });

function explain(status, body, url) {
  const msg = (() => { try { const j = JSON.parse(body); return j.error?.message || j.message || j.error || body; } catch { return body; } })();
  const text = String(typeof msg === 'string' ? msg : JSON.stringify(msg)).slice(0, 400);
  let hint = '';
  if (status === 401 || status === 403) hint = ' Check the API key in Settings.';
  else if (status === 404) hint = ` Check the address and the model name in Settings (${url}).`;
  else if (status === 429) hint = ' The service is rate limiting you; wait a moment or pick another model.';
  else if (/tool|function/i.test(text)) hint = ' This model may not support tool calling. Pick a model that does (for local models, for example Qwen or Llama 3.x).';
  return `The model API answered ${status}: ${text}${hint}`;
}

/**
 * Older page reads are cut down so the chat stays small. They are cut in batches, not one more every step: model APIs reuse their cached
 * work for the start of the conversation only while that start is byte-for-byte the same, so cutting one old result per step changed the
 * middle of the chat on every call and made the provider read the newest few page reads again each time (slower, and billed in full).
 * With batches the start stays the same for TRIM_BATCH - 1 calls out of every TRIM_BATCH. Exported for the test.
 */
export function trimOld(messages) {
  const tools = messages.map((m, i) => (m.role === 'tool' ? i : -1)).filter((i) => i >= 0);
  if (tools.length < KEEP_FULL + TRIM_BATCH) return; // not enough old ones yet: leave everything as it is
  const cut = tools.length - KEEP_FULL - ((tools.length - KEEP_FULL) % TRIM_BATCH); // a whole number of batches, oldest first
  for (const i of tools.slice(0, cut)) {
    const c = messages[i].content;
    if (typeof c === 'string' && c.length > OLD_LIMIT && !c.endsWith(TRIMMED)) messages[i] = { ...messages[i], content: `${c.slice(0, 300)}${TRIMMED}` };
  }
}

export async function runApi({ cfg, system, prompt, server, emit, signal }) {
  const base = cleanApiUrl(cfg.apiUrl), model = String(cfg.apiModel || '').trim();
  if (!base) return emit('error', 'Set the model API address in Settings first (for example https://api.openai.com/v1, or http://localhost:11434/v1 for Ollama).');
  if (!model) return emit('error', 'Choose a model in Settings first.');

  const client = new Client({ name: 'sqiril-model-api', version: '0.1.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: { Authorization: `Bearer ${server.token}` } } }));
    const tools = (await client.listTools()).tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description || '', parameters: t.inputSchema || { type: 'object', properties: {} } } }));
    const messages = [{ role: 'system', content: system }, { role: 'user', content: prompt }];
    for (let step = 0; step < MAX_STEPS; step++) {
      if (signal.aborted) return emit('status', 'Stopped.');
      trimOld(messages);
      if (step === WARN_AT) messages.push({ role: 'user', content: `You have used ${WARN_AT} of ${MAX_STEPS} steps. Finish soon: save your place with flow_progress (what is done, what is left), then tell the user in one line what remains so they can say "continue".` });
      let res, raw;
      try {
        res = await fetch(`${base}/chat/completions`, { method: 'POST', headers: apiHeaders(cfg.apiKey), body: JSON.stringify({ model, messages, tools, tool_choice: 'auto', stream: false }), signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]) });
        raw = await res.text();
      } catch (e) {
        if (signal.aborted) return emit('status', 'Stopped.');
        return emit('error', e.name === 'TimeoutError' ? 'The model did not answer within 3 minutes.' : `Could not reach the model API at ${base}: ${e.cause?.code || e.message}`);
      }
      if (!res.ok) return emit('error', explain(res.status, raw, base));
      let data; try { data = JSON.parse(raw); } catch { return emit('error', `The model API sent something that is not JSON (is the address right? ${base})`); }
      const u = data.usage;
      if (u) emit('usage', JSON.stringify({ input: u.prompt_tokens, output: u.completion_tokens, cacheRead: u.prompt_tokens_details?.cached_tokens }));
      const msg = data.choices?.[0]?.message;
      if (!msg) return emit('error', 'The model API sent no answer.');
      const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      if (!calls.length) {
        const text = String(msg.content || '').trim();
        return text ? emit('final', text) : emit('error', 'The model finished without an answer.');
      }
      if (String(msg.content || '').trim()) emit('thinking', String(msg.content).trim()); // text beside tool calls is the model thinking aloud
      messages.push({ role: 'assistant', content: msg.content || '', tool_calls: calls });
      for (const c of calls) {
        if (signal.aborted) return emit('status', 'Stopped.');
        let out;
        try {
          let args = {}; try { args = JSON.parse(c.function?.arguments || '{}'); } catch { throw new Error('The tool arguments were not valid JSON. Call the tool again with valid JSON.'); }
          const r = await client.callTool({ name: c.function?.name, arguments: args }, undefined, { signal });
          out = (r.content || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n') || '(no output)';
          if (r.isError) out = `Error: ${out}`;
        } catch (e) { out = `Error: ${e.message || e}`; }
        messages.push({ role: 'tool', tool_call_id: c.id, content: out });
      }
    }
    emit('error', `Stopped after ${MAX_STEPS} steps without finishing. What was done is saved: say "continue" to carry on, or ask again with a narrower request.`);
  } catch (e) {
    if (signal.aborted) emit('status', 'Stopped.'); else emit('error', String(e.message || e));
  } finally { client.close().catch(() => {}); }
}

/** One plain question, no tools (background learning). */
export async function askApi(prompt, cfg) {
  const base = cleanApiUrl(cfg.apiUrl), model = String(cfg.apiModel || '').trim();
  if (!base || !model) return '';
  const res = await fetch(`${base}/chat/completions`, { method: 'POST', headers: apiHeaders(cfg.apiKey), body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], stream: false }), signal: AbortSignal.timeout(90000) });
  if (!res.ok) return '';
  return String((await res.json()).choices?.[0]?.message?.content || '');
}

/** The model names the service offers, for the picker. */
const isLocal = (base) => { try { return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(new URL(base).hostname); } catch { return false; } };
const gb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : '');

const posNum = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0; };
const kTokens = (n) => (n >= 1048576 && n % 1048576 === 0 ? `${n / 1048576}M` : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1024 && n % 1024 === 0 ? `${n / 1024}K` : n >= 1000 ? `${Math.round(n / 1000)}K` : `${n}`); // 8192 is 8K, 131072 is 128K, 200000 is 200K
const money = (perToken) => { const n = Number(perToken) * 1e6; return Number.isFinite(n) && n >= 0 ? (n === 0 ? 'free' : `$${+n.toFixed(n < 1 ? 3 : 2)}`) : ''; };

/** What a /models entry says about a model, only if it says so: how much it can read (context), whether it can call tools (null when unknown), and the price. */
export function modelFacts(m) {
  const context = posNum(m?.context_length ?? m?.context_window ?? m?.max_context_length ?? m?.max_model_len ?? m?.top_provider?.context_length);
  const caps = [...(Array.isArray(m?.capabilities) ? m.capabilities : []), ...(Array.isArray(m?.supported_parameters) ? m.supported_parameters : [])].map((c) => String(c).toLowerCase());
  const tools = caps.length ? caps.some((c) => /^tools?$|tool_use|tool_choice|function_calling/.test(c)) : null;
  const inP = money(m?.pricing?.prompt), outP = money(m?.pricing?.completion);
  const price = inP && outP ? (inP === 'free' && outP === 'free' ? 'free' : `${inP} in · ${outP} out per M tokens`) : '';
  return { context, tools, price };
}
/** The facts as one short line for a list: "128K context · tools · $3 in · $15 out per M tokens". */
const factsLine = (f) => [f.context ? `${kTokens(f.context)} context` : '', f.tools === true ? 'tools' : f.tools === false ? 'no tool calling' : '', f.price].filter(Boolean).join(' · ');

const shown = new Map(); // what Ollama said about a model, kept while it is the same download: ollama address | model | size -> facts
async function ollamaShow(origin, id, size, timeoutMs) {
  const key = `${origin}|${id}|${size}`;
  if (shown.has(key)) return shown.get(key);
  let out = { context: 0, tools: null, chat: null };
  try {
    const res = await fetch(`${origin}/api/show`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: id }), signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) {
      const j = await res.json();
      const caps = Array.isArray(j?.capabilities) ? j.capabilities.map((c) => String(c).toLowerCase()) : null; // older Ollama does not say
      const ctxKey = Object.keys(j?.model_info || {}).find((k) => k.endsWith('.context_length'));
      out = { context: posNum(ctxKey ? j.model_info[ctxKey] : 0), tools: caps ? caps.includes('tools') : null, chat: caps ? caps.includes('completion') : null };
      shown.set(key, out);
    }
  } catch { /* not answered: the list shows the model without these facts */ }
  return out;
}

/** The models Ollama has downloaded, with their size and what it says each can do (/api/tags, then /api/show). null when this is not Ollama or it did not answer. */
export async function ollamaModels(base, { timeoutMs = 3000 } = {}) {
  if (!base || !isLocal(base)) return null;
  try {
    const origin = new URL(base).origin;
    const res = await fetch(`${origin}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const j = await res.json();
    if (!Array.isArray(j?.models)) return null;
    const list = j.models.map((m) => ({ id: String(m.model || m.name || ''), size: Number(m.size) || 0, params: String(m.details?.parameter_size || ''), quant: String(m.details?.quantization_level || ''), family: String(m.details?.family || '') }))
      .filter((m) => /^[\w.:/@\[\]-]{1,120}$/.test(m.id)).slice(0, 400);
    const facts = await Promise.all(list.map((m, i) => (i < 40 ? ollamaShow(origin, m.id, m.size, timeoutMs) : { context: 0, tools: null, chat: null }))); // asked together, for the first 40
    return list.map((m, i) => {
      const f = facts[i];
      const chat = f.chat ?? !(/bert/i.test(m.family) || /embed/i.test(m.id)); // what Ollama says; else a guess from the family and name: an embedding model cannot answer
      const note = [gb(m.size), m.params, m.quant, f.context ? `${kTokens(f.context)} context` : '', chat && f.tools === true ? 'tools' : chat && f.tools === false ? 'no tool calling' : ''].filter(Boolean).join(' · ');
      return { id: m.id, name: m.id, note, size: m.size, chat, context: f.context, tools: chat ? f.tools : null };
    });
  } catch { return null; }
}

/** The models a Model API connection offers. Ollama on this computer answers with the models it has downloaded; any other server with its /models list, and the facts that list gives. */
export async function listApiModels(cfg) {
  const base = cleanApiUrl(cfg.apiUrl); if (!base) return [];
  const own = await ollamaModels(base); if (own) return own;
  try {
    const res = await fetch(`${base}/models`, { headers: apiHeaders(cfg.apiKey), signal: AbortSignal.timeout(10000) });
    if (!res.ok) return [];
    const j = await res.json();
    return (j.data || j.models || []).map((m) => ({ id: String(m?.id || m?.name || m?.model || ''), facts: modelFacts(m) })).filter((m) => /^[\w.:/@\[\]-]{1,120}$/.test(m.id)).slice(0, 400)
      .map((m) => ({ id: m.id, name: m.id, note: factsLine(m.facts), context: m.facts.context, tools: m.facts.tools }));
  } catch { return []; }
}
