// Gives Sqiril the same PATH as the user's terminal on macOS and Linux.
// An app opened from Finder, the Dock or a desktop launcher gets a short system PATH (on macOS just /usr/bin:/bin:/usr/sbin:/sbin),
// so agent CLIs installed with Homebrew, npm, nvm or their own installers (claude, codex, agy, opencode) and tools like node, npm
// and brew are "not found": the Copilot, agent installs and run_command all fail. Two steps: common install folders that exist
// are added at once (no waiting), then the PATH of the user's login shell is read in the background and added in front.
// Windows is left alone (GUI apps there get the full PATH; bin.js handles npm's folder).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

/** Folders that agent CLIs and their tools are commonly installed in, for this system. */
export function commonDirs(platform = process.platform, home = os.homedir(), env = process.env) {
  const h = (...p) => path.posix.join(home, ...p);
  const dirs = [h('.local', 'bin'), h('.claude', 'local'), h('.npm-global', 'bin'), h('.bun', 'bin'), h('.volta', 'bin'), h('.cargo', 'bin'), h('.opencode', 'bin'), h('bin')];
  if (env.NVM_BIN) dirs.push(env.NVM_BIN);
  if (platform === 'darwin') dirs.unshift('/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin');
  else dirs.push('/usr/local/bin', '/home/linuxbrew/.linuxbrew/bin', '/snap/bin');
  return dirs;
}

/** PATH with `extra` folders added (in front when `first`), without duplicates or empty entries. */
export function mergePath(current, extra, first = false) {
  const cur = String(current || '').split(':').filter(Boolean), add = extra.filter(Boolean);
  const all = first ? [...add, ...cur] : [...cur, ...add];
  return [...new Set(all)].join(':');
}

const MARK = '__SQIRIL_PATH__';
/** The PATH line printed by the login shell, between markers (shell start-up files may print other text too). */
export const parseShellOutput = (out) => { const m = new RegExp(`${MARK}([^\\n]*?)${MARK}`).exec(String(out)); return m ? m[1].trim() : ''; };

let ready = Promise.resolve();
/** Resolves once the login shell's PATH has been read (or that failed): starting an agent waits for it, briefly. */
export const pathReady = () => ready;

export function fixPath({ platform = process.platform, env = process.env, home = os.homedir(), exists = fs.existsSync, run = execFile } = {}) {
  if (platform === 'win32') return;
  env.PATH = mergePath(env.PATH, commonDirs(platform, home, env).filter((d) => { try { return exists(d); } catch { return false; } }));
  const shell = env.SHELL && path.isAbsolute(env.SHELL) ? env.SHELL : platform === 'darwin' ? '/bin/zsh' : '/bin/bash';
  ready = new Promise((resolve) => {
    try {
      // -i -l: a login, interactive shell reads the same files as a terminal (.zprofile, .zshrc, .bash_profile, .bashrc), where nvm and Homebrew add their folders.
      // ${PATH} in braces: $PATH__SQIRIL_PATH__ would be read as one (empty) variable name.
      run(shell, ['-ilc', `printf '%s' "${MARK}\${PATH}${MARK}"`], { timeout: 5000, env: { ...env, DISABLE_AUTO_UPDATE: 'true', ZSH_DISABLE_COMPFIX: 'true' } }, (err, out) => {
        const p = err ? '' : parseShellOutput(out);
        if (p) env.PATH = mergePath(env.PATH, p.split(':'), true);
        resolve();
      });
    } catch { resolve(); }
  });
}
