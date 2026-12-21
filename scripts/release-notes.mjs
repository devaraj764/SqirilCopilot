#!/usr/bin/env node
// Tells the Sqiril site about a release, so its Updates page lists it with no one editing the site. Run by the release workflow once the release is public:
//   node scripts/release-notes.mjs v0.1.0-beta.5
// The notes are docs/releases/<version>.json when it exists: { "summary": "one sentence", "groups": [{ "t": "New", "items": ["..."] }] }.
// Without that file the release is still listed, with just its version and date. The site checks GitHub's signed token for this repo and tag
// (like an app's release does), so no secret is stored. It exits 1 when it could not; the workflow lets that step fail without failing the release.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = (process.env.SQIRIL_SITE || 'https://sqiril-copilot-site.akshara-sms.workers.dev').replace(/\/+$/, '');

/** 'v0.1.0-beta.5' -> '0.1.0-beta.5'; anything else is refused. */
export function versionOfTag(tag) {
  const t = String(tag ?? '').trim();
  if (!/^v\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][\w.]{1,20})?$/.test(t)) throw new Error(`"${tag}" is not a release tag (like v1.2.3 or v1.2.3-beta.4).`);
  return t.slice(1);
}

/** What is sent: the version, today's date, and the notes file when there is one (a damaged file is reported, not sent). */
export function payload(tag, { dir = path.join(ROOT, 'docs', 'releases'), today = new Date() } = {}) {
  const version = versionOfTag(tag);
  const out = { version, date: today.toISOString().slice(0, 10) };
  const file = path.join(dir, `${version}.json`);
  if (!fs.existsSync(file)) return out;
  let notes;
  try { notes = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`${file} is not valid JSON: ${e.message}`); }
  if (typeof notes?.summary === 'string') out.summary = notes.summary;
  if (Array.isArray(notes?.groups)) out.groups = notes.groups;
  return out;
}

async function main() {
  const body = payload(process.argv[2] || process.env.GITHUB_REF_NAME);
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: auth } = process.env;
  if (!url || !auth) throw new Error('No GitHub Actions token: the job needs "permissions: id-token: write".');
  const t = await fetch(`${url}&audience=sqiril-apps`, { headers: { authorization: `bearer ${auth}` } });
  if (!t.ok) throw new Error(`GitHub gave no token (${t.status}).`);
  const { value } = await t.json();
  const res = await fetch(`${SITE}/api/releases`, { method: 'POST', headers: { authorization: `Bearer ${value}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await res.text();
  if (!res.ok) throw new Error(`The site answered ${res.status}: ${answer.slice(0, 300)}`);
  console.log(`Listed ${body.version} on the Updates page${body.summary ? '' : ' (no notes file, so version and date only)'}: ${answer.replace(/\s+/g, ' ').slice(0, 120)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => { console.error(`The Updates page was not updated: ${e.message}`); process.exit(1); });
}
