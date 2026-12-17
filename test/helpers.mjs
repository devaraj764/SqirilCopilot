// Each test file runs in its own process; this points the core at an empty data folder so tests never touch ~/.sqiril-copilot.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-test-'));
process.env.SQIRIL_DATA = dataDir;
process.env.SQIRIL_NO_KEYCHAIN = '1'; // tests never read the real credential store
process.on('exit', () => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* temp folder, the OS cleans it */ } });
