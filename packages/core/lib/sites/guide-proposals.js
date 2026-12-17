// Operations Sqiril drafted from a task that went well, waiting for the user to add them to the site's guide or dismiss them.
// Nothing here writes GUIDE.md: a guide is text the Copilot reads as background on every later task, so what a page said during one
// task must not reach it without a person looking first. Proposals live in the pack's hidden .proposals/ folder (not in the file list,
// not shared): <id>.json per proposal, and dismissed.json with the ids the user said no to, so the same one is not offered again.
import fs from 'node:fs';
import path from 'node:path';
import { FITS, parseGuide, rankOperations } from './site-guide.js';

export const MAX_PENDING = 5;
export const MAX_DISMISSED = 60;
const dirOf = (pack) => path.join(pack, '.proposals');
const fileOf = (pack, id) => path.join(dirOf(pack), `${String(id).replace(/[^a-z0-9_-]/gi, '')}.json`);
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };

/** The proposals waiting for this site, oldest first: [{ id, at, operation }]. */
export function pending(pack) {
  let names = [];
  try { names = fs.readdirSync(dirOf(pack)).filter((f) => f.endsWith('.json') && f !== 'dismissed.json'); } catch { return []; }
  return names.map((f) => readJson(path.join(dirOf(pack), f), null)).filter((p) => p && p.id && p.operation && typeof p.operation === 'object').sort((a, b) => String(a.at).localeCompare(String(b.at)));
}
export const get = (pack, id) => pending(pack).find((p) => p.id === id) || null;
export const dismissedIds = (pack) => { const d = readJson(path.join(dirOf(pack), 'dismissed.json'), []); return Array.isArray(d) ? d.map(String) : []; };

export function save(pack, proposal) {
  fs.mkdirSync(dirOf(pack), { recursive: true });
  fs.writeFileSync(fileOf(pack, proposal.id), JSON.stringify(proposal, null, 1) + '\n');
}
export const remove = (pack, id) => { try { fs.rmSync(fileOf(pack, id), { force: true }); } catch { /* already gone */ } };
/** Say no: the proposal goes, and its id is remembered (the newest MAX_DISMISSED). */
export function dismiss(pack, id) {
  remove(pack, id);
  fs.mkdirSync(dirOf(pack), { recursive: true });
  fs.writeFileSync(path.join(dirOf(pack), 'dismissed.json'), JSON.stringify([...dismissedIds(pack).filter((x) => x !== id), id].slice(-MAX_DISMISSED)));
}

/**
 * Whether a drafted operation is worth putting in front of the user, as '' (yes) or the reason it is not: too many waiting, the same
 * one already waiting or dismissed, or the guide already has it (same name, or an operation that already fits the request).
 */
export function skipReason(pack, guideText, { id, goal }) {
  const wait = pending(pack);
  if (wait.length >= MAX_PENDING) return 'too many suggestions are already waiting';
  if (wait.some((p) => p.id === id)) return 'already suggested';
  if (dismissedIds(pack).includes(id)) return 'dismissed before';
  const g = parseGuide(guideText || '');
  if (g.operations.some((o) => o.id === id)) return 'the guide already has it';
  const fit = rankOperations(g, goal)[0];
  if (fit && fit.score >= FITS) return `the guide already covers this (${fit.op.name})`;
  return '';
}
