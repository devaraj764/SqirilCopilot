// Sqiril extension bridge. Connects to the local core and runs commands on allowed tabs.
const PORT = 17871;
let ws = null;
let pingTimer = null;

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

async function allowed() {
  const { allowedTabs = [] } = await chrome.storage.session.get("allowedTabs");
  return new Set(allowedTabs);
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

const methods = {
  async "tabs.list"() {
    const ok = await allowed();
    return (await chrome.tabs.query({})).map((t) => ({
      id: t.id, title: t.title, url: t.url, active: t.active, allowed: ok.has(t.id),
    }));
  },
  async "tabs.allow"({ tabId }) {
    await allow(tabId);
    return { ok: true };
  },
  async "tabs.open"({ url }) {
    const tab = await chrome.tabs.create({ url, active: false });
    await allow(tab.id);
    await waitLoaded(tab.id);
    return { tabId: tab.id };
  },
  async "tabs.navigate"({ tabId, url }) {
    await requireAllowed(tabId);
    await chrome.tabs.update(tabId, { url });
    await waitLoaded(tabId);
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

async function connect() {
  if (ws && ws.readyState <= 1) return;
  const { token } = await chrome.storage.local.get("token");
  if (!token) return;
  ws = new WebSocket(`ws://127.0.0.1:${PORT}/ext?token=${encodeURIComponent(token)}`);
  ws.onopen = () => {
    clearInterval(pingTimer);
    pingTimer = setInterval(() => ws?.readyState === 1 && ws.send(JSON.stringify({ type: "ping" })), 20000);
    chrome.storage.session.set({ connected: true, lastError: "" });
  };
  ws.onmessage = async (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (!m.method) return;
    try {
      const fn = methods[m.method];
      if (!fn) throw new Error(`unknown method ${m.method}`);
      ws.send(JSON.stringify({ id: m.id, result: await fn(m.params || {}) }));
    } catch (err) {
      ws.send(JSON.stringify({ id: m.id, error: String(err.message || err) }));
    }
  };
  ws.onclose = (e) => {
    clearInterval(pingTimer);
    ws = null;
    chrome.storage.session.set({
      connected: false,
      lastError: e.code === 4001 ? "The token does not match the Sqiril app. Copy it again from the control panel."
        : "Could not reach the Sqiril app on 127.0.0.1:" + PORT + ". Is it running (npm start)?",
    });
  };
  ws.onerror = () => {};
}

chrome.alarms.create("reconnect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
chrome.storage.onChanged.addListener((c, area) => {
  if (area === "local" && c.token) { ws?.close(); connect(); }
});
connect();
