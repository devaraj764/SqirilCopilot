// Approvals for things the agent wants to do (run a terminal command, buy something...).
// The question is asked inside the chat (Allow once / Always allow / Allow all this session / Deny), and the
// answers can be remembered so the user is not asked every time. Unattended runs never reach this: they pass a confirm that denies.
import crypto from 'node:crypto';
import * as settings from '../base/settings.js';
import * as permissions from './permissions.js';

const TIMEOUT_MS = 5 * 60 * 1000;
const pending = new Map(); // id -> { resolve, timer, key }
let allowAllThisSession = false; // "Allow all this session": in memory only, gone when the app quits

import { commandKey, isRisky } from './command-rules.js';
export { commandKey, isRisky };

export const rules = () => (Array.isArray(settings.load().commandRules) ? settings.load().commandRules : []);

/** Decide without asking, if the user's saved choices cover it. Returns true (run it) or null (ask). */
function preapproved(command) {
  if (isRisky(command)) return null;
  const cfg = settings.load();
  if (cfg.terminalMode === 'auto' || allowAllThisSession) return true;
  const key = commandKey(command);
  return key && rules().includes(key) ? true : null;
}

/**
 * Ask the user in the chat. `send` posts an event to the chat panel. Returns true if the action may go ahead.
 * opts.command: set for terminal commands (enables the saved-permission choices).
 * opts.perm: { kind, scope } for anything else that can be allowed again later (see permissions.js): a permission the user already gave
 * answers without asking, and the card offers "Allow for this session" and "Always allow" for that kind on that site.
 * Without either it is a plain Allow/Deny question.
 */
export async function ask(send, action, opts = {}) {
  const command = opts.command ? String(opts.command) : '';
  if (command) {
    const ok = preapproved(command);
    if (ok) { send({ kind: 'status', text: `Ran with your saved permission: ${command.slice(0, 120)}` }); return true; }
  }
  const perm = !command && !opts.question && opts.perm && permissions.KINDS[opts.perm.kind] && !permissions.isStrict(opts.perm.kind) ? { kind: opts.perm.kind, scope: permissions.scopeOf(opts.perm.kind, opts.perm.scope) } : null;
  if (perm?.scope) {
    const how = permissions.allowedHow(perm.kind, perm.scope);
    if (how) { send({ kind: 'status', text: `Allowed by your ${how === 'always' ? 'saved' : 'session'} permission (${permissions.KINDS[perm.kind].label}${perm.scope === '*' ? '' : ', ' + perm.scope}): ${String(action).slice(0, 140)}` }); return true; }
  }
  const id = crypto.randomUUID();
  const key = command ? commandKey(command) : '';
  const risky = command ? isRisky(command) : false;
  return new Promise((resolve) => {
    const finish = (allow, why, value = allow) => { clearTimeout(entry.timer); pending.delete(id); send({ kind: 'approval-done', text: JSON.stringify({ id, decision: why }) }); resolve(value); };
    const entry = { finish, key, command, perm: perm?.scope ? perm : null, timer: setTimeout(() => finish(false, 'expired'), TIMEOUT_MS) };
    pending.set(id, entry);
    // A question that stops mattering (a wait that ended on its own) is closed with a note instead of being left open in the chat.
    if (opts.signal) { if (opts.signal.aborted) return finish(false, opts.closedText || 'No longer needed', null); opts.signal.addEventListener('abort', () => pending.has(id) && finish(false, opts.closedText || 'No longer needed', null), { once: true }); }
    if (opts.question) { entry.question = true; entry.secret = !!opts.secret; send({ kind: 'approval', text: JSON.stringify({ id, action, question: true, secret: !!opts.secret, multiple: !!opts.multiple, options: (opts.options || []).slice(0, 6).map((o) => String(o).slice(0, 120)), card: String(opts.card || ''), steps: (opts.steps || []).slice(0, 12).map((x) => String(x).slice(0, 200)), doneWhen: String(opts.doneWhen || '').slice(0, 200), command: '', key: '', risky: false, canRemember: false, canAll: false }) }); return; }
    send({ kind: 'approval', text: JSON.stringify({ id, action, command, key, risky, canRemember: !!key && !risky, canAll: !risky, perm: entry.perm ? { ...entry.perm, label: permissions.KINDS[perm.kind].label } : undefined, preview: opts.preview ? String(opts.preview).slice(0, 3000) : '' }) });
  });
}

/** The user clicked a button in the chat. decision: once | always | session | deny */
export async function answer(id, decision) {
  const e = pending.get(id);
  if (!e) return;
  if (e.perm && (decision === 'always' || decision === 'session')) {
    await permissions.grant(e.perm.kind, e.perm.scope, decision);
    // Approving the Copilot's own "may I do this?" on a site also covers the safety check's questions there (send, post, delete),
    // so the same action does not ask twice. Spending is never included. Shown and revocable in Site packs > Permissions.
    if (e.perm.kind === 'confirm') for (const k of ['send', 'post', 'delete']) await permissions.grant(k, e.perm.scope, decision);
  }
  else if (decision === 'always' && e.key && !isRisky(e.command)) {
    const next = [...new Set([...rules(), e.key])].slice(-200);
    await settings.save({ commandRules: next });
  } else if (decision === 'session' && e.command) allowAllThisSession = true;
  e.finish(decision !== 'deny', decision === 'deny' ? 'deny' : decision);
}

/** The user answered a question the agent asked in the chat (text), or skipped it (empty). */
export function reply(id, text) {
  const e = pending.get(id);
  if (!e || !e.question) return;
  const t = String(text || '').trim().slice(0, e.secret ? 4000 : 2000);
  e.finish(!!t, t ? (e.secret ? 'Answered: (kept private)' : 'Answered: ' + t.slice(0, 200)) : 'skipped', t || false);
}

/** A run was stopped: anything still waiting is denied. */
/** The id of the newest question card still open (not an approval), or ''. A message typed while it is open answers it. */
export function openQuestion() { let id = ''; for (const [k, e] of pending) if (e.question && !e.secret) id = k; return id; }
export function cancelAll() { for (const e of [...pending.values()]) e.finish(false, 'expired'); }

export const resetSession = () => { allowAllThisSession = false; permissions.resetSession(); };
