// Finds an agent CLI (claude, codex, agy, opencode) so it can be started with spawn/execFile on any OS.
// On Windows an npm-installed CLI is a .cmd wrapper, and Node cannot start .cmd files without a shell. Running them through
// a shell would put the prompt through cmd.exe quoting, so instead we read the wrapper, find the script it runs, and start
// that script with node. A real .exe is started as is. Linux and macOS: the name is used unchanged.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

// Node for an npm wrapper: the node.exe npm put next to it, then the usual install folder, then PATH. With none of those (a
// GUI start whose PATH lacks Node), Sqiril's own Electron runs the script as Node, which needs ELECTRON_RUN_AS_NODE: callers
// pass the result's env to spawn through envFor().
function nodeFor(wrapperDir, dirs, env, exists, electron) {
  const tries = [wrapperDir, ...[env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean).map((p) => path.win32.join(p, 'nodejs')), ...dirs];
  for (const d of tries) { const f = path.win32.join(d, 'node.exe'); if (exists(f)) return { cmd: f }; }
  return electron ? { cmd: electron, env: { ELECTRON_RUN_AS_NODE: '1' } } : { cmd: 'node' };
}

/** The environment to start a resolved command with: the caller's own, plus whatever resolveCommand needs added. */
export const envFor = (r, base = process.env) => (r && r.env ? { ...base, ...r.env } : base);

export function resolveCommand(cmd, args = [], { platform = process.platform, env = process.env, exists = fs.existsSync, read = (f) => fs.readFileSync(f, 'utf8'), electron = process.versions.electron ? process.execPath : null } = {}) {
  if (platform !== 'win32') return { cmd, args };
  const dirs = String(env.PATH || env.Path || '').split(';').filter(Boolean);
  if (env.APPDATA) dirs.push(path.win32.join(env.APPDATA, 'npm'));
  if (cmd === 'agy' && env.LOCALAPPDATA) dirs.push(path.win32.join(env.LOCALAPPDATA, 'agy', 'bin'));
  const exts = ['.exe', '.com', '.cmd'];
  for (const ext of exts) {
    for (const d of dirs) {
      const f = path.win32.join(d, cmd + ext);
      if (!exists(f)) continue;
      if (ext !== '.cmd') return { cmd: f, args };
      // npm wrapper: ... "%dp0%\node_modules\pkg\bin\x.js" %*
      const m = /"%dp0%\\([^"]+\.(?:c|m)?js)"/i.exec(read(f)) || /"%~dp0\\([^"]+\.(?:c|m)?js)"/i.exec(read(f));
      if (m) { const n = nodeFor(d, dirs, env, exists, electron); return { ...n, args: [path.win32.join(d, m[1]), ...args] }; }
      throw new Error(`Found ${f} but cannot start it without a shell. Install ${cmd} so that a ${cmd}.exe is on PATH.`);
    }
  }
  return { cmd, args }; // not found: the caller's normal "is it installed?" error applies
}

// A prompt passed as one command-line argument must fit: Windows allows about 32,000 characters for the whole command line
// (quotes and backslashes get escaped, so they count twice) and Linux 128 KiB for one argument. When it would not fit, the
// oldest chat messages are left out, then the remembered knowledge, and as a last resort the rest is shortened.
// Returns the prompt (without head) and a note for the user when something was left out.
export function fitArg({ head = '', history = [], format = (h) => h.map((x) => x.text).join('\n'), memory = '', tail = '', platform = process.platform, limit = platform === 'win32' ? 26000 : 110000 }) {
  const size = (t) => (platform === 'win32' ? t.length + (t.match(/["\\]/g) || []).length : Buffer.byteLength(t));
  const fits = (t) => size(head + t) <= limit;
  let h = history;
  while (h.length && !fits(format(h) + memory + tail)) h = h.slice(1);
  let text = format(h) + memory + tail, note = '';
  const gone = history.length - h.length;
  if (gone) note = `the ${gone} oldest message${gone === 1 ? ' was' : 's were'} left out`;
  if (!fits(text)) { text = tail; note = 'earlier messages and remembered knowledge were left out'; }
  if (!fits(text)) { while (text.length && !fits(text)) text = text.slice(0, Math.floor(text.length * 0.9)); note = 'even the message itself had to be shortened'; }
  return { text, note };
}

// Stop a started command together with whatever it started. On Windows, killing cmd.exe or node leaves its children running
// (and holding the output pipes, so the run never finishes), so taskkill /T ends the whole tree. Elsewhere a command started
// with detached: true leads its own process group, which is killed as a group; otherwise the process alone is signalled.
export function killTree(child, { platform = process.platform, group = false, signal = 'SIGTERM', run = spawn } = {}) {
  if (!child || !child.pid) return;
  try {
    if (platform === 'win32') run('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => { try { child.kill(); } catch { /* gone */ } });
    else if (group) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch { /* already gone */ }
}
