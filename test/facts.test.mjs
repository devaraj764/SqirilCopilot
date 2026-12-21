import './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { getDb } = await import('../packages/core/lib/base/db.js');
const mem = await import('../packages/core/lib/brain/memory.js');
const facts = await import('../packages/core/lib/brain/facts.js');

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ontology');
const graph = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'));
const reset = () => getDb().exec('DELETE FROM relations; DELETE FROM entities WHERE id <> 1; DELETE FROM fact_sources; DELETE FROM mentions; DELETE FROM keywords;');
const names = () => getDb().prepare('SELECT name FROM entities WHERE id <> 1 ORDER BY name').all().map((r) => r.name);
const rels = () => getDb().prepare('SELECT * FROM relations').all();

test('a calendar file becomes entities and relations, each with its quote and the line it was on', () => {
  reset();
  const r = facts.importGraph(graph('review.ics.json'), { path: '/tmp/review.ics' });
  assert.equal(r.entities, 4); assert.equal(r.unchanged, false);
  assert.deepEqual(names(), ['Asha Rao', 'Online', 'Ravi Kumar', 'Sqiril beta.4 release review']);
  const ev = getDb().prepare("SELECT type, subtype FROM entities WHERE name = 'Sqiril beta.4 release review'").get();
  assert.deepEqual({ ...ev }, { type: 'topic', subtype: 'event' }, 'an event is a topic of the kind event: memory keeps its eight types');
  const org = rels().find((x) => x.pred === 'organizes');
  assert.equal(org.source, 'file'); assert.equal(org.locator, 'line 9'); assert.match(org.evidence, /ORGANIZER;CN=Asha Rao/);
  assert.equal(org.text, 'Asha Rao organizes Sqiril beta.4 release review (from review.ics)');
  assert.ok(rels().some((x) => x.pred === 'starts_at' && x.value === '2026-12-22T10:00:00Z'), 'a property becomes a fact about its entity');
  assert.ok(rels().every((x) => x.src === r.src && x.evidence), 'every relation names its file and carries a quote');
  // nothing is about "You"
  assert.ok(rels().every((x) => x.subj !== mem.YOU && x.obj !== mem.YOU));
});

test('reading the same file again changes nothing; a changed file replaces its facts', () => {
  reset();
  const g = graph('review.ics.json');
  const a = facts.importGraph(g, { path: '/tmp/review.ics' });
  const before = rels().length;
  const again = facts.importGraph(g, { path: '/tmp/review.ics' });
  assert.equal(again.unchanged, true); assert.equal(rels().length, before); assert.equal(again.src, a.src);
  const changed = JSON.parse(JSON.stringify(g));
  changed.meta.source_blake3 = 'f'.repeat(64);
  changed.relations = changed.relations.filter((x) => x.type !== 'ATTENDS');
  const b = facts.importGraph(changed, { path: '/tmp/review.ics' });
  assert.equal(b.unchanged, false); assert.equal(b.src, a.src, 'one row per file');
  assert.ok(!rels().some((x) => x.pred === 'attends'), 'the fact the file no longer holds is gone');
  assert.equal(facts.sources().length, 1);
});

test('taking a file back removes its facts and the entities only it made, but never what the user said', () => {
  reset();
  mem.relate({ subj: 'Asha Rao', pred: 'organizes', obj: 'Sqiril beta.4 release review', source: 'user', text: 'Asha runs the review' });
  mem.relate({ subj: 'Asha Rao', pred: 'likes', value: 'tea', source: 'user' });
  const r = facts.importGraph(graph('review.ics.json'), { path: '/tmp/review.ics' });
  const mine = rels().find((x) => x.text === 'Asha runs the review');
  assert.equal(mine.src, 0, 'a fact the user already said is not claimed by the file');
  assert.equal(mine.source, 'user');
  const out = facts.retractSource(r.src);
  assert.ok(out.relations > 0 && out.entities >= 1);
  assert.ok(rels().some((x) => x.text === 'Asha runs the review'), "the user's own fact stays");
  assert.ok(rels().some((x) => x.pred === 'likes'));
  assert.deepEqual(names().sort(), ['Asha Rao', 'Sqiril beta.4 release review'], 'entities the user also used stay; the ones only the file made go');
  assert.equal(facts.sources().length, 0);
});

test('a pinned fact is not replaced by a file, and the reader cannot make a fact about You', () => {
  reset();
  const o = mem.relate({ subj: 'Asha Rao', pred: 'works_at', obj: 'Other Co', pinned: 1, source: 'user' });
  facts.importGraph(graph('team.vcf.json'), { path: '/tmp/team.vcf' });
  assert.equal(mem.getRelation(o).superseded_by, 0, 'the pinned one is still the live one');
  assert.ok(rels().some((x) => x.pred === 'works_at' && x.source === 'file'));
  const g = { entities: [{ id: 'p1', type: 'Person', properties: { name: 'Me' }, provenance: [{ verified: true, line: 1, evidence: 'Me' }] }], relations: [], meta: {} };
  assert.equal(facts.importGraph(g, { path: '/tmp/me.txt' }).entities, 0, 'a person called "Me" is never the user');
});

test('chat messages and code are left out unless asked for; a fact its file does not hold is never kept', () => {
  reset();
  const chat = facts.importGraph(graph('standup.txt.json'), { path: '/tmp/standup.txt' });
  assert.deepEqual(names(), ['Asha Rao', 'Ravi Kumar', 'standup']);
  assert.ok(!rels().some((x) => ['posted', 'posted_in'].includes(x.pred)) && chat.skipped > 0);
  reset();
  assert.equal(facts.importGraph(graph('code.js.json'), { path: '/tmp/code.js' }).entities, 0, 'code does not flood the memory');
  reset();
  assert.ok(facts.importGraph(graph('code.js.json'), { path: '/tmp/code.js', include: ['function', 'module', 'calls', 'defines', 'imports'] }).entities > 10);
  reset();
  const g = graph('review.ics.json'); g.relations[0].provenance[0].verified = false;
  const r = facts.importGraph(g, { path: '/tmp/review.ics' });
  assert.equal(r.relations, 5, 'the unverified relation is skipped');
});

test('two people of one name with different emails stay two; the same email in two files is one', () => {
  reset();
  const person = (email) => ({ entities: [{ id: 'p', type: 'Person', properties: { name: 'Ravi Kumar', email }, provenance: [{ verified: true, line: 1, evidence: 'Ravi' }] }], relations: [], meta: { source_blake3: email } });
  facts.importGraph(person('ravi@a.example'), { path: '/tmp/a.vcf' });
  facts.importGraph(person('ravi@b.example'), { path: '/tmp/b.vcf' });
  assert.equal(names().filter((n) => n === 'Ravi Kumar').length, 2);
  facts.importGraph(person('ravi@a.example'), { path: '/tmp/c.vcf' });
  assert.equal(names().filter((n) => n === 'Ravi Kumar').length, 2, 'ravi@a.example is found again by its email');
  // the user's own "Ravi Kumar" (no email known) is taken to be the same person as a contact of that name
  reset();
  const mine = mem.relate({ subj: 'Ravi Kumar', pred: 'likes', value: 'chess', source: 'user' });
  facts.importGraph(person('ravi@a.example'), { path: '/tmp/a.vcf' });
  assert.equal(names().filter((n) => n === 'Ravi Kumar').length, 1);
  assert.ok(mem.getRelation(mine));
});

test('files that are gone take their facts back; a bad graph is refused in plain words', () => {
  reset();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-facts-test-'));
  const f = path.join(dir, 'there.ics'); fs.writeFileSync(f, 'x');
  facts.importGraph(graph('review.ics.json'), { path: f });
  assert.equal(facts.dropMissing(), 0);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(facts.dropMissing(), 1);
  assert.equal(rels().length, 0);
  assert.throws(() => facts.importGraph({ nope: 1 }, { path: '/tmp/x' }), /not a property graph/);
  assert.throws(() => facts.importGraph(graph('review.ics.json'), {}), /Say which file/);
});

test('the reader program is started with the file as an argument, and its output is imported', { skip: process.platform === 'win32' }, async () => {
  reset();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-facts-bin-'));
  const bin = path.join(dir, 'fake-reader');
  // a stand-in for ontology-anything: writes the fixture to the -o path, and records how it was called
  fs.writeFileSync(bin, `#!/usr/bin/env node\nconst fs = require('node:fs');\nconst a = process.argv.slice(2);\nfs.writeFileSync(${JSON.stringify(path.join(dir, 'args.json'))}, JSON.stringify(a));\nfs.copyFileSync(${JSON.stringify(path.join(FIX, 'team.vcf.json'))}, a[a.indexOf('-o') + 1]);\n`, { mode: 0o755 });
  const file = path.join(dir, 'contacts.vcf'); fs.writeFileSync(file, 'x');
  const r = await facts.readFile(file, { bin });
  assert.equal(r.entities, 3);
  const args = JSON.parse(fs.readFileSync(path.join(dir, 'args.json'), 'utf8'));
  assert.deepEqual(args.slice(0, 2), ['extract', file]); assert.ok(args.includes('--offline'), 'never a model call');
  await assert.rejects(facts.readFile(path.join(dir, 'missing.vcf'), { bin }), /does not exist/);
  await assert.rejects(facts.readFile(file, { bin: '' }).catch((e) => { if (!facts.readerPath()) throw e; throw new Error('not installed'); }), /not installed/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('read_file_facts: a structured file needs the reader program and says plainly when it is missing; with it, the tool says what it added', { skip: process.platform === 'win32' }, async () => {
  reset();
  const { toolList } = await import('../packages/core/lib/agent/mcp-server.js');
  const { runFileTool } = await import('../packages/core/lib/agent/file-tools.js');
  const { AGENTS } = await import('../packages/core/lib/agent/agents.js');
  const had = process.env.SQIRIL_ONTOLOGY_BIN;
  try {
    delete process.env.SQIRIL_ONTOLOGY_BIN;
    assert.ok(toolList(false).some((t) => t.name === 'read_file_facts'), 'offered always now: documents need no program');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-facts-tool-'));
    const bin = path.join(dir, 'fake-reader');
    fs.writeFileSync(bin, `#!/usr/bin/env node\nconst a = process.argv.slice(2);\nrequire('node:fs').copyFileSync(${JSON.stringify(path.join(FIX, 'review.ics.json'))}, a[a.indexOf('-o') + 1]);\n`, { mode: 0o755 });
    const file0 = path.join(dir, 'review.ics'); fs.writeFileSync(file0, 'x');
    assert.match(await runFileTool('read_file_facts', { path: file0 }, {}), /reader program .* is not installed/, 'no reader: it says so and where to install it');
    process.env.SQIRIL_ONTOLOGY_BIN = bin;
    assert.ok(!toolList(false, { deny: AGENTS.research.deny }).some((t) => t.name === 'read_file_facts'), 'a read-only agent cannot write memory from a file');
    const file = path.join(dir, 'review.ics'); fs.writeFileSync(file, 'x');
    const said = await runFileTool('read_file_facts', { path: file }, {});
    assert.match(said, /Read "review.ics": 4 people, places or things and 6 facts/);
    assert.match(await runFileTool('read_file_facts', { path: file }, {}), /already in the user's memory/);
    await assert.rejects(runFileTool('read_file_facts', { path: path.join(dir, 'nope.ics') }, {}), /No file at/);
    fs.rmSync(dir, { recursive: true, force: true });
  } finally { if (had === undefined) delete process.env.SQIRIL_ONTOLOGY_BIN; else process.env.SQIRIL_ONTOLOGY_BIN = had; }
});

test('the reader is installed only when the download matches the pinned fingerprint, and only the program is kept', { skip: process.platform === 'win32' }, async () => {
  const { execFileSync } = await import('node:child_process');
  const crypto = await import('node:crypto');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-reader-test-'));
  const src = path.join(dir, 'pack', 'ontology-anything-v0.1.0-x'); fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'ontology-anything'), '#!/bin/sh\necho hi\n'); fs.writeFileSync(path.join(src, 'README.md'), 'not kept');
  const tgz = path.join(dir, 'r.tar.gz'); execFileSync('tar', ['-czf', tgz, '-C', path.join(dir, 'pack'), '.']);
  const bytes = fs.readFileSync(tgz), sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const files = { 'linux-x64': ['r.tar.gz', sha] };
  const asked = [];
  const fetchBytes = async (u) => { asked.push(u); return bytes; };
  const before = facts.readerStatus('linux-x64');
  assert.equal(before.version, 'v0.1.0'); assert.equal(before.available, true); assert.equal(facts.readerStatus('plan9-x64').available, false);
  const r = await facts.installReader({ platformKey: 'linux-x64', files, fetchBytes });
  assert.match(asked[0], /^https:\/\/github\.com\/gogoymh\/ontology-anything\/releases\/download\/v0\.1\.0\/r\.tar\.gz$/);
  assert.equal(r.path, path.join(process.env.SQIRIL_DATA, 'bin', 'ontology-anything'));
  assert.ok(fs.statSync(r.path).mode & 0o100, 'it can be run');
  assert.deepEqual(fs.readdirSync(path.dirname(r.path)), ['ontology-anything'], 'nothing else from the download is kept');
  assert.equal(facts.readerStatus().installed, true);
  fs.rmSync(r.path);
  // a swapped download is refused and leaves nothing behind
  await assert.rejects(installBad(), /did not match the fingerprint/);
  async function installBad() { return facts.installReader({ platformKey: 'linux-x64', files: { 'linux-x64': ['r.tar.gz', '0'.repeat(64)] }, fetchBytes }); }
  assert.equal(fs.existsSync(path.join(process.env.SQIRIL_DATA, 'bin', 'ontology-anything')), false);
  await assert.rejects(facts.installReader({ platformKey: 'plan9-x64', files, fetchBytes }), /no build of the reader for this computer/);
  // an archive without the program is refused
  fs.writeFileSync(path.join(src, 'ontology-anything'), ''); fs.rmSync(path.join(src, 'ontology-anything'));
  execFileSync('tar', ['-czf', tgz, '-C', path.join(dir, 'pack'), '.']);
  const empty = fs.readFileSync(tgz);
  await assert.rejects(facts.installReader({ platformKey: 'linux-x64', files: { 'linux-x64': ['r.tar.gz', crypto.createHash('sha256').update(empty).digest('hex')] }, fetchBytes: async () => empty }), /does not hold the reader program/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the pinned fingerprints cover the five builds the release has', () => {
  assert.deepEqual(Object.keys(facts.READER.files).sort(), ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-x64']);
  for (const [name, sha] of Object.values(facts.READER.files)) { assert.match(sha, /^[0-9a-f]{64}$/); assert.ok(name.includes(facts.READER.version)); }
});
