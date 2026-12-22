import { NativeLink, openNative } from "./native-link.js";
import { NetWatch } from "./netbody.js";
import { isAppWindow } from "./app-window.js";
// Sqiril extension bridge. Connects to the local core and runs commands on allowed tabs.
let PORT = 17871; // can be changed with chrome.storage.local { port } if 17871 is taken
let ws = null;
let pingTimer = null;

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
// In a Sqiril app window the Copilot is already beside the app, so the side panel is turned off for that tab (and back on when the tab goes elsewhere).
const PANEL_PATH = "panel/sidepanel.html";
function panelFor(tabId, url) {
  if (tabId === undefined || tabId < 0) return;
  chrome.sidePanel.setOptions(isAppWindow(url) ? { tabId, enabled: false } : { tabId, enabled: true, path: PANEL_PATH }).catch(() => {});
}
chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (info.url !== undefined || info.status === "loading") panelFor(tabId, info.url ?? tab.url); });
chrome.tabs.onActivated.addListener(({ tabId }) => { chrome.tabs.get(tabId).then((t) => panelFor(tabId, t.url)).catch(() => {}); });
chrome.runtime.onStartup.addListener(async () => { for (const t of await chrome.tabs.query({}).catch(() => [])) panelFor(t.id, t.url); });
chrome.runtime.onInstalled.addListener(async () => { for (const t of await chrome.tabs.query({}).catch(() => [])) panelFor(t.id, t.url); });

async function allowed() {
  const { allowedTabs = [] } = await chrome.storage.session.get("allowedTabs");
  return new Set(allowedTabs);
}
// A tab sits in the orange "Sqiril" tab group only while a task is working in it, so the group means "the Copilot is on this tab right now".
// When the task ends the tab goes back to where it was (its own group, or none). Best effort: the group is only a marker.
const wasIn = new Map(); // tab id -> the group it was in before, if any
async function mark(tabId, on) {
  try {
    if (!on) {
      const t = await chrome.tabs.get(tabId);
      const [g] = await chrome.tabGroups.query({ title: "Sqiril", windowId: t.windowId });
      if (!g || t.groupId !== g.id) return; // not ours: leave a group the user made alone
      const back = wasIn.get(tabId); wasIn.delete(tabId);
      if (back && back > 0) { try { await chrome.tabs.group({ tabIds: [tabId], groupId: back }); return; } catch { /* that group is gone */ } }
      await chrome.tabs.ungroup(tabId); return;
    }
    const t = await chrome.tabs.get(tabId);
    if (t.groupId > 0) { const [g0] = await chrome.tabGroups.query({ title: "Sqiril", windowId: t.windowId }); if (!g0 || g0.id !== t.groupId) wasIn.set(tabId, t.groupId); }
    const [g] = await chrome.tabGroups.query({ title: "Sqiril", windowId: t.windowId });
    if (g) { if (t.groupId !== g.id) await chrome.tabs.group({ tabIds: [tabId], groupId: g.id }); return; }
    const id = await chrome.tabs.group({ tabIds: [tabId] });
    await chrome.tabGroups.update(id, { title: "Sqiril", color: "orange" });
  } catch { /* tab gone, or a window without groups */ }
}
async function allow(id) {
  const s = await allowed();
  s.add(id);
  await chrome.storage.session.set({ allowedTabs: [...s] });
}
async function requireAllowed(tabId) {
  if (!(await allowed()).has(tabId)) {
    throw new Error(`tab ${tabId} is not allowed; open it through Sqiril or allow it first`);
  }
}

function waitLoaded(tabId, ms = 20000) {
  return new Promise((resolve) => {
    const done = () => { chrome.tabs.onUpdated.removeListener(fn); clearTimeout(t); resolve(); };
    const fn = (id, info) => { if (id === tabId && info.status === "complete") done(); };
    const t = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(fn);
    chrome.tabs.get(tabId).then((tab) => { if (tab.status === "complete") done(); }).catch(done);
  });
}

// Runs inside the page. Numbers interactive elements so they can be clicked by index.
function snapshotInPage() {
  const sel = 'a[href],button,input,textarea,select,[role=button],[role=link],[contenteditable="true"]';
  const els = [...document.querySelectorAll(sel)].filter((e) => {
    const r = e.getBoundingClientRect();
    const st = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  }).slice(0, 150);
  document.querySelectorAll("[data-sq]").forEach((e) => e.removeAttribute("data-sq"));
  const list = els.map((e, i) => {
    e.setAttribute("data-sq", String(i));
    return {
      i,
      tag: e.tagName.toLowerCase(),
      type: e.getAttribute("type") || undefined,
      text: (e.innerText || e.value || e.getAttribute("aria-label") || e.placeholder || "").trim().slice(0, 80),
      href: e.href || undefined,
    };
  });
  return { url: location.href, title: document.title, text: document.body.innerText.slice(0, 8000), elements: list };
}
function clickInPage(i) {
  const e = document.querySelector(`[data-sq="${i}"]`);
  if (!e) return { ok: false, error: "element not found; read the page again" };
  e.scrollIntoView({ block: "center" });
  e.click();
  return { ok: true };
}
function typeInPage(i, text, submit) {
  const e = document.querySelector(`[data-sq="${i}"]`);
  if (!e) return { ok: false, error: "element not found; read the page again" };
  e.focus();
  if (e.isContentEditable) {
    document.execCommand("insertText", false, text);
  } else {
    const proto = e.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(e, text);
    e.dispatchEvent(new Event("input", { bubbles: true }));
    e.dispatchEvent(new Event("change", { bubbles: true }));
  }
  if (submit) {
    for (const t of ["keydown", "keypress", "keyup"]) {
      e.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
    }
    e.form?.requestSubmit?.();
  }
  return { ok: true };
}

const run = async (tabId, func, args = []) => {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return r?.result;
};

// Chrome's debugger API: lets the core run scripts, real mouse and keys, and screenshots on an allowed tab.
// Chrome shows a "started debugging this browser" bar on the tab while it is attached.
const attached = new Set();
// Chrome shows its "started debugging this browser" bar on a tab for as long as we are attached. So only stay attached while
// the copilot is working: the core releases when a task ends, and a tab nobody has used for a while is let go too.
const lastUse = new Map();
const inflight = new Map(); // tabId -> commands still running; the idle timer must not detach under them
async function release(tabId) {
  const ids = tabId == null ? [...attached] : [tabId];
  for (const id of ids) { attached.delete(id); lastUse.delete(id); await chrome.debugger.detach({ tabId: id }).catch(() => {}); }
}
// While a task runs, the tabs it has used show the page border and bar (overlay.js). The core says what state it is in:
// working, paused (you took over), or waiting (it needs an answer from you). When the task ends, the tabs say "this tab is yours".
let runActive = false, runState = "working", runText = "";
const usedInRun = new Set();
const overlay = (tabId, state, extra = {}) => chrome.tabs.sendMessage(tabId, { type: "overlay", op: "control", state, text: runText, ...extra }).catch(() => {});
async function cdp(tabId, method, params, sessionId) {
  await requireAllowed(tabId);
  if (runActive && !usedInRun.has(tabId)) { usedInRun.add(tabId); overlay(tabId, runState); mark(tabId, true); }
  lastUse.set(tabId, Date.now());
  setTimeout(() => { if (attached.has(tabId) && !inflight.get(tabId) && Date.now() - (lastUse.get(tabId) || 0) >= 14000) release(tabId); }, 15000);
  if (!attached.has(tabId)) {
    await chrome.debugger.attach({ tabId }, "1.3");
    attached.add(tabId);
    // Listen to the page's console, requests and navigations so the copilot can read them (console_log, network_log).
    for (const d of ["Runtime.enable", "Network.enable", "Log.enable", "Page.enable"]) await chrome.debugger.sendCommand({ tabId }, d).catch(() => {});
  }
  // A tab in the background is not painted, so a screenshot of it hangs for 15 s and then fails ("Detached"). Focus emulation
  // makes Chrome render it anyway, without bringing it to the front or taking focus from you.
  if (method === "Page.captureScreenshot" && !sessionId) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (t && !t.active) await chrome.debugger.sendCommand({ tabId }, "Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  }
  inflight.set(tabId, (inflight.get(tabId) || 0) + 1);
  try {
    return await chrome.debugger.sendCommand(sessionId ? { tabId, sessionId } : { tabId }, method, params || {});
  } finally {
    inflight.set(tabId, (inflight.get(tabId) || 1) - 1);
    lastUse.set(tabId, Date.now());
  }
}
// A few debugger events the core needs: the file chooser a page opens, and frames that get their own session (for uploads).
const FORWARD = new Set(["Page.fileChooserOpened", "Target.attachedToTarget", "Target.detachedFromTarget", "Fetch.requestPaused"]);
const dev = (m) => ws?.readyState === 1 && ws.send(JSON.stringify({ type: "dev-event", ...m }));
const net = new NetWatch();
const argText = (a) => (a.value !== undefined ? (typeof a.value === "string" ? a.value : JSON.stringify(a.value)) : a.description || a.type);
chrome.debugger.onEvent.addListener((src, method, p) => {
  const tabId = src.tabId;
  if (src.sessionId) { /* frames get their own session: only the main page is logged */ }
  else if (method === "Runtime.consoleAPICalled") dev({ tabId, k: "console", level: p.type === "warning" ? "warn" : p.type, text: (p.args || []).map(argText).join(" ") });
  else if (method === "Runtime.exceptionThrown") dev({ tabId, k: "console", level: "error", text: p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "exception" });
  else if (method === "Log.entryAdded") dev({ tabId, k: "console", level: p.entry.level === "warning" ? "warn" : p.entry.level, text: p.entry.text + (p.entry.url ? ` (${p.entry.url})` : "") });
  else if (net.onEvent(tabId, method, p, dev, (requestId) => chrome.debugger.sendCommand({ tabId }, "Network.getResponseBody", { requestId }))) { /* requests, answers and the bodies of data requests: see netbody.js */ }
  else if (method === "Page.frameNavigated" && !p.frame.parentId) dev({ tabId, k: "nav" });
  if (!FORWARD.has(method) || ws?.readyState !== 1) return;
  ws.send(JSON.stringify({ type: "cdp-event", tabId: src.tabId, sessionId: src.sessionId, method, params: p }));
});
chrome.notifications?.onClicked.addListener((id) => { chrome.notifications.clear(id); chrome.windows.getCurrent().then((w) => chrome.sidePanel.open({ windowId: w.id })).catch(() => {}); });
chrome.debugger.onDetach.addListener((src) => { attached.delete(src.tabId); net.forget(src.tabId); });
chrome.tabs.onRemoved.addListener((id) => { attached.delete(id); net.forget(id); });

// Raised when the extension gains something the core relies on (the core's ext-version.js knows the range it works with).
const PROTOCOL = 1;
const methods = {
  // What the core shows on its Setup page.
  async "ext.info"() {
    const mf = chrome.runtime.getManifest();
    return { version: mf.version, protocol: PROTOCOL, permissions: mf.permissions, userAgent: navigator.userAgent, methods: Object.keys(methods), attached: attached.size, silentBar: false };
  },
  async "debug.release"({ tabId }) { await release(tabId ?? null); return { ok: true }; },
  async "cdp"({ tabId, method, params, sessionId }) {
    return cdp(tabId, method, params, sessionId);
  },
  async "tabs.get"({ tabId }) {
    await requireAllowed(tabId);
    const t = await chrome.tabs.get(tabId);
    return { id: t.id, url: t.url, title: t.title, status: t.status };
  },
  async "tabs.close"({ tabId }) {
    await requireAllowed(tabId);
    await chrome.tabs.remove(tabId);
    return { ok: true };
  },
  async "tabs.list"() {
    const ok = await allowed();
    return (await chrome.tabs.query({})).map((t) => ({
      id: t.id, title: t.title, url: t.url, active: t.active, allowed: ok.has(t.id),
    }));
  },
  // Stop controlling a tab: it is no longer allowed, the debugger lets go and the group marker goes.
  // The core says when a task starts and ends, and which state it is in, so the page border and bar match.
  async "overlay.run"({ on, outcome }) {
    runActive = !!on;
    runState = "working"; runText = "";
    if (!on) { for (const id of usedInRun) { overlay(id, "done", { outcome: outcome || "done", text: "" }); mark(id, false); } usedInRun.clear(); }
    return { ok: true };
  },
  async "overlay.state"({ state, text }) {
    if (!runActive) return { ok: true };
    runState = ["working", "paused", "waiting"].includes(state) ? state : "working"; runText = String(text || "").slice(0, 200);
    for (const id of usedInRun) overlay(id, runState);
    return { ok: true };
  },
  async "tabs.release"({ tabId }) {
    const s = await allowed();
    s.delete(tabId);
    await chrome.storage.session.set({ allowedTabs: [...s] });
    await release(tabId);
    await mark(tabId, false);
    return { ok: true };
  },
  async "tabs.allow"({ tabId }) {
    await allow(tabId);
    return { ok: true };
  },
  // The tab the user is looking at when they send a task. Allowed automatically, unless it is a browser page.
  async "tabs.useActive"() {
    const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!t || !/^https?:\/\//i.test(t.url || "")) return { tabId: null };
    await allow(t.id);
    return { tabId: t.id, url: t.url, title: t.title };
  },
  // A tab already open on the site the Copilot was asked to go to: it works there instead of opening the site again. Web pages only.
  async "tabs.adopt"({ tabId }) {
    const t = await chrome.tabs.get(tabId);
    if (!/^https?:\/\//i.test(t.url || "")) throw new Error("only a web page can be used");
    await allow(tabId);
    return { tabId, url: t.url, title: t.title };
  },
  async "tabs.open"({ url }) {
    // Open blank, attach the debugger, then go to the address, so the first load is logged too.
    const tab = await chrome.tabs.create({ url: "about:blank", active: false });
    await allow(tab.id);
    await cdp(tab.id, "Page.enable");
    await chrome.tabs.update(tab.id, { url });
    await waitLoaded(tab.id);
    return { tabId: tab.id };
  },
  // Bring a tab to the front (and its window), for when the user has to do something there.
  async "tabs.focus"({ tabId }) {
    await requireAllowed(tabId);
    const t = await chrome.tabs.update(tabId, { active: true });
    if (t && t.windowId != null) await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
    return { ok: true };
  },
  async "tabs.navigate"({ tabId, url }) {
    await requireAllowed(tabId);
    await chrome.tabs.update(tabId, { url });
    await waitLoaded(tabId);
    return { ok: true };
  },
  // Read a page in a tab nobody sees: for watchers. The tab is closed again. Not allowed to the agent, and no debugger is attached.
  async "page.readBackground"({ url, selector }) {
    if (!/^https?:\/\//i.test(url || "")) throw new Error("only web pages can be read");
    const tab = await chrome.tabs.create({ url, active: false });
    try {
      await waitLoaded(tab.id, 30000);
      const r = await run(tab.id, (sel) => new Promise((done) => {
        const end = Date.now() + 10000;
        const look = () => { const el = sel ? document.querySelector(sel) : document.body; const t = el && (el.innerText || el.textContent || "").trim(); if (t || Date.now() > end) done(el ? t || "" : null); else setTimeout(look, 500); };
        look();
      }), [selector || ""]);
      return { text: r };
    } finally { chrome.tabs.remove(tab.id).catch(() => {}); }
  },
  // The app asks the chat something (Connect on a service, a wanted flow): the side panel picks it up from storage; opening it may need a click.
  async "chat.ask"({ shown, task }) {
    await chrome.storage.session.set({ ask: { id: Date.now() + Math.random(), shown: String(shown || ""), task: String(task || "") } });
    let opened = false;
    try { const w = await chrome.windows.getLastFocused(); await chrome.sidePanel.open({ windowId: w.id }); opened = true; } catch {}
    if (opened) chrome.action.setBadgeText({ text: "" });
    else { chrome.action.setBadgeText({ text: "1" }); chrome.action.setBadgeBackgroundColor({ color: "#6d4aff" }); }
    return { ok: true, opened };
  },
  async "notify"({ title, message }) {
    await chrome.notifications.create({ type: "basic", iconUrl: "icons/icon-128.png", title: String(title || "Sqiril Copilot").slice(0, 100), message: String(message || "").slice(0, 300) });
    return { ok: true };
  },
  async "page.read"({ tabId }) {
    await requireAllowed(tabId);
    return run(tabId, snapshotInPage);
  },
  async "page.click"({ tabId, index }) {
    await requireAllowed(tabId);
    return run(tabId, clickInPage, [index]);
  },
  async "page.type"({ tabId, index, text, submit }) {
    await requireAllowed(tabId);
    return run(tabId, typeInPage, [index, text, !!submit]);
  },
};

// Two ways to reach the Sqiril app, tried in this order:
//  1. The native-messaging host that comes with the desktop app (Chrome starts it, and only for this extension). It proves the
//     pairing token to the app itself, so nothing needs to be pasted or paired. It then fetches the token the side panel needs (ext:panelToken) over that link.
//  2. A WebSocket on 127.0.0.1 with the pairing token (the old way; used when the host is not installed, e.g. a core run from a terminal).
// NativeLink has the same small surface as a WebSocket (readyState, send(text), close(), onopen/onmessage/onclose) so the rest of the file does not care which it has.
let retryMs = 1000;
let connecting = null;
function connect() {
  if (ws && ws.readyState <= 1) return Promise.resolve();
  return (connecting ||= doConnect().finally(() => { connecting = null; }));
}
async function doConnect() {
  const native = await openNative();
  if (native.link) return attach(native.link, null);
  const { token, port } = await chrome.storage.local.get(["token", "port"]);
  if (!token) { // nothing to fall back to: say why, and keep trying (the app may start later)
    chrome.storage.session.set({ connected: false, lastError: `Could not reach the Sqiril app (${native.error}). Is it running?` });
    setTimeout(connect, retryMs); retryMs = Math.min(retryMs * 2, 10000);
    return;
  }
  if (Number.isInteger(port) && port > 1023) PORT = port;
  attach(new WebSocket(`ws://127.0.0.1:${PORT}/ext?token=${encodeURIComponent(token)}`), native.error);
}
function attach(link, nativeError) {
  ws = link;
  const onOpen = () => {
    retryMs = 1000;
    clearInterval(pingTimer);
    pingTimer = setInterval(() => link.readyState === 1 && link.send(JSON.stringify({ type: "ping" })), 20000);
    chrome.storage.session.set({ connected: true, lastError: "" });
    // The side panel runs inside this extension and reaches the app with a token. Over the native link nothing was ever pasted or
    // paired, so ask the app for it once the link has proved itself, and keep it where the side panel looks.
    if (link instanceof NativeLink) coreRpc("ext:panelToken").then(async (r) => {
      const have = await chrome.storage.local.get(["token", "port"]);
      if (r?.token && (have.token !== r.token || have.port !== r.port)) await chrome.storage.local.set({ token: r.token, port: r.port });
    }).catch(() => {});
  };
  link.onopen = onOpen;
  if (link.readyState === 1) onOpen(); // the native link is already open
  link.onmessage = async (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === "rpc-result") { const w = coreWaiting.get(m.id); if (w) { coreWaiting.delete(m.id); m.error ? w.bad(new Error(m.error)) : w.ok(m.result); } return; }
    if (!m.method) return;
    try {
      const fn = methods[m.method];
      if (!fn) throw new Error(`unknown method ${m.method}`);
      link.send(JSON.stringify({ id: m.id, result: await fn(m.params || {}) }));
    } catch (err) {
      link.send(JSON.stringify({ id: m.id, error: String(err.message || err) }));
    }
  };
  link.onclose = (e) => {
    clearInterval(pingTimer);
    if (ws !== link) return; // a newer link has taken over
    ws = null;
    // Retry quickly with a growing pause (1 s up to 10 s); the 30 s alarm below stays as the backstop. A wrong token is not retried.
    if (e.code !== 4001) { setTimeout(connect, retryMs); retryMs = Math.min(retryMs * 2, 10000); }
    chrome.storage.session.set({
      connected: false,
      lastError: e.code === 4001 ? "The token does not match the Sqiril app. Copy it again from the control panel."
        : `Could not reach the Sqiril app (${nativeError || "not installed"} / 127.0.0.1:${PORT}). Is it running?`,
    });
  };
  link.onerror = () => {};
}

chrome.alarms.create("reconnect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
// Older versions left tabs in the "Sqiril" group for good. When the extension starts or is reloaded, no task is running, so empty the group.
const clearMarks = async () => {
  try {
    for (const g of await chrome.tabGroups.query({ title: "Sqiril" })) {
      const tabs = await chrome.tabs.query({ groupId: g.id });
      if (tabs.length) await chrome.tabs.ungroup(tabs.map((t) => t.id));
    }
  } catch { /* a window without groups */ }
};
chrome.runtime.onStartup.addListener(clearMarks);
chrome.runtime.onInstalled.addListener(clearMarks);
chrome.runtime.onInstalled.addListener(connect);
chrome.storage.onChanged.addListener((c, area) => {
  if (area === "local" && (c.token || c.port) && !(ws instanceof NativeLink)) { ws?.close(); connect(); }
});
// Content scripts only reach pages loaded after the extension, but the setup guide is usually already open when it is
// loaded: put the pairing script (pair.js) into open control panel tabs so they pair without a reload.
chrome.runtime.onInstalled.addListener(async () => {
  for (const t of await chrome.tabs.query({ url: "http://127.0.0.1/*" }).catch(() => [])) {
    chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["pair.js"] }).catch(() => {});
  }
});
connect();

// ---- Ask the core for something (settings, an answer about selected text...) over the same socket ----
const coreWaiting = new Map();
let coreSeq = 0;
// Chrome puts this worker to sleep when idle; a message wakes it, but the socket to the core takes a moment to come back.
async function coreReady() {
  if (ws?.readyState === 1) return;
  connect();
  for (let i = 0; i < 20 && ws?.readyState !== 1; i++) await new Promise((r) => setTimeout(r, 200));
}
async function coreRpc(ch, ...args) {
  await coreReady();
  return new Promise((ok, bad) => {
    if (ws?.readyState !== 1) return bad(new Error("Sqiril is not running. Start it with: sqiril-copilot start"));
    const id = ++coreSeq;
    const t = setTimeout(() => { coreWaiting.delete(id); bad(new Error("The Sqiril app did not answer")); }, 120000);
    coreWaiting.set(id, { ok: (v) => { clearTimeout(t); ok(v); }, bad: (e) => { clearTimeout(t); bad(e); } });
    ws.send(JSON.stringify({ type: "rpc", id, ch, args }));
  });
}

// ---- Selected text, links and images: a question for the chat in the side panel ----
const LANGS = ["English", "Hindi", "Telugu", "Tamil", "Spanish", "French", "German", "Japanese", "Chinese", "Arabic"];
const clip = (t, n = 60) => (t.length > n ? t.slice(0, n) + "…" : t);
const TASKS = {
  ask: (sel, p) => [`About: “${clip(sel)}”`, `I selected this on the page "${p.title}" (${p.url}). Answer my question about it, or if I did not ask one, explain it briefly:\n\n"${sel}"`],
  explain: (sel) => [`Explain: “${clip(sel)}”`, `Explain this text from the current page simply, with any background needed to understand it:\n\n"${sel}"`],
  summarize: (sel) => [`Summarize: “${clip(sel)}”`, `Summarize this text from the current page in a few short bullet points:\n\n"${sel}"`],
  define: (sel, p) => [`Define: “${clip(sel)}”`, `Define "${sel}" as used on this page (${p.title}). Give the meaning in one or two lines, then one example.`],
  translate: (sel, p, x) => [`Translate to ${x || "English"}: “${clip(sel)}”`, `Translate this text to ${x || "English"} (reply with just the translation):\n\n"${sel}"`],
  factcheck: (sel, p) => [`Fact-check: “${clip(sel)}”`, `Fact-check this claim from ${p.url}. Say what is right, what is wrong or unclear, and how sure you are:\n\n"${sel}"`],
};
/** Put a question in the chat and open the side panel. Opening needs a recent click: if Chrome refuses, the badge says so. */
async function askChat(shown, task, tabId) {
  const opening = chrome.sidePanel.open({ tabId }); // first: it needs the click that started this
  await chrome.storage.session.set({ ask: { id: Date.now() + Math.random(), shown, task } });
  try { await opening; chrome.action.setBadgeText({ text: "" }); return true; }
  catch { chrome.action.setBadgeText({ text: "1" }); chrome.action.setBadgeBackgroundColor({ color: "#6d4aff" }); return false; }
}
// The page bar's buttons and its hello after a page load. Only a page of a tab the Copilot is working in is answered.
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m?.type === "overlay-hello") { reply(runActive && usedInRun.has(sender.tab?.id) ? { state: runState, text: runText } : {}); return; }
  if (m?.type !== "overlay-act") return;
  const id = sender.tab?.id;
  if (!runActive || !usedInRun.has(id)) return reply({ ok: false });
  if (m.act === "chat") { chrome.sidePanel.open({ tabId: id }).then(() => reply({ ok: true }), () => { chrome.action.setBadgeText({ text: "1" }); chrome.action.setBadgeBackgroundColor({ color: "#fc6a2d" }); reply({ ok: false }); }); return true; }
  const call = m.act === "resume" ? coreRpc("agent:resume") : m.act === "pause" || m.act === "takeover" ? coreRpc("agent:pause", m.act === "takeover") : null;
  if (!call) return reply({ ok: false });
  call.then(() => reply({ ok: true }), () => reply({ ok: false }));
  return true;
});
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m?.type !== "sel") return;
  const p = m.page || {}, tabId = sender.tab?.id;
  (async () => {
    const [a0, a1, a2] = m.args || [];
    if (m.ch === "sel:enabled") return (await coreRpc("settings:get")).selectionBar !== false;
    if (m.ch === "sel:answer") return coreRpc("sel:answer", { ...a0, title: p.title, url: p.url });
    if (m.ch === "sel:off") { await coreRpc("settings:set", { selectionBar: false }); return null; }
    if (m.ch === "sel:act") {
      const act = a0, text = String(a1 || "").trim();
      if (!text) return null;
      if (TASKS[act]) { const [shown, task] = TASKS[act](text, p, LANGS.includes(a2) ? a2 : ""); const ok = await askChat(shown, task, tabId); return ok ? null : { toast: "Click the Sqiril icon to open the chat" }; }
      if (act === "search") { const url = await coreRpc("sel:searchUrl", text); chrome.tabs.create({ url }); return null; }
      if (act === "brain") { const r = await coreRpc("sel:brain", { text, title: p.title, url: p.url }); return { toast: r.ok ? "Saved to Brain" : "Could not save: " + r.error }; }
    }
    return null;
  })().then(reply, (e) => reply({ ok: false, error: String(e.message || e) }));
  return true;
});

// ---- The right-click menu ----
const MENU = [
  ["sq-ask", "Ask Sqiril about “%s”", ["selection"]], ["sq-explain", "Explain", ["selection"]], ["sq-summarize", "Summarize", ["selection"]],
  ["sq-translate", "Translate to", ["selection"]], ["sq-factcheck", "Fact-check", ["selection"]], ["sq-brain", "Save selection to Brain", ["selection"]],
  ["sq-link-sum", "Summarize the linked page", ["link"]], ["sq-link-safe", "Is this link safe?", ["link"]],
  ["sq-image", "Ask Sqiril about this image", ["image"]],
  ["sq-page", "Summarize this page", ["page"]], ["sq-page-tr", "Translate this page", ["page"]],
];
function buildMenu() {
  chrome.contextMenus.removeAll(() => {
    for (const [id, title, contexts] of MENU) chrome.contextMenus.create({ id, title: id === "sq-ask" ? title : title, contexts });
    for (const l of LANGS) chrome.contextMenus.create({ id: "sq-tr-" + l, parentId: "sq-translate", title: l, contexts: ["selection"] });
  });
}
chrome.runtime.onInstalled.addListener(buildMenu);
chrome.runtime.onStartup.addListener(buildMenu);
chrome.contextMenus.onClicked.addListener(async (i, tab) => {
  const id = String(i.menuItemId), tabId = tab?.id, send = (act, extra = "") => chrome.tabs.sendMessage(tabId, { type: "page", ch: "sel:inline", data: { act, extra } }).catch(() => {});
  if (id === "sq-ask") return send("ask");
  if (id === "sq-explain") return send("explain");
  if (id === "sq-summarize") return send("summarize");
  if (id === "sq-factcheck") return send("factcheck");
  if (id.startsWith("sq-tr-")) return send("translate", id.slice(6));
  if (id === "sq-brain") { const r = await coreRpc("sel:brain", { text: i.selectionText || "", title: tab?.title, url: tab?.url }).catch((e) => ({ ok: false, error: e.message })); return chrome.tabs.sendMessage(tabId, { type: "page", ch: "page:toast", data: { text: r.ok ? "Saved to Brain" : "Could not save: " + r.error } }).catch(() => {}); }
  if (id === "sq-link-sum") return askChat(`Summarize link: ${clip(i.linkUrl)}`, `Open ${i.linkUrl} in a new tab, read it, and summarize it in a few short bullet points. Then switch back to the page I was on.`, tabId);
  if (id === "sq-link-safe") return askChat(`Check link: ${clip(i.linkUrl)}`, `Without opening it, tell me where this link really goes and whether anything about it looks suspicious (look-alike domain, tracking, shortener, download): ${i.linkUrl}`, tabId);
  if (id === "sq-image") return askChat("About this image", `Look at the image on the current page at ${i.srcUrl} and describe what it shows. Take a screenshot if you need to see it in context.`, tabId);
  if (id === "sq-page") return askChat("What is this page about?", "Summarize the current page in a few short bullet points.", tabId);
  if (id === "sq-page-tr") return askChat("Translate this page", "Translate the current page to English. Read it, then give me the translation.", tabId);
});
