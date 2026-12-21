// Models the user can pick for each agent. Empty choice = the agent's own default (nothing is passed).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { resolveCommand, envFor } from '../base/bin.js';
import { listApiModels, ollamaModels } from './api-agent.js';
import { load as loadSettings } from '../base/settings.js';

export const OLLAMA_URL = 'http://localhost:11434/v1';

export const MODEL_RE = /^[A-Za-z0-9][\w.:/\[\]-]{0,79}$/; // safe to pass as one argument

const CLAUDE = [
  { id: 'opus', name: 'Opus', note: 'Most capable' },
  { id: 'sonnet', name: 'Sonnet', note: 'Balanced' },
  { id: 'haiku', name: 'Haiku', note: 'Fastest' },
];

function codex() {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.codex', 'models_cache.json'), 'utf8'));
    return (d.models || []).filter((m) => m.slug && m.visibility !== 'hide' && MODEL_RE.test(m.slug)).map((m) => ({ id: m.slug, name: m.display_name || m.slug, note: m.description || '' }));
  } catch { return []; }
}

function opencode() {
  return new Promise((resolve) => {
    let r; try { r = resolveCommand('opencode', ['models']); } catch { return resolve([]); }
    execFile(r.cmd, r.args, { timeout: 15000, maxBuffer: 1 << 20, env: envFor(r) }, (err, out) => {
      if (err) return resolve([]);
      resolve(String(out).split('\n').map((s) => s.trim()).filter((s) => MODEL_RE.test(s)).slice(0, 300).map((s) => ({ id: s, name: s, note: '' })));
    });
  });
}

// Gemini CLI's own aliases: they follow whatever the account's current models are, so they don't go stale.
const GEMINI = [
  { id: 'pro', name: 'Pro', note: 'Most capable' },
  { id: 'flash', name: 'Flash', note: 'Fast' },
  { id: 'flash-lite', name: 'Flash-Lite', note: 'Fastest' },
];

/** [{id,name,note}] for a provider; [] when the agent has no way to choose or the list can't be read. */
export async function list(provider) {
  if (provider === 'claude-code') return CLAUDE;
  if (provider === 'codex') return codex();
  if (provider === 'opencode') return opencode();
  if (provider === 'gemini') return GEMINI;
  if (provider === 'api') return listApiModels(loadSettings());
  return [];
}

/** Extra command-line arguments that select the model (none when nothing is chosen). */
export function args(provider, model) {
  if (!model || !MODEL_RE.test(model)) return [];
  if (provider === 'claude-code' || provider === 'opencode') return ['--model', model];
  if (provider === 'codex' || provider === 'gemini') return ['-m', model];
  return [];
}

/** The models of one saved Model API connection (not only the one in use), by its id. [] when it is gone or does not answer. */
export async function listConnection(id) {
  const cfg = loadSettings(), c = cfg.apiConnections.find((x) => x.id === id);
  if (!c) return [];
  return listApiModels({ apiUrl: c.url, apiKey: cfg.apiKeys[c.id] || '' });
}

/** Is Ollama running on this computer, and which models has it downloaded? Looks only at this computer's usual address. */
export async function detectOllama() {
  const models = await ollamaModels(OLLAMA_URL, { timeoutMs: 1500 });
  return { running: !!models, url: OLLAMA_URL, models: models || [] };
}
