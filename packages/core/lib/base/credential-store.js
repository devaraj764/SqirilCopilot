// Reads the pairing token the desktop app keeps in the operating system's credential store (service dev.sqiril.copilot, entry
// core-token), so a core that is started on its own (npm run app:dev, the command line) uses the SAME token as the app. Without
// this the two differ, and everything that was set up with one token (the Claude Code / Codex MCP entry, the paired Chrome
// extension) is refused with HTTP 401 as soon as you switch from the app to a dev core or back.
//
// Read only, only this one entry, never written here. Linux only for now (Secret Service, through `secret-tool`): macOS would
// show a keychain access prompt for node and Windows needs another way in, and neither is tested, so there the file token is used
// as before. Silent on any failure (no secret-tool, locked keyring, no entry): the caller then falls back to the token file.
import { spawnSync } from 'node:child_process';

export const SERVICE = 'dev.sqiril.copilot';
export const ACCOUNT = 'core-token';
const TOKEN_RE = /^[A-Za-z0-9]{32,}$/;
let cached;

export function readStoredToken({ platform = process.platform, run = spawnSync, env = process.env, fresh = false } = {}) {
  if (env.SQIRIL_NO_KEYCHAIN === '1' || platform !== 'linux') return '';
  if (cached !== undefined && !fresh) return cached;
  let token = '';
  try {
    const r = run('secret-tool', ['lookup', 'service', SERVICE, 'username', ACCOUNT], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] });
    const t = String(r?.stdout ?? '').trim();
    if (r?.status === 0 && TOKEN_RE.test(t)) token = t;
  } catch { /* no secret-tool, or it failed: use the file */ }
  if (!fresh) cached = token;
  return token;
}
