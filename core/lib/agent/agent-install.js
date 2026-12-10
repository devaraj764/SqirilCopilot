// Installs a coding agent (Claude Code, Codex, OpenCode, Gemini CLI) when the user presses the Install button in Sqiril, or opens its download page (Antigravity).
// Only the fixed commands below can run: the button sends an agent id, never a command, and main checks the id against this table.
import { spawn } from 'node:child_process';
import { killTree } from '../base/bin.js';

const NPM = (pkg) => ({ kind: 'run', command: `npm install -g ${pkg}`, needs: 'npm' });
const PAGE = (url) => ({ kind: 'open', url });

/** What pressing Install does for this agent on this system. */
export function installPlan(id, platform = process.platform) {
  switch (id) {
    case 'claude-code': return NPM('@anthropic-ai/claude-code');
    case 'codex': return NPM('@openai/codex');
    case 'gemini': return NPM('@google/gemini-cli');
    case 'opencode': return platform === 'win32' ? PAGE('https://opencode.ai') : { kind: 'run', command: 'curl -fsSL https://opencode.ai/install | bash', needs: 'curl' };
    case 'antigravity': return PAGE('https://antigravity.google');
    default: return null;
  }
}

/** A short, plain next step for a failed install, from what the installer printed. */
export function hintFor(output, plan) {
  const t = String(output || '');
  if (/EACCES|permission denied|EPERM/i.test(t)) return 'npm cannot write to its global folder. Run the command in a terminal with sudo, or give npm a folder of your own: npm config set prefix ~/.npm-global, then add ~/.npm-global/bin to your PATH.';
  if (/not found|is not recognized|ENOENT/i.test(t) && plan?.needs === 'npm') return 'npm was not found. Install Node.js from nodejs.org first, then try again.';
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|network/i.test(t)) return 'The download failed. Check your internet connection (and any proxy), then try again.';
  return '';
}

const shellOf = (command, platform) => (platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', command]] : ['/bin/sh', ['-c', command]]);

function run(command, { platform = process.platform, timeout = 5 * 60 * 1000 } = {}) {
  return new Promise((resolve) => {
    const [cmd, args] = shellOf(command, platform);
    let out = '', timedOut = false;
    let child;
    try { child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env, detached: platform !== 'win32' }); } catch (e) { return resolve({ code: -1, out: String(e.message || e) }); }
    const add = (d) => { out = (out + d).slice(-4000); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const timer = setTimeout(() => { timedOut = true; killTree(child, { platform, group: platform !== 'win32' }); /* npm and curl | sh start children of their own */ }, timeout);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: String(e.message || e) }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: timedOut ? -2 : code, out }); });
  });
}

/** Run the install for one agent. Returns { ok, opened?, output, error?, hint? }; `opened` is a page for the caller to open. */
export async function installAgent(id, { platform = process.platform, exec = run } = {}) {
  const plan = installPlan(id, platform);
  if (!plan) return { ok: false, output: '', error: 'Unknown agent.' };
  if (plan.kind === 'open') return { ok: true, opened: plan.url, output: '' };
  const probe = await exec(`${plan.needs} --version`, { platform, timeout: 15000 });
  if (probe.code !== 0) return { ok: false, output: probe.out.trim(), error: `${plan.needs} is not available on this computer.`, hint: hintFor('not found', plan) || (plan.needs === 'npm' ? 'Install Node.js from nodejs.org first, then try again.' : 'Install curl, then try again.') };
  const r = await exec(plan.command, { platform });
  const output = r.out.trim().split('\n').slice(-12).join('\n');
  if (r.code === 0) return { ok: true, output };
  return { ok: false, output, error: r.code === -2 ? 'The install took too long and was stopped.' : 'The install did not finish.', hint: hintFor(r.out, plan) };
}
