// Makes a file readable by the current user only. It can hold the API key or the connection token.
// Linux and macOS: mode 0600. Windows ignores modes, so the inherited permissions are removed with icacls and only this user is granted access.
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

export const lockCommand = (file, platform = process.platform, user = os.userInfo().username) =>
  platform === 'win32' ? { cmd: 'icacls', args: [file, '/inheritance:r', '/grant:r', `${user}:(F)`] } : null;

export function lockFile(file) {
  try {
    const c = lockCommand(file);
    if (c) execFileSync(c.cmd, c.args, { stdio: 'ignore', timeout: 10000 });
    else fs.chmodSync(file, 0o600);
  } catch { /* the file still works, just with the OS default permissions */ }
}
