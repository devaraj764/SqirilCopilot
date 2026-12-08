// Drive the browser with a locally installed coding agent (Claude Code, Codex, Antigravity or OpenCode) over MCP.
// Uses that tool's own login/subscription - Sqiril never holds an API key.
import { spawn, execFile } from 'node:child_process';
import { args as modelArgs } from './models.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMcpServer } from './mcp-server.js';
import { SYSTEM, historyBlock, recallFor } from './agent.js';

// The agents Sqiril can run, and the command each one is started with.
export const PROVIDERS = {
  'claude-code': { cmd: 'claude', name: 'Claude Code' },
  codex: { cmd: 'codex', name: 'Codex' },
  antigravity: { cmd: 'agy', name: 'Antigravity' },
  opencode: { cmd: 'opencode', name: 'OpenCode' },
};
import { resolveCommand, envFor, fitArg, killTree } from './bin.js';
import { pathReady } from './shell-path.js';
import { lockFile } from './private-file.js';
const run = (cmd, args) => new Promise((resolve) => { let r; try { r = resolveCommand(cmd, args); } catch { return resolve(false); } execFile(r.cmd, r.args, { timeout: 15000, env: envFor(r) }, (err, out) => resolve(!err)); });
const AGY_SERVER = 'sqiril-browser'; // Antigravity has no per-run MCP flag, so the server is added for the run and removed after

const NO_SHELL = 'Use ONLY the Sqiril tools (the "sqiril" MCP server) to do the task. To use the user\'s terminal call its run_command tool (the user approves each command); do not use any other shell, file or web tool.';

// Antigravity and OpenCode get the prompt as a command-line argument, which has a size limit (see fitArg in bin.js).
const ON_COMMAND_LINE = new Set(['antigravity', 'opencode']);
function fitCommandLine(head, history, memory, tail, emit, name) {
  const { text, note } = fitArg({ head, history, format: historyBlock, memory, tail });
  if (note) emit('status', `Long chat: ${note}, because ${name} takes its instructions on the command line, which has a size limit. Start a new chat (or use Claude Code or Codex) to keep everything.`);
  return text;
}

function lines(stream, onLine) {
  let buf = '';
  stream.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); } });
  stream.on('end', () => buf.trim() && onLine(buf));
}

export async function runCli({ provider, model, goal, history = [], page, emit, confirm, signal, persona = '', deny = [] }) {
  const SYS = persona ? `${SYSTEM}\n\n${persona}` : SYSTEM; // the chosen agent's focus (Research, Work, Teach) goes after the base prompt
  await pathReady(); // right after start-up the terminal's PATH may still be being read (shell-path.js)
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-'));
  const server = await startMcpServer({ page, confirm, emit, deny });
  let host = ''; try { host = page.hostOf(page.wc.getURL()); } catch { /* no web page open */ }
  const memory = await recallFor(goal, emit, host);
  // Claude Code and Codex read the prompt from stdin, so the current page goes in with it and the first step can act at once.
  // The others take the prompt on the command line, which has a length limit (small on Windows), so they ask for it.
  let first = '';
  if (provider === 'claude-code' || provider === 'codex') { try { first = await page.snapshot(); } catch { /* no readable page: the AI calls snapshot */ } }
  const tail = `Goal (the user's latest message): ${goal}\n\n${first
    ? `This is the current page, read just now (the same as the snapshot tool returns), so act on it directly; only call snapshot again if you need a fresh look without acting:\n${first}`
    : 'Start by calling the snapshot tool to see the current page.'}`;
  const prompt = ON_COMMAND_LINE.has(provider) ? fitCommandLine(`${SYS}\n\n${NO_SHELL}\n\n`, history, memory, tail, emit, PROVIDERS[provider].name) : `${historyBlock(history)}${memory}${tail}`;
  let cmd, args, env = { ...process.env };

  if (provider === 'claude-code') {
    const cfg = path.join(work, 'mcp.json'); // token in a 0600 file, not on the command line
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { sqiril: { type: 'http', url: server.url, headers: { Authorization: `Bearer ${server.token}` } } } }), { mode: 0o600 });
    lockFile(cfg);
    cmd = 'claude';
    args = ['-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--disable-slash-commands',
      '--tools', '', // no built-in tools; the only shell is Sqiril's approval-gated run_command
      '--strict-mcp-config', '--mcp-config', cfg, '--allowedTools', 'mcp__sqiril__*',
      '--append-system-prompt', `${SYS}\n\n${NO_SHELL}`];
  } else if (provider === 'codex') {
    env.SQIRIL_MCP_TOKEN = server.token;
    cmd = 'codex';
    args = ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '-C', work, '-s', 'read-only',
      '-c', `mcp_servers.sqiril.url="${server.url}"`,
      '-c', 'mcp_servers.sqiril.bearer_token_env_var="SQIRIL_MCP_TOKEN"',
      // Non-interactive runs can't ask Codex's own approval question, so pre-approve ONLY the sqiril tools.
      // Sensitive actions are still gated by Sqiril's own confirm_with_user dialog; shell stays read-only sandboxed.
      '-c', 'mcp_servers.sqiril.default_tools_approval_mode="approve"',
      '-'];
  } else if (provider === 'antigravity') {
    // Added for this run only (the secret changes every run) and removed in `finally`.
    await run('agy', ['mcp', 'remove', AGY_SERVER]);
    if (!(await run('agy', ['mcp', 'add', '--header', `Authorization: Bearer ${server.token}`, AGY_SERVER, server.url]))) { await server.close(); fs.rmSync(work, { recursive: true, force: true }); return emit('error', 'Could not set up Antigravity. Is "agy" installed and signed in?'); }
    cmd = 'agy';
    // Headless mode auto-denies everything not allowed here, so only the sqiril tools can run; its shell and file tools stay blocked.
    args = ['-p', `${SYS}\n\n${NO_SHELL}\n\n${prompt}`, '--output-format', 'stream-json', '--sandbox', '--settings', JSON.stringify({ permissions: { allow: [`mcp(${AGY_SERVER}/*)`] } })];
  } else if (provider === 'opencode') {
    cmd = 'opencode';
    // Config goes in the environment (not on the command line). Everything except the sqiril tools is denied.
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
      mcp: { sqiril: { type: 'remote', url: server.url, headers: { Authorization: `Bearer ${server.token}` }, enabled: true } },
      permission: { bash: 'deny', edit: 'deny', webfetch: 'deny', external_directory: 'deny' },
    });
    args = ['run', '--format', 'json', `${SYS}\n\n${NO_SHELL}\n\n${prompt}`];
  } else throw new Error(`Unknown provider ${provider}`);

  args.push(...modelArgs(provider, model)); // after the prompt-bearing args; flags are order-independent
  const stdinText = provider === 'codex' ? `${SYS}\n\n${NO_SHELL}\n\n${prompt}` : provider === 'claude-code' ? prompt : '';

  try {
    await new Promise((resolve) => {
      const r0 = resolveCommand(cmd, args);
      const child = spawn(r0.cmd, r0.args, { cwd: work, env: envFor(r0, env), stdio: ['pipe', 'pipe', 'pipe'] });
      const stop = () => killTree(child); // on Windows the whole tree, or the agent's own children keep running
      signal.addEventListener('abort', stop, { once: true });
      let sawFinal = false, stderr = '';
      const oc = { text: '' };

      child.on('error', (e) => { emit('error', e.code === 'ENOENT' ? `"${cmd}" was not found on PATH. Install it and sign in, then try again.` : String(e)); resolve(); });
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('close', (code) => {
        signal.removeEventListener('abort', stop);
        if (provider === 'opencode' && !signal.aborted && oc.text.trim()) { sawFinal = true; emit('final', oc.text.trim()); }
        if (signal.aborted) emit('status', 'Stopped.');
        else if (!sawFinal) {
          const hint = provider === 'opencode' && /is not a function|plugin/i.test(stderr) ? '\nOpenCode failed while loading one of its plugins (see "plugin" in ~/.config/opencode/opencode.json). Run "opencode upgrade", or pin or remove the plugin, then try again.' : '';
          emit('error', `${cmd} exited (${code}) without an answer.${stderr ? '\n' + stderr.trim().slice(-600) : ''}${hint}`);
        }
        resolve();
      });

      lines(child.stdout, (line) => {
        let ev; try { ev = JSON.parse(line); } catch { return; }
        if (provider === 'claude-code' && ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
          const blocks = ev.message.content, acting = blocks.some((b) => b.type === 'tool_use');
          for (const b of blocks) {
            if (b.type === 'thinking' && b.thinking?.trim()) emit('thinking', b.thinking.trim());
            else if (b.type === 'text' && acting && b.text?.trim()) emit('thinking', b.text.trim());
          }
        } else if (provider === 'codex' && ev.type === 'item.completed' && ev.item?.type === 'reasoning' && ev.item.text?.trim()) {
          emit('thinking', ev.item.text.trim());
        } else if (provider === 'claude-code' && ev.type === 'result') {
          sawFinal = true;
          const u = ev.usage || {};
          emit('usage', JSON.stringify({ input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens, cost: ev.total_cost_usd }));
          ev.is_error ? emit('error', String(ev.result || 'Claude Code reported an error')) : emit('final', String(ev.result || ''));
        } else if (provider === 'codex' && ev.type === 'item.completed' && ev.item?.type === 'agent_message') {
          sawFinal = true; emit('final', ev.item.text);
        } else if (provider === 'codex' && ev.type === 'turn.completed' && ev.usage) {
          const cached = ev.usage.cached_input_tokens || 0; // Codex counts cached tokens inside input_tokens
          emit('usage', JSON.stringify({ input: Math.max((ev.usage.input_tokens || 0) - cached, 0), output: ev.usage.output_tokens, cacheRead: cached }));
        } else if (provider === 'codex' && ev.type === 'error') {
          emit('error', String(ev.message || line));
        } else if (provider === 'antigravity' && ev.event === 'result') {
          sawFinal = true;
          const r = ev.result || {}, u = r.usage || {};
          emit('usage', JSON.stringify({ input: u.input_tokens, output: (u.output_tokens || 0) + (u.thinking_tokens || 0), cacheRead: u.cache_read_tokens }));
          if (r.status !== 'SUCCESS') emit('error', String(r.error || r.response || `Antigravity ended with status ${r.status}`));
          else if (!String(r.response || '').trim()) emit('error', r.denied_actions?.length ? 'Antigravity was blocked from using the browser tools.' : 'Antigravity finished without an answer.');
          else emit('final', String(r.response).trim());
        } else if (provider === 'opencode') {
          // Text between tool calls is the model thinking aloud; the text after the last tool call is the answer.
          if (ev.type === 'text' && ev.part?.text) oc.text += ev.part.text;
          else if (ev.type === 'tool_use') { if (oc.text.trim()) emit('thinking', oc.text.trim()); oc.text = ''; }
          else if (ev.type === 'step_finish' && ev.part?.tokens) {
            const t = ev.part.tokens;
            emit('usage', JSON.stringify({ input: t.input, output: (t.output || 0) + (t.reasoning || 0), cacheRead: t.cache?.read, cacheWrite: t.cache?.write, cost: ev.part.cost || undefined }));
          } else if (ev.type === 'error') { sawFinal = true; emit('error', String(ev.error?.data?.message || ev.error?.message || ev.error?.name || line)); }
        }
      });
      child.stdin.on('error', () => {});
      child.stdin.end(stdinText);
    });
  } finally {
    if (provider === 'antigravity') await run('agy', ['mcp', 'remove', AGY_SERVER]);
    await server.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
