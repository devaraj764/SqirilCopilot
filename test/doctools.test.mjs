import { dataDir } from './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const d = await import('../packages/core/lib/brain/doctools.js');
const made = await import('../packages/core/lib/brain/madefiles.js');
const chatfiles = await import('../packages/core/lib/brain/chatfiles.js');

/** A pretend computer: `programs` maps "program args" to { code, out }; anything else is "not found". Records what was run. */
const pretend = (programs) => {
  const ran = [];
  const hit = (cmd, args) => { const key = [cmd, ...args].join(' '); ran.push(key); const k = Object.keys(programs).find((p) => key === p || key.startsWith(p + ' ')); return k ? programs[k] : { code: -1, out: '', missing: true }; };
  d.setExec({ sync: (cmd, args) => hit(cmd, args), async: async (cmd, args, o) => { const r = hit(cmd, args); if (r.make) r.make(); (r.lines || []).forEach((l) => o?.onLine?.(l)); return r; } });
  return ran;
};
test.afterEach(() => d.setExec());

test('versions are read from what python prints, and the minimum is 3.9', () => {
  assert.deepEqual(d.parseVersion('Python 3.12.4'), [3, 12, 4]);
  assert.deepEqual(d.parseVersion('Python 3.9'), [3, 9, 0]);
  assert.equal(d.parseVersion('python: command not found'), null);
  assert.equal(d.atLeast([3, 9, 0]), true);
  assert.equal(d.atLeast([3, 8, 18]), false);
  assert.equal(d.atLeast([4, 0, 0]), true);
});

test('no Python, or an old one, is explained in plain words with what to install', () => {
  pretend({});
  let s = d.status();
  assert.equal(s.ready, false);
  assert.match(s.problem, /not installed/);
  assert.ok(s.fix);
  pretend({ 'python3 --version': { code: 0, out: 'Python 3.7.3' }, 'python --version': { code: 0, out: 'Python 2.7.18' } });
  s = d.status();
  assert.match(s.problem, /3\.7\.3, which is too old/);
  assert.match(d.describe(s), /too old/);
});

test('a Python without venv or pip is caught before anything is tried', () => {
  pretend({ 'python3 --version': { code: 0, out: 'Python 3.12.1' }, 'python3 -c import venv': { code: 1, out: 'No module' } });
  assert.match(d.status().problem, /no "venv" module/);
  pretend({ 'python3 --version': { code: 0, out: 'Python 3.12.1' }, 'python3 -c import venv': { code: 0, out: '' }, 'python3 -c import ensurepip': { code: 1, out: '' }, 'python3 -m pip --version': { code: 1, out: '' } });
  assert.match(d.status().problem, /neither "ensurepip" nor "pip"/);
  pretend({ 'python3 --version': { code: 0, out: 'Python 3.12.1' }, 'python3 -c import venv': { code: 0, out: '' }, 'python3 -c import ensurepip': { code: 1, out: '' }, 'python3 -m pip --version': { code: 0, out: 'pip 21.0.1 from /x (python 3.12)' } });
  assert.match(d.status().problem, /too old to install into a separate environment/);
});

test('a good Python with no environment yet is reported as ready to set up', () => {
  pretend({ 'python3 --version': { code: 0, out: 'Python 3.12.1' }, 'python3 -c import venv': { code: 0, out: '' }, 'python3 -c import ensurepip': { code: 0, out: '' } });
  const s = d.status();
  assert.equal(s.ready, false);
  assert.equal(s.problem, undefined);
  assert.equal(s.system, '3.12.1');
});

test('install makes the environment in Sqiril\'s folder and installs only the fixed packages', async () => {
  const py = d.venvPython();
  const libs = JSON.stringify({ 'python-docx': '1.1.2', openpyxl: '3.1.5', 'python-pptx': '1.0.2', pymupdf: '1.25.0' });
  const ran = pretend({
    'python3 --version': { code: 0, out: 'Python 3.12.1' }, 'python3 -c import venv': { code: 0, out: '' }, 'python3 -c import ensurepip': { code: 0, out: '' },
    [`python3 -m venv ${path.join(dataDir, 'doc-tools', 'venv')}`]: { code: 0, out: '', make: () => { fs.mkdirSync(path.dirname(py), { recursive: true }); fs.writeFileSync(py, ''); } },
    [`${py} -m pip install`]: { code: 0, out: '', lines: ['Collecting python-docx', 'Installing collected packages: lxml'] },
    [`${py} -c`]: { code: 0, out: libs },
  });
  const steps = [];
  const r = await d.install({ onStep: (t) => steps.push(t) });
  assert.equal(r.ok, true);
  assert.equal(r.python, py);
  assert.ok(py.startsWith(dataDir), 'inside the data folder');
  const pip = ran.find((c) => c.includes('-m pip install'));
  assert.match(pip, /--only-binary=:all: python-docx openpyxl python-pptx pymupdf<2$/);
  assert.ok(steps.some((t) => /private Python environment/.test(t)) && steps.includes('Collecting python-docx'));
  assert.match(d.describe(d.status()), /ready.*python-docx 1\.1\.2/s);
});

test('when only the system pip exists, the environment is made without pip and pip is pointed at it', async () => {
  const py = d.venvPython();
  const ran = pretend({
    'python3 --version': { code: 0, out: 'Python 3.14.4' }, 'python3 -c import venv': { code: 0, out: '' }, 'python3 -c import ensurepip': { code: 1, out: '' },
    'python3 -m pip --version': { code: 0, out: 'pip 25.1.1 from /usr/lib (python 3.14)' },
    [`python3 -m venv --without-pip`]: { code: 0, out: '', make: () => { fs.mkdirSync(path.dirname(py), { recursive: true }); fs.writeFileSync(py, ''); } },
    'python3 -m pip --python': { code: 1, out: 'ERROR: Could not find a version\nConnection error: Temporary failure in name resolution' },
  });
  const r = await d.install();
  assert.ok(ran.some((c) => c.startsWith(`python3 -m pip --python ${py} install`)));
  assert.equal(r.ok, false);
  assert.match(r.error, /internet connection/);
  assert.equal(fs.existsSync(path.join(dataDir, 'doc-tools', 'venv')), false, 'a failed setup leaves nothing half-made behind');
});

test('show_file takes only files inside Sqiril\'s folder, and gives them a card', () => {
  const f = path.join(made.dir(), 'sub');
  fs.mkdirSync(f, { recursive: true });
  fs.writeFileSync(path.join(f, 'out.pdf'), '%PDF-1.4');
  const r = made.adopt(path.join(f, 'out.pdf'));
  assert.equal(r.name, 'out.pdf');
  assert.equal(r.chat, 'made-files');
  assert.equal(path.dirname(r.path), made.dir());
  assert.equal(chatfiles.read('made-files', r.id).ok, true, 'the viewer can read it');
  assert.equal(made.adopt(r.path).id, r.id, 'a file already named that way is left as it is');
  const outside = path.join(dataDir, 'secret.txt'); fs.writeFileSync(outside, 'x');
  assert.throws(() => made.adopt(outside), /inside/);
  assert.throws(() => made.adopt('/etc/hostname'), /inside/);
  assert.throws(() => made.adopt(path.join(made.dir(), '..', '..', 'secret.txt')), /inside|No file/);
  assert.throws(() => made.adopt(path.join(made.dir(), 'missing.txt')), /No file/);
});
