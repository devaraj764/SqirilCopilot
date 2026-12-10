// Runs one Copilot task: starts the chosen agent CLI (Claude Code, Codex...) with Sqiril's tool server, whose page tools
// act on Chrome through the extension. Chat events go to the UIs; approval questions wait for an answer from any UI.
import crypto from "node:crypto";
import { afterRun, rateRunDown } from "./lib/brain/learn.js";
import * as siteKnowledge from "./lib/sites/site-packs.js";
import { feed as devFeed } from "./lib/testing/webtest.js";
import { PageTools } from "./lib/browser/page-tools.js";
import { ChromeBrowser } from "./lib/browser/chrome-wc.js";
import { runCli, PROVIDERS } from "./lib/agent/cli-agent.js";
import { agentDeny, agentPrompt, AGENTS } from "./lib/agent/agents.js";
import * as approvals from "./lib/safety/approvals.js";
import * as settings from "./lib/base/settings.js";
import { cleanHistory } from "./lib/agent/agent.js";
import { record, clean } from "./lib/base/usage.js";
import { pushNote, clearNotes, stopTools, resumeTools } from "./lib/agent/tools.js";

/** The page tools, with the allowed-tabs list and tab address refreshed before each read (Chrome answers asynchronously). */
class CopilotPage extends PageTools {
  async snapshot() {
    await this.browser.sync();
    return super.snapshot();
  }
  async waitForLoad(timeout = 15000) {
    const start = Date.now();
    await new Promise((r) => setTimeout(r, 250));
    for (;;) {
      const s = await this.wc.refresh().catch(() => ({ loading: false }));
      if (!s.loading || Date.now() - start > timeout) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    await new Promise((r) => setTimeout(r, 300));
  }
}

export const providers = () => Object.entries(PROVIDERS).map(([id, p]) => ({ id, name: p.name }));
export const agents = () => Object.entries(AGENTS).map(([id, a]) => ({ id, name: a.name, note: a.note }));

export function createRunner({ callExt, broadcast }) {
  const browser = new ChromeBrowser({ call: callExt });
  const page = new CopilotPage(browser);
  let current = null; // { ctrl }
  // Same channel and event shape as SqirilBrowser's agent:event, so the copied chat screen works unchanged.
  const send = (m) => broadcast({ type: 'push', ch: 'agent:event', data: { kind: m.kind, text: m.text ?? '' } });
  // Approvals and questions are shown in every UI; the first answer wins (see approvals.js).
  const confirm = (question, opts = {}) => approvals.ask(send, question, opts);

  let lastRun = null; // the last finished run that used learned flows, so the user can rate it
  return {
    page,
    browser,
    /** What the MCP endpoint for outside agents needs: the page tools, the approval dialog, and the chat's activity line. */
    mcpContext: () => ({ page, confirm, emit: (kind, text) => send({ kind, text }) }),
    /** One task with no learning afterwards, for site tests. Resolves { answer, error, flows, url, text }. */
    async runTask(goal, { start = '', agentId = 'general' } = {}) {
      if (current) throw new Error('Sqiril Copilot is busy. Wait for the current task to finish.');
      const cfg = settings.load(), provider = cfg.provider;
      if (!PROVIDERS[provider]) throw new Error(`Unknown agent ${provider}`);
      const ctrl = new AbortController();
      current = { ctrl };
      page.startRun(); clearNotes(); siteKnowledge.resetReads();
      let answer = '', error = '';
      const emit = (kind, text) => { if (kind === 'final') answer = text; else if (kind === 'error') error = text; if (kind !== 'usage') send({ kind, text }); };
      try {
        await browser.sync();
        if (start) { if (browser.current == null) await browser.newTab(start); else await page.navigate(start); await page.waitForLoad(); }
        await runCli({ provider, model: cfg.models?.[provider], goal, history: [], page, emit, signal: ctrl.signal, persona: agentPrompt(String(agentId)), deny: agentDeny(String(agentId)) });
      } catch (e) { error = error || String(e.message || e); }
      finally { current = null; resumeTools(); callExt('debug.release').catch(() => {}); send({ kind: 'done' }); }
      let url = '', text = '';
      try { await browser.sync(); url = page.wc.getURL(); text = (await page.pageText(page.wc).catch(() => ({ text: '' }))).text || ''; } catch { /* no tab */ }
      return { answer, error, flows: siteKnowledge.flowsRead(), url, text };
    },
    async rateDown() {
      const r = lastRun; lastRun = null;
      if (!r) return;
      try { for (const t of await rateRunDown({ ...r, settings: settings.load() })) send({ kind: "status", text: t }); } catch { /* rating must never disturb the chat */ }
    },
    /** A debugger event the extension forwarded (file chooser, frame sessions): handed to that tab's page object. */
    devEvent: (m) => devFeed(m),
    cdpEvent: (m) => browser.wcs.get(m.tabId)?.emit('cdp', m.method, m.params, m.sessionId),
    busy: () => !!current,
    answer: (id, decision) => approvals.answer(id, decision),
    reply: (id, text) => approvals.reply(id, text),
    stop() { if (current) stopTools(); current?.ctrl.abort(); approvals.cancelAll(); },
    note: (t) => { if (typeof t === "string") pushNote(t); },
    async run(goal0, rawHistory, agentId = "general") {
      if (current) throw new Error("A task is already running");
      const cfg = settings.load();
      const provider = cfg.provider;
      if (!PROVIDERS[provider]) throw new Error(`Unknown agent ${provider}`);
      const goal = String(goal0 || "");
      const ctrl = new AbortController();
      current = { ctrl };
      page.startRun();
      clearNotes();
      siteKnowledge.resetReads();
      lastRun = null;
      // Work on the page you are looking at: the active tab becomes the current one, so the copilot never asks which site.
      const tA = Date.now();
      try {
        const t = await callExt("tabs.useActive");
        if (t?.tabId != null) { await browser.sync(); browser.current = t.tabId; }
      } catch { /* no usable tab, or Chrome is not connected: the tools say so */ }
      console.log(`[timing] before the agent: attach to the active tab ${Date.now() - tA} ms`);
      let ok = false;
      const emit = (kind, text) => {
        if (kind === "usage") {
          try { const u = JSON.parse(text); record(provider, provider, u); send({ kind, text: JSON.stringify(clean(u)) }); } catch { /* ignore */ }
          return;
        }
        if (kind === "final") { const m = /^\s*\[not done\]\s*/i.exec(String(text)); ok = !m; if (m) text = String(text).slice(m[0].length); }
        else if (kind === "error") ok = false;
        send({ kind, text });
      };
      try {
        await runCli({
          provider, model: cfg.models?.[provider], goal: goal + (() => { try { return siteKnowledge.shortcutsForGoal(goal); } catch { return ""; } })(), history: cleanHistory(rawHistory), page, emit, confirm,
          signal: ctrl.signal, persona: agentPrompt(String(agentId)), deny: agentDeny(String(agentId)),
        });
      } catch (e) {
        emit("error", ctrl.signal.aborted ? "Stopped." : String(e.message || e));
      } finally {
        current = null;
        resumeTools();
        callExt("debug.release").catch(() => {}); // lets Chrome hide its "debugging this browser" bar
        const rated = ok && !ctrl.signal.aborted && !page.sawPrivate ? siteKnowledge.learnedFlowsOf(siteKnowledge.flowsUsed()) : [];
        if (rated.length) { lastRun = { usedFlows: rated, goal, trace: [...(page.trace || [])] }; send({ kind: "rateable" }); }
        send({ kind: "done" });
        // Learn in the background, now that the answer is on screen: memory, how sites work, flows, shortcuts.
        afterRun({ goal, history: cleanHistory(rawHistory), ok, page, settings: settings.load(), emit: (kind, text) => send({ kind, text }), usedFlows: siteKnowledge.flowsUsed(), stopped: ctrl.signal.aborted });
      }
      return ok;
    },
  };
}
