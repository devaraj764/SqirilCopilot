// One-shot text question to whichever AI the user chose (no tools, no browsing). Used for background learning.
import { spawn } from 'node:child_process';
import { resolveCommand, envFor, killTree } from '../base/bin.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askApi } from './api-agent.js';
import { args as modelArgs } from './models.js';
import { load as loadSettings } from '../base/settings.js';

function runProc(cmd, args, input, timeout = 90000, extraEnv = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-llm-'));
  return new Promise((resolve, reject) => {
    let r; try { r = resolveCommand(cmd, typeof args === 'function' ? args(work) : args); } catch (e) { fs.rmSync(work, { recursive: true, force: true }); return reject(e); }
    const child = spawn(r.cmd, r.args, { cwd: work, env: envFor(r, { ...process.env, ...extraEnv }), stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    const timer = setTimeout(() => killTree(child), timeout);
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', (e) => { clearTimeout(timer); fs.rmSync(work, { recursive: true, force: true }); reject(e); });
    child.on('close', () => { clearTimeout(timer); fs.rmSync(work, { recursive: true, force: true }); resolve(out); });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

export async function ask(prompt, { provider, model = '', api = null }) {
  const m = modelArgs(provider, model); // the model chosen for this kind of job; none means the agent's own
  if (provider === 'claude-code') {
    return runProc('claude', ['-p', '--no-session-persistence', '--disable-slash-commands', '--tools', '', '--strict-mcp-config', '--output-format', 'text', ...m], prompt);
  }
  if (provider === 'antigravity') {
    // The prompt is an argument; headless mode auto-denies every tool, so this is a plain text answer.
    const out = await runProc('agy', ['-p', prompt, '--output-format', 'json', '--sandbox'], '');
    try { return String(JSON.parse(out).response ?? ''); } catch { return out; }
  }
  if (provider === 'gemini') {
    // A plain answer: no tools at all (an allowlist of one name nothing matches), in a private folder.
    const out = await runProc('gemini', (w) => {
      fs.mkdirSync(path.join(w, '.gemini'));
      fs.writeFileSync(path.join(w, '.gemini', 'settings.json'), JSON.stringify({ tools: { core: ['mcp_none_*'] }, general: { enableAutoUpdate: false, checkForUpdates: false }, telemetry: { enabled: false } }));
      return ['-p', prompt, '--output-format', 'json', ...m];
    }, '', 90000, { GEMINI_CLI_TRUST_WORKSPACE: 'true' });
    try { return String(JSON.parse(out.slice(out.indexOf('{'))).response ?? ''); } catch { return out; }
  }
  if (provider === 'api') return askApi(prompt, api || loadSettings());
  if (provider === 'opencode') {
    const out = await runProc('opencode', ['run', '--format', 'json', ...m, prompt], '');
    let text = '';
    for (const line of out.split('\n')) { try { const ev = JSON.parse(line); if (ev.type === 'text' && ev.part?.text) text += ev.part.text; } catch { /* not json */ } }
    return text;
  }
  const out = await runProc('codex', (w) => ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '-C', w, '-s', 'read-only', ...m, '-'], prompt);
  let text = '';
  for (const line of out.split('\n')) { try { const ev = JSON.parse(line); if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') text = ev.item.text; } catch { /* not json */ } }
  return text;
}

/** ask() and parse the first JSON object in the reply. */
export async function askJson(prompt, opts) {
  const raw = await ask(prompt, opts);
  const json = /\{[\s\S]*\}/.exec(raw || '')?.[0];
  if (!json) throw new Error('The AI did not answer in the expected format');
  return JSON.parse(json);
}
