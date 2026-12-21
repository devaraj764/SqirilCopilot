// Runs one Copilot task: starts the chosen agent CLI (Claude Code, Codex...) with Sqiril's tool server, whose page tools
// act on Chrome through the extension. Chat events go to the UIs; approval questions wait for an answer from any UI.
import crypto from "node:crypto";
import { afterRun } from "./lib/brain/learn.js";
import * as siteKnowledge from "./lib/sites/site-packs.js";
import { mapsForGoal } from "./lib/sites/map-store.js";
import { feed as devFeed } from "./lib/testing/webtest.js";
import { feed as netFeed } from "./lib/browser/netcap.js";
import { PageTools } from "./lib/browser/page-tools.js";
import { ChromeBrowser } from "./lib/browser/chrome-wc.js";
import { runCli, PROVIDERS } from "./lib/agent/cli-agent.js";
import { choose } from "./lib/agent/route.js";
import { agentDeny, agentPrompt, agentRole, AGENTS } from "./lib/agent/agents.js";
import * as approvals from "./lib/safety/approvals.js";
import * as settings from "./lib/base/settings.js";
import { cleanHistory } from "./lib/agent/agent.js";
import { record, clean } from "./lib/base/usage.js";
import { pushNote, clearNotes, stopTools, resumeTools, setPaused, takeNotes, onNoteSeen, onToolDone, endedByUser, taskFacts } from "./lib/agent/tools.js";
import * as timeline from "./lib/base/timeline.js";
import { dbg } from "./lib/base/debug.js";

/** The page tools, with the allowed-tabs list and tab address refreshed before each read (Chrome answers asynchronously). */
class CopilotPage extends PageTools {
  async snapshot() {
    await this.browser.sync();
    return super.snapshot();
  }
  async waitForLoad(timeout = 15000) {
    await new Promise((r) => setTimeout(r, 250));
    // Waits while the browser says the page is loading, but not for a picture or request that never ends (see waitWhileLoading): on such pages
    // this used to hold every snapshot, and so every action, for the whole 15 s.
    await this.waitWhileLoading(timeout);
    await this.wc.refresh().catch(() => {}); // the address, title and frames, as before
    await new Promise((r) => setTimeout(r, 300));
  }
}

export const providers = () => Object.entries(PROVIDERS).map(([id, p]) => ({ id, name: p.name }));
export const agents = () => Object.entries(AGENTS).map(([id, a]) => ({ id, name: a.name, note: a.note }));

/** A task that acted on a page and says "done" is checked against the page first, but only where it pays: a plan said what "done" looks like, or the last action did not do what was expected. Cheap tasks stay fast. */
export const wantsCheck = (f) => !!f && f.acted && (!!f.doneWhen || f.lastOutcome === 'bad');
export const checkPrompt = (f) => `Before you finish, check the result on the page itself, not from memory. Read the page now (snapshot).${f.doneWhen ? ` You said the task is done when: ${f.doneWhen}.` : ''}${f.lastOutcome === 'bad' ? ' Your last action did not change the page the way you expected.' : ''} If the page shows the task is done, reply with your answer again, unchanged. If it does not, fix it if you can; if you cannot, begin the reply with [not done] and say in one line what is missing. Never say it is done on the strength of your own earlier text.`;

export function createRunner({ callExt, broadcast, facts = taskFacts }) {
  const browser = new ChromeBrowser({ call: callExt });
  const page = new CopilotPage(browser);
  let current = null; // { ctrl }
  let paused = false;
  // What the page border and bar show: paused (you took over) beats waiting (a question or approval is open) beats working.
  const waiting = new Map(); // approval id -> what it asks
  const showState = () => callExt('overlay.state', paused ? { state: 'paused' } : waiting.size ? { state: 'waiting', text: [...waiting.values()].pop() } : { state: 'working' }).catch(() => {});
  const setPause = (v) => { if (paused === v) return; paused = v; setPaused(v); send({ kind: 'paused', text: v ? '1' : '0' }); showState(); };
  // Same channel and event shape as SqirilBrowser's agent:event, so the copied chat screen works unchanged.
  const send = (m) => {
    // A card waiting for you is the hand-off: the page bar stops animating and says what it needs.
    if (m.kind === 'approval' || m.kind === 'approval-done') {
      try { const a = JSON.parse(m.text); if (m.kind === 'approval') waiting.set(a.id, String(a.action || '')); else waiting.delete(a.id); showState(); } catch { /* not a card */ }
      if (current) queueMicrotask(() => setState(waiting.size ? 'waiting' : 'working'));
    }
    broadcast({ type: 'push', ch: 'agent:event', data: { kind: m.kind, text: m.text ?? '' } });
    if (current?.id) try { record(current.id, m); } catch (e) { dbg(`[timeline] ${e.message}`); }
  };
  // What the timeline keeps of each chat event: cards with what they asked (never a private answer), states, messages and results.
  const record = (id, m) => {
    const t = String(m.text ?? '');
    if (m.kind === 'approval') { const a = JSON.parse(t); timeline.add(id, 'card', `${a.card || (a.question ? 'question' : a.command ? 'command' : 'approve')}: ${a.action}${a.steps?.length ? ' · ' + a.steps.join(' / ') : ''}`); }
    else if (m.kind === 'approval-done') { const a = JSON.parse(t); timeline.add(id, 'answer', /private/.test(a.decision) ? 'Answered (kept private)' : a.decision); }
    else if (m.kind === 'state') { const s = JSON.parse(t); if (!['done', 'not_done', 'stopped'].includes(s.state)) timeline.add(id, 'state', s.state + (s.reason ? `: ${s.reason}` : '')); }
    else if (m.kind === 'usage') { const u = JSON.parse(t); timeline.usage(id, (u.input || 0) + (u.output || 0) + (u.cacheRead || 0) + (u.cacheWrite || 0), u.cost || 0, u); }
    else if (m.kind === 'file') { const f = JSON.parse(t); timeline.add(id, 'file', f.name || ''); }
    else if (['final', 'error', 'status', 'thinking', 'msg', 'plan-step'].includes(m.kind)) timeline.add(id, m.kind === 'plan-step' ? 'plan' : m.kind, t);
  };
  onToolDone((d) => { if (current?.id) try { timeline.add(current.id, 'tool', d.text, { ms: d.ms, ok: d.ok }); } catch { /* ignore */ } });
  // Approvals and questions are shown in every UI; the first answer wins (see approvals.js).
  const confirm = (question, opts = {}) => approvals.ask(send, question, opts);
  // A chat message's life: received (queued while a task works) -> seen (given to the model) -> answered (by the reply, or as the
  // answer to an open question card); dropped when the task was stopped before the model saw it. The panel shows it on the bubble.
  const msgState = (id, state, how = '') => { if (id) send({ kind: 'msg', text: JSON.stringify({ id, state, how }) }); };
  onNoteSeen((id) => msgState(id, 'seen'));
  // The task's state, one value every UI follows: preparing -> working <-> waiting -> done | not_done | stopped.
  let taskState = 'idle';
  const setState = (state, reason = '') => { if (state === taskState && !reason) return; taskState = state; send({ kind: 'state', text: JSON.stringify({ state, reason, at: Date.now() }) }); };

  const runner = {
    page,
    browser,
    /** What the MCP endpoint for outside agents needs: the page tools, the approval dialog, and the chat's activity line. */
    mcpContext: () => ({ page, confirm, emit: (kind, text) => send({ kind, text }) }),
    /** One task with no learning afterwards, for site tests. Resolves { answer, error, guides, url, text }. */
    async runTask(goal, { start = '', agentId = 'general' } = {}) {
      if (current) throw new Error('Sqiril Copilot is busy. Wait for the current task to finish.');
      const cfg = settings.load(), route = choose(cfg, agentRole(agentId)), provider = route.provider; // the agent may have a model of its own
      if (!PROVIDERS[provider]) throw new Error(`Unknown agent ${provider}`);
      const ctrl = new AbortController();
      current = { ctrl };
      callExt('overlay.run', { on: true }).catch(() => {});
      page.startRun(); clearNotes(); siteKnowledge.resetReads();
      let answer = '', error = '';
      const emit = (kind, text) => { if (kind === 'final') answer = text; else if (kind === 'error') error = text; if (kind !== 'usage') send({ kind, text }); };
      try {
        await browser.sync();
        if (start) { if (browser.current == null) await browser.newTab(start); else await page.navigate(start); await page.waitForLoad(); }
        await runCli({ provider, model: route.model, apiCfg: route.api, goal, history: [], page, emit, signal: ctrl.signal, persona: agentPrompt(String(agentId)), deny: agentDeny(String(agentId)) });
      } catch (e) { error = error || String(e.message || e); }
      finally { current = null; resumeTools(); setPause(false); waiting.clear(); callExt('overlay.run', { on: false, outcome: ctrl.signal.aborted ? 'stopped' : 'done' }).catch(() => {}); callExt('debug.release').catch(() => {}); send({ kind: 'done' }); }
      let url = '', text = '';
      try { await browser.sync(); url = page.wc.getURL(); text = (await page.pageText(page.wc).catch(() => ({ text: '' }))).text || ''; } catch { /* no tab */ }
      return { answer, error, guides: siteKnowledge.guidesRead(), url, text };
    },
    /** A debugger event the extension forwarded (file chooser, frame sessions): handed to that tab's page object. */
    devEvent: (m) => { devFeed(m); netFeed(m); },
    cdpEvent: (m) => browser.wcs.get(m.tabId)?.emit('cdp', m.method, m.params, m.sessionId),
    busy: () => !!current,
    answer: (id, decision) => approvals.answer(id, decision),
    reply: (id, text) => approvals.reply(id, text),
    /** Hold the task before its next step. With takeOver, the controlled tab comes to the front for the user to act in it. */
    pause(takeOver = false) { if (!current) return; setPause(true); if (takeOver) browser.focusTab().catch(() => {}); },
    /** Carry on. The Copilot is told the page may have changed, so it looks again before acting. */
    resume() { if (!paused) return; pushNote('The user paused you and may have used the page. Take a fresh snapshot before your next action.'); setPause(false); },
    isPaused: () => paused,
    stop() { if (current) stopTools(); current?.ctrl.abort(); approvals.cancelAll(); setPause(false); },
    /** A message typed while a task works. If a question card is open, it is the answer to that card; otherwise it is queued. */
    note: (t, id = "") => {
      if (typeof t !== "string" || !t.trim()) return;
      const q = approvals.openQuestion();
      if (q) { approvals.reply(q, t); msgState(id, "answered", "the open question"); return; }
      if (pushNote(t, id)) msgState(id, current ? "received" : "seen");
    },
    async run(goal0, rawHistory, agentId = "general", opts = {}) {
      const noMemory = !!opts?.noMemory; // "memory off" for this chat: nothing is recalled, nothing is learned about the user
      if (current) throw new Error("A task is already running");
      const msgId = String(opts?.msgId || "");
      const cfg = settings.load();
      const route = choose(cfg, agentRole(agentId)), provider = route.provider; // the agent may have a model of its own
      if (!PROVIDERS[provider]) throw new Error(`Unknown agent ${provider}`);
      const goal = String(goal0 || "");
      const ctrl = new AbortController();
      const taskId = crypto.randomUUID();
      current = { ctrl, id: taskId };
      try { timeline.start(taskId, { goal, chat: String(opts?.chatId || ""), provider }); } catch (e) { dbg(`[timeline] ${e.message}`); }
      setState("preparing", opts?.followUp ? "follow-up" : "");
      if (msgId) send({ kind: "msg", text: JSON.stringify({ id: msgId, state: "seen", how: "", task: taskId }) });
      callExt('overlay.run', { on: true }).catch(() => {});
      page.startRun();
      page.learnOn = cfg.learnFromChats !== false; // a finished task may be offered as a map afterwards (page-tools.js, brain/learn.js)
      clearNotes();
      siteKnowledge.resetReads();
      // Work on the page you are looking at: the active tab becomes the current one, so the copilot never asks which site.
      const tA = Date.now();
      try {
        const t = await callExt("tabs.useActive");
        if (t?.tabId != null) { await browser.sync(); browser.current = t.tabId; }
      } catch { /* no usable tab, or Chrome is not connected: the tools say so */ }
      dbg(`[timing] before the agent: attach to the active tab ${Date.now() - tA} ms`);
      let ok = false, finalText = "", failure = "", held = null, verified = false, shown = false;
      const emit = (kind, text) => {
        if (kind === "usage") {
          try { const u = JSON.parse(text); record(provider, provider, u); send({ kind, text: JSON.stringify(clean(u)) }); } catch { /* ignore */ }
          return;
        }
        if (kind === "final") {
          const m = /^\s*\[not done\]\s*/i.exec(String(text)); ok = !m; if (m) text = String(text).slice(m[0].length); finalText = String(text);
          // An answer that says "done" after actions on a page is checked against the page before it is shown (see wantsCheck).
          if (!verified && ok && !ctrl.signal.aborted && wantsCheck(facts())) { held = String(text); return; }
          shown = true;
        }
        else if (kind === "error") { ok = false; failure = String(text).slice(0, 200); }
        else if ((kind === "action" || kind === "thinking") && taskState === "preparing") setState("working");
        send({ kind, text });
      };
      try {
        await runCli({
          provider, model: route.model, apiCfg: route.api, goal: goal + (() => { try { return siteKnowledge.shortcutsForGoal(goal); } catch { return ""; } })() + (() => { try { return page.isPrivate ? "" : mapsForGoal(goal); } catch { return ""; } })(), history: cleanHistory(rawHistory), page, emit, confirm,
          signal: ctrl.signal, persona: agentPrompt(String(agentId)), deny: agentDeny(String(agentId)), noMemory,
        });
        if (held !== null && !ctrl.signal.aborted) {
          verified = true; const first = held; held = null;
          setState("verifying", "checking the result on the page"); emit("status", "Checking the result on the page before I say it is done…");
          try { timeline.add(taskId, "check", "checking the answer against the page"); } catch { /* timeline off */ }
          const hist = [...cleanHistory(rawHistory), { role: "user", text: goal }, { role: "assistant", text: first }];
          try {
            await runCli({ provider, model: route.model, apiCfg: route.api, goal: checkPrompt(facts()), history: hist, page, emit, confirm, signal: ctrl.signal, persona: agentPrompt(String(agentId)), deny: agentDeny(String(agentId)), noMemory });
          } catch (e) { if (!ctrl.signal.aborted) dbg(`[check] ${e.message}`); }
          if (!shown) emit("final", first); // the check gave no answer: show the one we had
        }
      } catch (e) {
        emit("error", ctrl.signal.aborted ? "Stopped." : String(e.message || e));
      } finally {
        current = null;
        resumeTools();
        setPause(false);
        waiting.clear();
        callExt("overlay.run", { on: false, outcome: ctrl.signal.aborted ? "stopped" : "done" }).catch(() => {});
        callExt("debug.release").catch(() => {}); // lets Chrome hide its "debugging this browser" bar
        const aborted = ctrl.signal.aborted;
        // Messages sent after the model's last step: never dropped. They become the next task at once, unless the user pressed Stop.
        const late = takeNotes().filter((n) => n.id);
        if (finalText) msgState(msgId, "answered");
        const byUser = endedByUser(), endState = aborted || byUser ? "stopped" : ok ? "done" : "not_done", endWhy = aborted ? "you pressed Stop" : byUser || (ok ? "" : failure || "the task was not finished");
        try { timeline.add(taskId, "state", endState + (endWhy ? `: ${endWhy}` : "")); timeline.end(taskId, endState, endWhy); } catch (e) { dbg(`[timeline] ${e.message}`); }
        setState(endState, endWhy);
        send({ kind: "done" });
        // Learn in the background, now that the answer is on screen: memory, how sites work, shortcuts.
        afterRun({ goal, history: cleanHistory(rawHistory), ok, page, settings: settings.load(), emit: (kind, text) => send({ kind, text }), stopped: aborted, noMemory });
        if (late.length && aborted) for (const n of late) msgState(n.id, "dropped", "you stopped the task before I read it");
        else if (late.length) {
          const history = [...(Array.isArray(rawHistory) ? rawHistory : []), { role: "user", text: goal }, ...(finalText ? [{ role: "assistant", text: finalText }] : [])];
          const text = late.map((n) => n.text).join("\n\n");
          const ids = late.map((n) => n.id);
          setTimeout(() => {
            for (const id of ids.slice(0, -1)) msgState(id, "seen"); // the last one is marked seen by the run itself
            runner.run(`${text}\n\n(The user sent this while you were finishing the previous task.)`, history, agentId, { ...opts, msgId: ids[ids.length - 1], followUp: true })
              .then(() => { for (const id of ids.slice(0, -1)) msgState(id, "answered"); })
              .catch((e) => send({ kind: "error", text: String(e?.message || e) }));
          }, 50);
        }
      }
      return ok;
    },
  };
  return runner;
}
