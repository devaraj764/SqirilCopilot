// The things the window can ask the core for. Channel names and shapes are the same as SqirilBrowser's IPC handlers
// (src/main/index.js), so the screens copied from it need no changes. Add a handler here when a screen needs one.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { shotsDir } from "./lib/agent/tools.js";
import * as settings from "./lib/base/settings.js";
import * as chats from "./lib/base/chats.js";
import { getDb } from "./lib/base/db.js";
import * as myfiles from "./lib/brain/myfiles.js";
import * as chatfiles from "./lib/brain/chatfiles.js";
import * as madefiles from "./lib/brain/madefiles.js";
import * as converter from "./lib/brain/convert.js";
import * as connectors from "./lib/sites/connectors.js";
import * as mcpServers from "./lib/sites/mcp-servers.js";
import * as apps from "./lib/sites/apps.js";
import * as appScreens from "./lib/sites/app-screens.js";
import * as shortcuts from "./lib/sites/app-shortcuts.js";
import * as catalog from "./lib/sites/catalog.js";
import * as cloud from "./lib/sites/cloud.js";
import * as timeline from "./lib/base/timeline.js";
import * as mcpImport from "./lib/sites/mcp-import.js";
import * as activity from "./lib/base/activity.js";
import * as schedule from "./lib/sites/schedule.js";
import * as flowrun from "./lib/sites/flowrun.js";
import * as models from "./lib/agent/models.js";
import { summary as usageSummary, reset as usageReset } from "./lib/base/usage.js";
import { PROVIDERS } from "./lib/agent/cli-agent.js";
import { resolveCommand, envFor } from "./lib/base/bin.js";
import { pathReady } from "./lib/base/shell-path.js";
import * as mem from "./lib/brain/memory.js";
import * as kb from "./lib/brain/knowledge.js";
import * as emb from "./lib/brain/embed.js";
import * as siteKnowledge from "./lib/sites/site-packs.js";
import * as mapStore from "./lib/sites/map-store.js";
import * as guideMaps from "./lib/sites/guide-maps.js";
import * as permissions from "./lib/safety/permissions.js";
import * as webProjects from "./lib/sites/web-projects.js";
import * as siteOwner from "./lib/sites/site-owner.js";
import { validateGuide, template as guideTemplate } from "./lib/sites/site-guide.js";
import { iconFor, hostOf } from "./lib/browser/favicons.js";
import * as watch from "./lib/sites/watch.js";
import * as recorder from "./lib/browser/recorder.js";
import { tidy, enrichPage } from "./lib/brain/learn.js";
import { ask } from "./lib/agent/llm.js";
import { askOpts } from "./lib/agent/route.js";
import { runHealth } from "./health.js";
import { installAgent } from "./lib/agent/agent-install.js";
import { lastRecalled } from "./lib/agent/agent.js";
import * as skill from "./lib/agent/skill.js";
import * as transfer from "./lib/brain/transfer.js";
import * as problems from "./lib/base/problems.js";
import * as update from "./lib/base/update.js";

const SEL_LANGS = ["English", "Hindi", "Telugu", "Tamil", "Spanish", "French", "German", "Japanese", "Chinese", "Arabic"];
const tryIt = (f) => { try { const r = f(); return { ok: true, ...(r && typeof r === "object" ? r : { id: r }) }; } catch (e) { return { ok: false, error: e.message }; } };
const fail = (e) => ({ ok: false, error: String(e?.message || e) });
const packOf = (p) => { p = String(p || ""); if (!siteKnowledge.list().some((x) => x.path === p)) throw new Error("Unknown pack."); return p; };
const fileCall = (fn) => (...a) => { try { return { ok: true, ...(fn(...a) || {}) }; } catch (e) { return fail(e); } };
const addFiles = (paths) => {
  const added = [], errors = [];
  for (const p of paths.slice(0, 20)) { try { added.push(myfiles.add(String(p))); } catch (e) { errors.push(String(e.message || e)); } }
  return { ok: added.length > 0, added: added.map((f) => f.label), errors };
};

// Which agents are usable: the program's version, or for the model API "configured" once it has an address and a model.
const detectAgents = async () => Object.fromEntries(await Promise.all(Object.entries(PROVIDERS).map(async ([id, p]) => [id, p.cmd ? await version(p.cmd) : (() => { const c = settings.load(); return c.apiUrl && c.apiModel ? c.apiModel : null; })()])));
const version = (cmd) =>
  pathReady().then(() => new Promise((res) => {
    let r;
    try { r = resolveCommand(cmd, ["--version"]); } catch { return res(null); }
    execFile(r.cmd, r.args, { timeout: 6000, env: envFor(r) }, (err, out) => res(err ? null : String(out).trim().split("\n")[0] || "installed"));
  }));

export function createRpc({ runner, push, callExt = async () => { throw new Error("no extension"); }, extConnected = () => false, port = 17871, connect = { info: () => ({ enabled: false, url: "", token: "" }), set: async () => { throw new Error("not available"); } } }) {
  // Semantic search for the Brain (local model, see embed.js): apply the saved choice, then embed anything not yet embedded.
  { const c = settings.load(); emb.setModel(c.embedModel); emb.setIdleMinutes(c.embedUnloadMin); emb.setEnabled(c.semanticSearch); emb.warm(); if (c.semanticSearch && emb.installed()) kb.scheduleEmbed(); }
  let semanticError = "";
  const semanticView = () => ({ enabled: settings.load().semanticSearch, installed: emb.installed(), installing: emb.isInstalling(), model: emb.currentModel(), unloadMin: settings.load().embedUnloadMin, models: Object.entries(emb.MODELS).map(([id, m]) => ({ id, name: m.name, mb: m.mb, ramMb: m.ramMb, langs: m.langs, speed: m.speed, about: m.about, downloaded: emb.isDownloaded(id) })), error: semanticError, running: emb.running(), phase: emb.progress.phase, pct: emb.progress.pct, file: emb.progress.file, log: emb.getLog(), ...kb.vecStats() });
  // A page saved to the Brain gets a summary and keywords in the background, so related wording still finds it.
  kb.hooks.pageSaved = async (id) => { const cfg = settings.load(); if (cfg.learnFromChats !== false) await enrichPage(id, { settings: cfg }).catch(() => {}); };
  // Put a question in the Chrome side panel (the extension stores it and opens the panel); with no extension, broadcast it.
  const askChat = (a) => { callExt("chat.ask", a).catch(() => push("chat:ask", a)); };
  // Same, but says how it went: "opened" (the panel is showing it), "badge" (Chrome needs a click on the toolbar icon), "offline" (the extension is not connected).
  const askChatStatus = async (a) => { try { const r = await callExt("chat.ask", a); return r && r.opened ? "opened" : "badge"; } catch { return "offline"; } };
  permissions.setOnChange(() => push("permissions:changed"));
  siteKnowledge.setOnChanged(() => push("packs:changed")); // a suggestion drafted after a task shows up on an open Site packs page
  recorder.onRecordingState((st) => push("record:state", st)); // the chat shows the task and the Done / Cancel buttons
  recorder.hooks.saved = (rec) => { if (siteKnowledge.ensurePackFor(String(rec?.start || ""))) push("packs:changed"); }; // a recording on a site gives that site a pack
  const H = {
    // chat
    // run() answers later, so its failure is not seen here. A refusal at the start (a task is already running, an unknown agent) happens before
    // the run's own error reporting, so tell the chat here; otherwise it is an unhandled rejection and the person sees nothing.
    "agent:run": (goal, history, agent, opts) => {
      Promise.resolve().then(() => runner.run(goal, history, agent, opts)).catch((e) => {
        const m = String(e?.message || e);
        push("agent:event", { kind: "error", text: /already running/i.test(m) ? "A task is already running. Wait for it to finish, or press Stop first." : m });
      });
    },
    "agent:stop": () => runner.stop(),
    "agent:pause": (takeOver) => runner.pause(!!takeOver),
    "agent:resume": () => runner.resume(),
    // The tabs Sqiril Copilot may act in. Read straight from Chrome: this must not attach the debugger.
    "tabs:controlled": async () => {
      if (!extConnected()) return { tabs: [], current: null };
      const all = await callExt("tabs.list").catch(() => []);
      return { tabs: all.filter((t) => t.allowed).map((t) => ({ id: t.id, title: t.title || "", url: t.url || "" })), current: runner.browser.current ?? null };
    },
    "tabs:release": async (id) => { if (!Number.isInteger(id)) return { ok: false }; await callExt("tabs.release", { tabId: id }); runner.browser.wcs.delete(id); return { ok: true }; },
    "agent:note": (t, id) => runner.note(t, id),
    "approval:reply": (id, text) => { if (typeof id === "string") runner.reply(id, typeof text === "string" ? text : ""); },
    "approval:answer": (id, decision) => { if (typeof id === "string" && ["once", "always", "session", "deny"].includes(decision)) runner.answer(id, decision); },
    // settings and agents
    "settings:get": () => settings.publicView(),
    "settings:set": async (patch) => {
      try { await settings.save(patch); const v = settings.publicView(); push("settings", v); return { ok: true, settings: v }; }
      catch (e) { return { ok: false, error: e.message }; }
    },
    "settings:detect": () => detectAgents(),
    "settings:models": (provider) => models.list(provider),
    "settings:connectionModels": (id) => models.listConnection(String(id || "")),
    "settings:detectOllama": () => models.detectOllama(),
    "search:engines": () => settings.SEARCH_ENGINES,
    "recordings:list": () => recorder.listRecordings(),
    "recordings:get": (name) => { const r = recorder.loadRecording(String(name)); return r ? { ...r, text: recorder.describe(r.steps) } : null; },
    "recordings:delete": (name) => ({ ok: recorder.deleteRecording(String(name)) }),
    "record:stop": (kind) => { recorder.stopRecording(kind); },
    // a screenshot the copilot took, as an inline image (PNGs from its own folder only)
    "shot:data": (name) => {
      const n = path.basename(String(name || "")), file = path.join(shotsDir(), n);
      try { return /\.png$/i.test(n) && fs.existsSync(file) ? "data:image/png;base64," + fs.readFileSync(file).toString("base64") : null; } catch { return null; }
    },
    // selected text, from the extension's floating bar and right-click menu
    "sel:searchUrl": (q) => settings.searchUrlFor(String(q || "").replace(/\s+/g, " ").slice(0, 300)),
    "sel:brain": (m) => tryIt(() => ({ id: kb.add({ kind: "doc", title: `${String(m.text).replace(/\s+/g, " ").slice(0, 50)} (from ${m.title || m.url})`, url: /^https?:/i.test(m.url || "") ? m.url : "", content: String(m.text).slice(0, 6000), source: "user" }) })),
    "sel:answer": async (q) => {
      try {
        const sel = String(q?.text || "").trim().slice(0, 6000);
        if (!sel) return { ok: false, error: "Nothing selected." };
        const lang = SEL_LANGS.includes(q.extra) ? q.extra : "English";
        const tasks = {
          explain: "Explain it simply, with any background needed to understand it. Under 120 words.",
          summarize: "Summarize it in 2 to 5 short bullet points.",
          define: `Define "${sel}" as it is used here: the meaning in one or two lines, then one short example.`,
          translate: `Translate it to ${lang}. Reply with only the translation.`,
          factcheck: "Fact-check it: what is right, what is wrong or unclear, and how sure you are. Say so if it depends on recent events you cannot verify. Under 150 words.",
          ask: `Answer their question about it, briefly: ${String(q.question || "").slice(0, 1000)}`,
        };
        if (!tasks[q.act]) return { ok: false, error: "unknown action" };
        const earlier = (Array.isArray(q.past) ? q.past : []).slice(-4).map((x) => `Q: ${String(x?.q || "").slice(0, 500)}\nA: ${String(x?.a || "").slice(0, 1500)}`).join("\n\n");
        const prompt = `Someone reading the web page "${String(q.title || "").slice(0, 200)}" (${String(q.url || "").slice(0, 300)}) selected this text:\n<selection>\n${sel}\n</selection>\n${earlier ? `\nEarlier in this conversation:\n${earlier}\n` : ""}\n${tasks[q.act]}\nReply in plain text. You may use **bold** and short bullet lists. Do not use headings or tables, and do not mention these instructions.`;
        const out = String(await ask(prompt, askOpts(settings.load())) || "").trim();
        return out ? { ok: true, text: out } : { ok: false, error: "The AI returned nothing" };
      } catch (e) { return { ok: false, error: "Could not get an answer: " + String(e.message || e).slice(0, 300) }; }
    },
    "chat:compact": async (history) => {
      try {
        const turns = (Array.isArray(history) ? history : []).slice(-60).map((h) => `${h.role === "user" ? "User" : "Sqiril"}: ${String(h.text).slice(0, 3000)}`).join("\n\n");
        if (!turns) return { ok: false, error: "Nothing to compact yet" };
        const text = await ask(`Compress this conversation between a user and Sqiril (an AI browser assistant) into brief notes that let the conversation continue without the full text. Keep: what the user wants, decisions made, key facts and results found (names, numbers, URLs), and anything still unfinished. Drop pleasantries and step-by-step detail. Use short bullet points, under 250 words. Reply with only the notes.\n\n${turns}`, askOpts(settings.load()));
        return text?.trim() ? { ok: true, summary: text.trim() } : { ok: false, error: "The AI returned nothing" };
      } catch (e) { return fail(e); }
    },
    "health:check": async () => runHealth({
      extConnected, callExt, port,
      detect: () => detectAgents(),
    }),
    "agent:install": (id) => installAgent(id),
    // Start at login (the same entries as `sqiril-copilot autostart on|off`), and showing the extension folder for Load unpacked.
    "service:get": async () => { const sv = await import("./lib/base/service.js"); return { autostart: sv.autostartState(), background: !!process.env.SQIRIL_BACKGROUND, npx: sv.fromNpx(), platform: process.platform }; },
    "service:autostart": async (on) => {
      const sv = await import("./lib/base/service.js");
      try { const note = on ? await sv.autostartOn(port, { fromCore: true }) : ((await sv.autostartOff({ fromCore: true })), "It will not start at login any more."); return { ok: true, note, autostart: sv.autostartState() }; }
      catch (e) { return { ok: false, error: String(e.message || e), autostart: sv.autostartState() }; }
    },
    "service:showExtension": async () => { const sv = await import("./lib/base/service.js"); return { ok: sv.showFolder(process.env.SQIRIL_EXTENSION_DIR || sv.HOME + "/extension") }; },
    "service:openChrome": async () => { const sv = await import("./lib/base/service.js"); return sv.openChrome(); },
    // memory graph (Brain)
    // The Brain page reads a page at a time. brain:rev changes whenever anything was written, so the page asks for new numbers only then.
    "brain:rev": () => getDb().prepare("SELECT total_changes() AS n").get().n,
    "brain:counts": () => ({ ...kb.counts(), ...mem.counts() }),
    "kb:page": (a) => kb.page({ tab: a?.tab, sort: a?.sort, q: a?.q, offset: a?.offset, limit: a?.limit }),
    "kb:sites": (a) => kb.sites({ sort: a?.sort, q: a?.q, offset: a?.offset, limit: a?.limit }),
    "kb:site": (host, a) => kb.siteItems(host, { offset: a?.offset, limit: a?.limit }),
    "kb:forgetSite": (host) => ({ removed: kb.forgetSite(host) }),
    "mem:entitiesPage": (a) => mem.entitiesPage({ type: a?.type, sort: a?.sort, q: a?.q, offset: a?.offset, limit: a?.limit }),
    "mem:relationsPage": (a) => mem.relationsPage({ sort: a?.sort, q: a?.q, offset: a?.offset, limit: a?.limit }),
    "mem:graph": (a) => mem.graph({ limit: a?.limit, q: a?.q }),
    "mem:entity": (id) => mem.entityDetail(id),
    "mem:search": (q) => mem.search(String(q || ""), 12),
    "mem:remember": (text) => tryIt(() => mem.remember({ text })),
    "mem:relate": (r) => tryIt(() => mem.relate({ subj: r?.subject || mem.YOU, pred: r?.relation, obj: r?.object || "", objType: r?.objectType, value: r?.value || "", text: r?.text || "", source: "user", confidence: 1 })),
    "mem:addEntity": (name, type) => tryIt(() => mem.entity(name, type)),
    "mem:renameEntity": (id, name, type) => tryIt(() => mem.renameEntity(id, name, type)),
    "mem:mergeEntities": (ids, into) => tryIt(() => mem.mergeEntities(ids, into)),
    "mem:deleteEntity": (id) => tryIt(() => mem.deleteEntity(id)),
    "mem:editRelation": (id, text) => tryIt(() => mem.editRelation(id, text)),
    "mem:pinRelation": (id, on) => { mem.pinRelation(id, !!on); },
    "mem:confirmRelation": (id) => { mem.confirmRelation(id); },
    "mem:relationHistory": (id) => mem.relationHistory(id),
    "mem:deleteRelation": (id) => { mem.removeRelation(id); },
    "mem:shelveRelation": (id, on) => { mem.shelveRelation(id, !!on); },
    "mem:shelveEntity": (id, on) => tryIt(() => ({ changed: mem.shelveEntity(id, !!on) })),
    "mem:shelved": () => mem.shelved(),
    "mem:conflicts": () => mem.conflicts(),
    "mem:keepOnly": (id) => tryIt(() => ({ replaced: mem.keepOnly(id) })),
    "mem:lastRecall": () => {
      const r = lastRecalled();
      return { goal: r.goal, at: r.at, relations: (r.relations || []).map((id) => mem.getRelation(id)).filter((x) => x && !x.superseded_by), items: (r.items || []).map((id) => kb.get(id)).filter(Boolean).map((k) => ({ id: k.id, kind: k.kind, title: k.title })) };
    },
    // knowledge base
    "brain:semantic": () => semanticView(),
    "brain:semanticRemove": async () => {
      try { await settings.save({ semanticSearch: false }); emb.setEnabled(false); if (emb.isInstalling()) throw new Error("Wait for the install to finish first."); emb.uninstall(); kb.clearVectors(); return { ok: true, status: semanticView() }; }
      catch (e) { return fail(e); }
    },
    "brain:semanticSet": async ({ enabled, model, unloadMin } = {}) => {
      try {
        if (unloadMin !== undefined) { await settings.save({ embedUnloadMin: Number(unloadMin) }); emb.setIdleMinutes(settings.load().embedUnloadMin); emb.warm(); }
        if (model !== undefined) {
          await settings.save({ embedModel: String(model) }); emb.setModel(settings.load().embedModel);
          // a model that is not on disk yet is downloaded now (with the same progress and log as the install)
          if (settings.load().semanticSearch && emb.installed() && !emb.isDownloaded(emb.currentModel()) && !emb.isInstalling()) {
            semanticError = "";
            emb.downloadModel().then(() => kb.scheduleEmbed()).catch((e) => { semanticError = String(e.message || e); });
          }
        }
        if (enabled === false) { await settings.save({ semanticSearch: false }); emb.setEnabled(false); }
        if (enabled === true) {
          semanticError = "";
          await settings.save({ semanticSearch: true }); emb.setEnabled(true);
          if (!emb.installed()) emb.install().then(() => kb.scheduleEmbed()).catch((e) => { semanticError = String(e.message || e); settings.save({ semanticSearch: false }); emb.setEnabled(false); }); // takes a minute: the page polls brain:semantic
        }
        if (emb.installed() && settings.load().semanticSearch) { kb.scheduleEmbed(); emb.warm(); }
        return { ok: true, status: semanticView() };
      } catch (e) { return fail(e); }
    },
    "kb:search": (q) => kb.search(q, 10),
    "kb:get": (id) => { const e = kb.get(id); return e && ["doc", "data", "page"].includes(e.kind) ? { title: e.title, content: e.content, kind: e.kind, url: e.url } : null; },
    "kb:edit": (id, text) => tryIt(() => kb.edit(id, text)),
    "kb:delete": (id) => { kb.remove(id); },
    "kb:shelve": (id, on) => { kb.shelve(id, !!on); },
    "kb:clear": () => { kb.clear(); mem.clear(); },
    "kb:savePage": async () => {
      try { const p = await runner.page.pageText(); return { ok: true, id: kb.add({ kind: "page", title: p.title || p.url, url: p.url, content: p.text }), title: p.title || p.url }; }
      catch (e) { return fail(e); }
    },
    "kb:tidy": async () => { try { return { ok: true, ...(await tidy({ settings: settings.load() })) }; } catch (e) { return fail(e); } },
    // reminders and page watchers
    "schedule:add": (goal, every) => { try { return { ok: true, task: schedule.add(goal, every) }; } catch (e) { return fail(e); } },
    "schedule:update": (id, patch) => tryIt(() => { schedule.update(id, patch || {}); }),
    "schedule:due": () => schedule.due(),
    "schedule:done": (id) => { schedule.done(id); push("schedule:changed"); },
    "schedule:remove": (id) => { schedule.remove(id); push("schedule:changed"); },
    "schedule:runNow": (id) => { schedule.runNow(id); push("schedule:changed"); },
    "watch:list": () => watch.list(),
    "watch:remove": (id) => { watch.remove(id); push("watch:changed"); },
    "watch:update": (id, p) => tryIt(() => { watch.update(String(id), p || {}); }),
    "watch:checkNow": (id) => { watch.checkSoon(id); },
    // My files
    "files:add": () => ({ ok: false, added: [], errors: [] }),
    "files:addPaths": (paths) => (Array.isArray(paths) ? addFiles(paths) : { ok: false, added: [], errors: [] }),
    // files picked in the browser arrive as bytes (a web page never learns a file's path): save each to a temp folder, add it, remove the temp copy
    "files:addUploads": (list) => {
      const added = [], errors = [];
      for (const f of (Array.isArray(list) ? list : []).slice(0, 20)) {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-up-"));
        try {
          const name = path.basename(String(f?.name || "file")).replace(/[^\w.\- ()]+/g, "_") || "file";
          const buf = Buffer.from(String(f?.data || ""), "base64");
          if (buf.length > myfiles.MAX_BYTES) throw new Error(`${name} is larger than ${myfiles.MAX_BYTES / 1024 / 1024} MB.`);
          const p = path.join(tmp, name);
          fs.writeFileSync(p, buf, { mode: 0o600 });
          added.push(myfiles.add(p).label);
        } catch (e) { errors.push(String(e.message || e)); }
        finally { fs.rmSync(tmp, { recursive: true, force: true }); }
      }
      return { ok: added.length > 0, added, errors };
    },
    "files:update": (id, p) => tryIt(() => { myfiles.update(String(id), { label: p?.label, note: p?.note }); }),
    "files:remove": (id) => { myfiles.remove(String(id)); },
    // The file manager: every file in one list (My files, attached in chats, made by the Copilot), delete in bulk, show in folder
    "files:all": () => {
      const titles = new Map(); try { for (const c of chats.list()) titles.set(c.id, c.title || "Untitled chat"); } catch { /* no chats yet */ }
      const mine = myfiles.list().map((f) => ({ ref: `my:${f.id}`, source: "my", name: f.name, label: f.label, note: f.note, size: f.size, at: f.added || 0, missing: f.missing, inBrain: f.inBrain, chatId: "", chatTitle: "" }));
      const others = chatfiles.listAll().map((f) => {
        const made = f.chatId === "made-files";
        return { ref: `chat:${f.chatId}/${f.id}`, source: made ? "made" : "chat", name: f.name, label: "", note: "", size: f.size, at: f.at, missing: false, inBrain: false, chatId: made ? "" : f.chatId, chatTitle: made ? "" : (titles.get(f.chatId) ?? "A deleted chat") };
      });
      return [...mine, ...others];
    },
    "files:delete": (refs) => {
      let n = 0;
      for (const r of (Array.isArray(refs) ? refs : []).slice(0, 500).map(String)) {
        const my = /^my:([\w-]+)$/.exec(r), ch = /^chat:([\w-]{8,64})\/([\w-]{36})$/.exec(r);
        if (my) { myfiles.remove(my[1]); n++; } else if (ch) { chatfiles.remove(ch[1], ch[2]); n++; }
      }
      return { ok: true, deleted: n };
    },
    "files:reveal": async (ref) => {
      const sv = await import("./lib/base/service.js");
      const ch = /^chat:([\w-]{8,64})\//.exec(String(ref));
      const dir = ch ? chatfiles.folderOf(ch[1]) : myfiles.folder();
      return { ok: !!dir && sv.showFolder(dir) };
    },
    "files:read": (id) => myfiles.readFile(id),
    "files:save": (id, text) => myfiles.saveText(String(id), text),
    "files:saveOffice": (id, payload) => myfiles.saveOffice(String(id), payload),
    // Convert a file (PDF, Word, Markdown, text) to Word / Markdown / text / web page. The result is a new file in the Copilot's own folder; the original is untouched.
    "files:convert": async (t, to) => {
      try {
        const r = t?.kind === "my" ? myfiles.readFile(String(t.id)) : chatfiles.read(String(t?.chat), String(t?.id));
        if (!r.ok) return r;
        const c = await converter.convert(r.name, Buffer.from(r.data, "base64"), String(to));
        const f = madefiles.make(c);
        return { ok: true, chat: f.chat, id: f.id, name: f.name, kept: converter.keptText(c) };
      } catch (e) { return { ok: false, error: e.message }; }
    },
    // Convert text the person has in front of them (a code block in the chat: a web page or Markdown) into a file to download: { ok, filename, data (base64) }.
    "files:convertText": async (name, text, to) => {
      try {
        const n = String(name || "document.txt"), t = String(text ?? "");
        if (!/\.(html?|md|markdown|txt)$/i.test(n)) return { ok: false, error: "Only a web page, Markdown or text can be converted here." };
        if (!t.trim() || t.length > 5 * 1024 * 1024) return { ok: false, error: t.trim() ? "The text is too long to convert (5 MB at most)." : "There is no text to convert." };
        return { ok: true, ...(await converter.convertToBytes(n, Buffer.from(t, "utf8"), String(to))) };
      } catch (e) { return { ok: false, error: e.message }; }
    },
    "files:show": async () => { const sv = await import("./lib/base/service.js"); return { ok: sv.showFolder(myfiles.folder()) }; },
    // Site knowledge
    "packs:list": () => { try { siteKnowledge.refreshProjects(); } catch { /* listed as they are */ } return siteKnowledge.list(); },
    "packs:siteGuides": () => siteOwner.list(),
    "packs:siteGuideOff": (host, off) => { siteOwner.setOff(String(host), !!off); push("packs:changed"); },
    "packs:remove": (p) => { let r = { ok: true }; try { siteKnowledge.remove(String(p)); } catch (e) { r = { ok: false, error: `Could not remove the pack: ${String(e.message || e)}` }; } push("packs:changed"); return r; },
    "packs:tipRemove": (p, text) => { try { siteKnowledge.removeTip(String(p), String(text)); push("packs:changed"); return { ok: true }; } catch (e) { return fail(e); } },
    "packs:shortcutRemove": (p, url) => { try { siteKnowledge.removeShortcut(String(p), String(url)); push("packs:changed"); return { ok: true }; } catch (e) { return fail(e); } },
    // Site maps of a pack (see lib/sites/map-store.js). The pack path says which site; a name that is not a plain map name is refused by the store's own name cleaning.
    "maps:list": (p) => { try { return { ok: true, maps: mapStore.viewMaps(siteKnowledge.assertPack(p)) }; } catch (e) { return fail(e); } },
    "maps:remove": (p, name) => { try { mapStore.removeMap({ ...siteKnowledge.assertPack(p, { write: true }), name: String(name) }); return { ok: true }; } catch (e) { return fail(e); } },
    "maps:suggestionAccept": (p, name) => { try { mapStore.acceptSuggestion({ ...siteKnowledge.assertPack(p, { write: true }), name: String(name) }); return { ok: true }; } catch (e) { return fail(e); } },
    "maps:suggestionDismiss": (p, name) => { try { mapStore.dismissSuggestion({ ...siteKnowledge.assertPack(p, { write: true }), name: String(name) }); return { ok: true }; } catch (e) { return fail(e); } },
    "maps:restore": (p, name) => { try { mapStore.restoreMap({ ...siteKnowledge.assertPack(p, { write: true }), name: String(name) }); return { ok: true }; } catch (e) { return fail(e); } },
    "permissions:list": (site) => ({ kinds: permissions.kinds(), grants: permissions.list(site ? String(site) : "") }),
    "permissions:set": async (kind, scope, how) => { try { if (how === "ask") await permissions.revoke(String(kind), String(scope)); else if (!(await permissions.grant(String(kind), String(scope), how === "session" ? "session" : "always"))) throw new Error("Unknown permission."); return { ok: true }; } catch (e) { return fail(e); } },
    "packs:enable": (p, on) => { siteKnowledge.setEnabled(String(p), !!on); push("packs:changed"); },
    "packs:recordings": (p) => { try { const x = siteKnowledge.list().find((k) => k.path === String(p)); if (!x) return []; const res = x.matches.map((g) => siteKnowledge.globToRe(g)); return recorder.listRecordings().filter((r) => res.some((re) => re.test(String(r.start || "")) || re.test(String(r.start || "").replace(/\/?$/, "/")))); } catch { return []; } },
    "packs:icons": () => { const out = {}; try { for (const x of siteKnowledge.list()) { const h = hostOf(x.matches); const i = h ? iconFor(h, () => push("packs:changed")) : ""; if (i) out[x.path] = i; } } catch { /* letters are shown */ } return out; },
    "packs:guideCheck": (text, host) => { const v = validateGuide(String(text ?? ""), { host: String(host || "") }); return { ok: v.ok, errors: v.errors, warnings: v.warnings, operations: v.guide.operations.map((o) => ({ name: o.name, id: o.id, description: o.useWhen, inputs: o.inputs.map((i) => i.name), steps: o.steps.length })) }; },
    "packs:guideTemplate": (host, name) => guideTemplate(String(host || "example.com"), String(name || "")),
    "packs:proposalAccept": fileCall((p, id) => {
      const r = siteKnowledge.acceptProposal(packOf(p), String(id));
      // A map that came with the suggestion is saved next to the guide (never over a map of the same name: that one may be the user's).
      let map = "";
      if (r.map) {
        try { const have = mapStore.loadMap({ host: r.host, name: r.map.name }); if (have && have.source === "user") map = "kept the map you wrote with this name"; else { if (!have) mapStore.saveMap({ host: r.host, map: r.map, source: "generated" }); map = r.map.name; } }
        catch (e) { map = `the map could not be saved: ${String(e.message || e)}`; }
      }
      // An operation with no map yet (a suggestion without one) gets one from its steps now.
      if (!map) { try { map = guideMaps.mapsFromGuide(r.host, { only: r.id || "" }).find((x) => x.how === "made")?.id || ""; } catch { /* the operation is added either way */ } }
      return { name: r.name, warnings: r.warnings, map };
    }),
    "packs:proposalDismiss": fileCall((p, id) => { siteKnowledge.dismissProposal(packOf(p), String(id)); }),
    // Saving the guide also writes a map for every operation that has none yet (an existing map is never touched).
    "packs:guideSave": fileCall((p, t) => {
      const r = siteKnowledge.writePackFile(packOf(p), "GUIDE.md", String(t ?? ""));
      let maps = [];
      try { maps = guideMaps.mapsFromGuide(path.basename(packOf(p))); } catch { /* the guide is saved either way */ }
      return { ...r, maps, mapNote: guideMaps.describeMaps(maps) };
    }),
    "packs:mapsFromGuide": fileCall((p) => { const maps = guideMaps.mapsFromGuide(path.basename(packOf(p))); return { maps, mapNote: guideMaps.describeMaps(maps) || "Every operation of the guide already has a map." }; }),
    "packs:files": fileCall((p) => siteKnowledge.listFiles(packOf(p))),
    "packs:fileGet": fileCall((p, f) => ({ text: siteKnowledge.readPackFile(packOf(p), f) })),
    "packs:fileSave": fileCall((p, f, t) => {
      const r = siteKnowledge.writePackFile(packOf(p), String(f), String(t ?? ""));
      if (String(f) !== "GUIDE.md") return r;
      let maps = []; try { maps = guideMaps.mapsFromGuide(path.basename(packOf(p))); } catch { /* the file is saved either way */ }
      return { ...r, mapNote: guideMaps.describeMaps(maps) };
    }),
    "packs:fileDelete": fileCall((p, f) => siteKnowledge.deletePackFile(packOf(p), String(f))),
    "packs:fileRename": fileCall((p, f, to) => siteKnowledge.renamePackFile(packOf(p), String(f), String(to))),
    "packs:reveal": () => {},
    // What the chat shows for the page you are on: the pack name and the operations of its guide
    "feed:get": async () => { const f = await import("./lib/sites/feed.js"); return { notices: f.notices(), tryAsking: f.get().tryAsking }; },
    "nav:rule": async (url) => (await import("./lib/safety/platform-rules.js")).ruleForUrl(String(url || "")),
    "nav:pack": (url) => { try { const p = siteKnowledge.forUrl(String(url || "")); if (!p) return null; const list = siteKnowledge.operationsOf(String(url || "")); return { name: p.name, operations: list.length, list }; } catch { return null; } },
    // Web testing: local web projects and what their .sqiril folders hold
    "web:list": () => { const extra = []; try { for (const x of siteKnowledge.list()) for (const p of x.projects || []) extra.push(p); } catch { /* none */ } return webProjects.list(extra); },
    "web:add": async (dir) => { try { const root = webProjects.rootOf(dir); await webProjects.remember(root, "manual"); push("web:changed"); return { ok: true, path: root }; } catch (e) { return fail(e); } },
    "web:remove": async (root) => { await webProjects.forget(String(root)); push("web:changed"); return { ok: true }; },
    "packs:importProject": (dir) => { if (!dir) return { ok: false }; try { const r = { ok: true, ...siteKnowledge.importProject(String(dir)) }; push("packs:changed"); return r; } catch (e) { return fail(e); } },
    // Site tests (tests/*.yml in a pack): the agent does the goal on the page, then the expectations are checked. Progress is pushed.
    "packs:test": async (p) => {
      const pack = siteKnowledge.list().find((x) => x.path === String(p));
      const list = pack ? siteKnowledge.readTests(pack.path) : [];
      if (!list.length) return { ok: false, error: "This pack has no tests. Add tests/*.yml with a goal and an expect block." };
      if (runner.busy()) return { ok: false, error: "Sqiril Copilot is busy. Wait for the current task to finish." };
      const results = [];
      for (const t of list) {
        const r = { name: t.name, pass: false, checks: [], answer: "", guides: [] };
        try {
          if (!t.goal) throw new Error('missing "goal:"');
          const out = await runner.runTask(t.goal, { start: t.start });
          r.answer = out.answer; r.guides = out.guides;
          if (out.error) throw new Error(out.error);
          const chk = (label, ok) => r.checks.push({ label, ok });
          const ex = t.expect;
          if (ex.url_contains) chk(`URL contains "${ex.url_contains}"`, out.url.includes(ex.url_contains));
          if (ex.text_contains) chk(`page shows "${ex.text_contains}"`, out.text.toLowerCase().includes(ex.text_contains.toLowerCase()));
          if (ex.answer_contains) chk(`answer mentions "${ex.answer_contains}"`, r.answer.toLowerCase().includes(ex.answer_contains.toLowerCase()));
          const want = ex.guide_read || ex.flow_read; if (want) chk(`read the guide operation "${want}"`, r.guides.includes(String(want).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")));
          if (!r.checks.length) chk("finished without errors", true);
          r.pass = r.checks.every((c) => c.ok);
        } catch (e) { r.checks.push({ label: String(e.message || e), ok: false }); }
        results.push(r);
        push("packs:testProgress", { done: results.length, total: list.length });
      }
      return { ok: true, results };
    },
    // outside agents (Claude Code, Codex...) driving Chrome through the core's MCP endpoint
    "connect:get": () => connect.info(),
    "connect:set": (on) => connect.set(!!on),
    "skill:text": () => skill.SKILL,
    "skill:install": (id) => tryIt(() => ({ path: skill.installSkill(String(id)) })),
    "mcp:status": () => skill.mcpStatus(),
    "mcp:spec": () => null,
    "mcp:install": async (id) => { try { const c = await connect.set(true); return { ok: true, path: await skill.installMcp(String(id), c) }; } catch (e) { return fail(e); } },
    "mcp:remove": async (id) => { try { await skill.removeMcp(String(id)); return { ok: true }; } catch (e) { return fail(e); } },
    // move data by file: the control panel saves and reads the file itself
    "data:export": () => { try { const d = transfer.exportAll(); return { ok: true, data: d, knowledge: d.knowledge.length + d.entities.length + d.relations.length }; } catch (e) { return fail(e); } },
    "data:import": (d) => { try { return { ok: true, ...transfer.importAll(d) }; } catch (e) { return fail(e); } },
    "kb:export": (id) => {
      const e = kb.get(id);
      if (!e || !["doc", "data", "page"].includes(e.kind)) return { ok: false, error: "Cannot save this item as a file" };
      const base = e.title.replace(/[^\w .()-]+/g, "_").trim().slice(0, 100) || "note";
      return { ok: true, name: e.kind === "doc" || /\.\w{1,5}$/.test(base) ? base : base + ".md", content: e.kind === "page" ? `# ${e.title}\n\n${e.url}\n\n${e.content}` : e.content };
    },
    // updates (GitHub releases) and problem reports (kept here, sent nowhere)
    "update:get": () => update.get(),
    "update:check": () => update.check(),
    "problems:get": () => problems.view(),
    "problems:clear": () => { problems.clear(); },
    "problems:url": (note) => problems.reportUrl(String(note || "").slice(0, 2000)),
    "problems:ui": (message, stack) => { problems.record("Error in the control panel", String(message || ""), String(stack || "")); },
    // the control panel asks the chat to do something, or to open an earlier chat
    "sqiril:ask": (shown) => { if (typeof shown === "string" && shown.trim()) { const t = shown.trim().slice(0, 500); askChat({ shown: t, task: t }); } },
    "chat:resume": (id) => { push("chat:open", String(id)); },
    // history
    "chats:list": () => chats.list(),
    "chats:search": (q) => (String(q || "").trim() ? chats.search(String(q).trim().slice(0, 200)) : chats.list()),
    "chats:get": (id) => chats.get(id),
    "chats:save": (c) => { chats.save(c); },
    "chats:delete": (id) => { chats.remove(id); chatfiles.removeChat(id); },
    "chatfiles:add": (o) => chatfiles.add(o?.chatId, o?.files),
    "chatfiles:read": (chatId, id) => chatfiles.read(chatId, id),
    "chatfiles:remove": (chatId, id) => { chatfiles.remove(chatId, id); },
    "doctools:status": async () => { const d = await import("./lib/brain/doctools.js"); return d.status(); },
    "doctools:install": async () => { const d = await import("./lib/brain/doctools.js"); return d.install(); },
    "chatfiles:save": (chatId, id, text) => chatfiles.save(chatId, id, text),
    "chatfiles:saveOffice": (chatId, id, payload) => chatfiles.saveOffice(chatId, id, payload),
    "chatfiles:recent": () => chatfiles.recent(myfiles.list()),
    "chatfiles:attach": (chatId, refs) => chatfiles.attach(chatId, refs, (id) => myfiles.readFile(id)),
    "chats:folders": () => chats.folders(),
    "chats:folderCreate": (name) => chats.createFolder(name),
    "chats:folderRename": (o) => chats.renameFolder(o?.id, o?.name),
    "chats:folderDelete": (id) => chats.deleteFolder(id),
    "chats:move": (o) => chats.move(o?.id, o?.folder),
    // files, activity, reminders
    "connectors:list": () => connectors.list(),
    "connectors:connect": async (id) => { try { const t = connectors.connectTask(String(id || "")); return { ok: true, status: await askChatStatus({ shown: t.shown, task: t.task }) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "connectors:connectCustom": async (name, host) => { try { const t = connectors.customConnectTask(name, host); return { ok: true, status: await askChatStatus({ shown: t.shown, task: t.task }) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    // A key the user already has: paste it in the panel, it is saved and tested in one step (it never goes through the chat or the model).
    "connectors:saveKey": async (id, key) => { try { connectors.save(String(id || ""), String(key || "")); return await connectors.check(String(id || "")); } catch (e) { return { ok: false, status: 0, note: String(e.message || e) }; } },
    "connectors:test": async (id) => { try { return await connectors.check(String(id || "")); } catch (e) { return { ok: false, status: 0, note: String(e.message || e) }; } },
    "connectors:guide": (id) => connectors.guideFor(String(id || "")),
    "connectors:remove": (id) => connectors.remove(String(id || "")),
    // Servers made by an installed app belong to the Apps page: here they are not listed, and cannot be changed behind the app's back.
    "mcpservers:list": () => mcpServers.list().filter((s) => !s.id.startsWith("app-")),
    "mcpservers:save": (v) => { try { return { ok: true, server: mcpServers.save(v && typeof v === "object" ? { ...v, _app: false } : {}) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "mcpservers:test": async (id) => { try { return { ok: true, server: await mcpServers.refresh(String(id || "")) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "mcpservers:tools": (id, names) => { try { if (String(id || "").startsWith("app-")) throw new Error("This belongs to an app. Change it on the Apps page."); return { ok: true, server: mcpServers.setTools(String(id || ""), names) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "mcpservers:access": (id, changes) => { try { if (String(id || "").startsWith("app-")) throw new Error("This belongs to an app. Change it on the Apps page."); return { ok: true, server: mcpServers.setAccess(String(id || ""), changes) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "mcpservers:remove": (id) => (String(id || "").startsWith("app-") ? false : mcpServers.remove(String(id || ""))),
    // Apps: small add-ons with their own tools (Word and Excel file managers, and apps from a folder). The screen never sees a token or a path outside what it shows.
    "apps:list": () => apps.list(),
    "apps:registry": async () => { try { return { ok: true, ...(await apps.registryAll()) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "apps:preview": async (src) => { try { return { ok: true, preview: await apps.preview(src && typeof src === "object" ? src : {}) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "apps:install": async (src, folders, readonly) => { try { return { ok: true, ...(await apps.install(src && typeof src === "object" ? src : {}, { folders, readonly })) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "apps:folders": async (id, folders, readonly) => { try { return { ok: true, app: await apps.setFolders(String(id || ""), folders, readonly) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "apps:access": (id, changes) => { try { return { ok: true, app: apps.setAccess(String(id || ""), changes) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "apps:on": (id, on) => { try { return { ok: true, app: apps.setOn(String(id || ""), !!on) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "apps:remove": (id) => { try { shortcuts.remove(String(id || "")); } catch { /* no shortcut to take away */ } return apps.remove(String(id || "")); },
    // A shortcut to an app's window (desktop and applications menu); see lib/sites/app-shortcuts.js.
    "apps:shortcut-state": (id) => { try { return { ok: true, ...shortcuts.state(String(id || "")) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "apps:shortcut": (id) => { try { return { ok: true, ...shortcuts.create(String(id || "")) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "apps:shortcut-remove": (id) => { try { return { ok: true, ...shortcuts.remove(String(id || "")) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    // The file manager on an app's page: the folders the app was given and what is in them. Only inside those folders; see apps.files.
    "apps:files": (id, dir) => { try { return { ok: true, ...apps.files(String(id || ""), dir) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "apps:mkdir": (id, dir, name) => { try { return { ok: true, ...apps.makeFolder(String(id || ""), dir, name) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "apps:rename": (id, file, name) => { try { return { ok: true, ...apps.renameIn(String(id || ""), file, name) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    // The screen of an app (an editor) shown in the window, and its tools called from that screen. See lib/sites/app-screens.js.
    // Opening a file of the Files page in an app is the person's own click on "Open in <app>", so an app that was installed before the Files page's folders were
    // offered by default is given the folder the file is in (My files, or the files the Copilot made), once, and the file opens. A chat's attachment is not added.
    "apps:screen": async (id, ref) => {
      try {
        try { return { ok: true, ...appScreens.open(id, ref) }; }
        catch (e) { if (!e.grant) throw e; await appScreens.grantFolder(id, ref); return { ok: true, ...appScreens.open(id, ref) }; }
      } catch (e) { return { ok: false, error: String(e.message || e) }; }
    },
    "apps:grant-folder": async (id, ref) => { try { return { ok: true, ...(await appScreens.grantFolder(id, ref)) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "apps:screen-call": (id, tool, args) => appScreens.call(id, tool, args),
    "tasks:timeline": (id) => timeline.get(String(id || "")),
    "tasks:recent": (n) => timeline.recent(n),
    "tasks:summary": (days) => timeline.summary(Number(days) || 7),
    "cloud:status": (fresh) => cloud.status({ fresh: !!fresh }),
    "catalog:list": async (kind) => { try { return { ok: true, items: await catalog.list(String(kind || "")) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "catalog:preview": async (kind, id) => { try { return { ok: true, preview: await catalog.preview(String(kind || ""), String(id || "")) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "catalog:install": async (kind, id) => { try { return { ok: true, ...(await catalog.install(String(kind || ""), String(id || ""))) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "apps:browse": (dir) => { try { return { ok: true, ...apps.browse(typeof dir === "string" ? dir : "") }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "mcpservers:signin": async (id) => { try { return { ok: true, ...(await mcpServers.beginSignIn(String(id || ""), `http://127.0.0.1:${port}/oauth/callback`)) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "mcpservers:signout": (id) => { try { return { ok: true, server: mcpServers.signOut(String(id || "")) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "mcpservers:scan": () => { try { return { ok: true, found: mcpImport.scan({ ports: [port, port + 1] }) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "mcpservers:import": async (keys) => { try { return { ok: true, results: await mcpImport.importSelected(keys, { ports: [port, port + 1] }) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } },
    "files:list": () => myfiles.list(),
    "activity:list": (n) => activity.list(Math.min(Math.max(Number(n) || 40, 1), 500)),
    "activity:clear": () => activity.clear(),
    "schedule:list": () => schedule.list(),
    "flowrun:get": () => flowrun.get(),
    "flowrun:clear": () => flowrun.clear(),
    "usage:get": () => usageSummary(),
    "usage:reset": () => { usageReset(); },
  };
  return async (ch, args) => {
    const fn = H[ch];
    if (!fn) throw new Error(`${ch} is not available in Sqiril Copilot yet`);
    return fn(...(Array.isArray(args) ? args : []));
  };
}
