// Stands in for Electron's `app` in files copied from SqirilBrowser, so they run in a plain Node process.
// Only getPath('userData') and getPath('appData') are used by the copied modules.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dir = process.env.SQIRIL_DATA || path.join(os.homedir(), '.sqiril-copilot');
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

export const app = {
  getPath: (name) => (name === 'userData' ? dir : name === 'pictures' ? path.join(os.homedir(), 'Pictures') : path.dirname(dir)),
};
