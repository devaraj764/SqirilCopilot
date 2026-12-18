// Stands in for an Electron WebContents, but drives a real Chrome tab through the extension and Chrome's debugger API.
// This lets the page tools copied from SqirilBrowser (page-tools.js, input.js, upload.js) run unchanged.
// Only the small part of the WebContents surface those files use is here.
import { parseKey } from './key-names.js';

const MOD = { alt: 1, control: 2, meta: 4, shift: 8 };
const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' }, Tab: { key: 'Tab', code: 'Tab', vk: 9 }, Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 }, Delete: { key: 'Delete', code: 'Delete', vk: 46 }, Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  Up: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 }, Down: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 }, Left: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  Right: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 }, Home: { key: 'Home', code: 'Home', vk: 36 }, End: { key: 'End', code: 'End', vk: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', vk: 33 }, PageDown: { key: 'PageDown', code: 'PageDown', vk: 34 }, Insert: { key: 'Insert', code: 'Insert', vk: 45 },
};
for (let i = 1; i <= 12; i++) KEYS['F' + i] = { key: 'F' + i, code: 'F' + i, vk: 111 + i };

// US keyboard: [plain, shifted, Windows virtual-key code, KeyboardEvent.code]
const SYMBOL_KEYS = {};
for (const [a, b, vk, code] of [[';', ':', 186, 'Semicolon'], ['=', '+', 187, 'Equal'], [',', '<', 188, 'Comma'], ['-', '_', 189, 'Minus'], ['.', '>', 190, 'Period'], ['/', '?', 191, 'Slash'],
  ['`', '~', 192, 'Backquote'], ['[', '{', 219, 'BracketLeft'], ['\\', '|', 220, 'Backslash'], [']', '}', 221, 'BracketRight'], ["'", '"', 222, 'Quote'],
  ['1', '!', 49, 'Digit1'], ['2', '@', 50, 'Digit2'], ['3', '#', 51, 'Digit3'], ['4', '$', 52, 'Digit4'], ['5', '%', 53, 'Digit5'], ['6', '^', 54, 'Digit6'], ['7', '&', 55, 'Digit7'], ['8', '*', 56, 'Digit8'], ['9', '(', 57, 'Digit9'], ['0', ')', 48, 'Digit0']]) {
  SYMBOL_KEYS[a] = { vk, code }; SYMBOL_KEYS[b] = { vk, code };
}
export function keyInfo(keyCode) {
  if (KEYS[keyCode]) return KEYS[keyCode];
  if (keyCode === '\r') return KEYS.Enter;
  if (keyCode === '\t') return KEYS.Tab;
  const ch = String(keyCode);
  const up = ch.toUpperCase();
  const letter = /^[a-z]$/i.test(ch), digit = /^[0-9]$/.test(ch);
  // A symbol's own character code is NOT its virtual-key code: '.' is 46 (Delete), '(' is 40 (Down arrow), '!' is 33 (Page Up). Typed that way they moved the caret or deleted text instead of writing.
  // So a symbol gets the code of the US-keyboard key that makes it (shifted ones share the key with their plain partner).
  const symbol = SYMBOL_KEYS[ch];
  return { key: ch, code: letter ? 'Key' + up : digit ? 'Digit' + ch : symbol?.code || '', vk: letter || digit ? up.charCodeAt(0) : symbol ? symbol.vk : ch === ' ' ? 32 : 0, text: ch };
}
const bits = (mods = []) => mods.reduce((n, m) => n | (MOD[m] || 0), 0);

/** A PNG the way Electron's NativeImage is used by tools.js. */
function image(b64) {
  const buf = Buffer.from(b64 || '', 'base64');
  const size = buf.length > 24 ? { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) } : { width: 0, height: 0 };
  return { isEmpty: () => buf.length < 100, toPNG: () => buf, getSize: () => size };
}

export class ChromeWc {
  constructor(ext, tabId) {
    this.ext = ext; this.tabId = tabId; const self = this;
    this.state = { url: '', title: '', loading: false };
    this.q = Promise.resolve(); // input events are sent in order
    this.listeners = new Map();
    this.session = { fetch: (url, opts) => fetch(url, opts) };
    this.navigationHistory = { canGoBack: () => this.canBack, goBack: () => this.cmd('Page.getNavigationHistory').then((h) => h.currentIndex > 0 && this.cmd('Page.navigateToHistoryEntry', { entryId: h.entries[h.currentIndex - 1].id })) };
    this.canBack = true;
    // Like Electron: the main frame is the first of its own subtree. Frames inside the page are filled in by refreshFrames().
    const main = { get url() { return self.state.url; }, executeJavaScript: (c) => self.executeJavaScript(c), framesInSubtree: [] };
    main.framesInSubtree.push(main);
    this.frameWorlds = new Map(); // frame id -> isolated world, reused between scripts
    this.oopifs = new Map(); // debugger session -> address, for frames that run in their own process
    this.mainFrame = main;
    // What the upload code expects of Electron's debugger. The extension already holds the debugger session for this tab.
    this.debugger = {
      isAttached: () => true, attach() {}, detach() {},
      sendCommand: (method, params = {}, sessionId) => this.cmd(method, params, sessionId),
      on: (ev, fn) => { const h = (...a) => fn(null, ...a); (fn.__h = h); this.on('cdp', h); },
      removeListener: (ev, fn) => { if (fn.__h) this.removeListener('cdp', fn.__h); },
    };
  }
  cmd(method, params = {}, sessionId) { return this.ext.call('cdp', { tabId: this.tabId, method, params, ...(sessionId ? { sessionId } : {}) }); }
  /** Refresh the cached address, title and loading flag (the page tools read them synchronously). */
  async refresh() {
    const t = await this.ext.call('tabs.get', { tabId: this.tabId });
    this.state = { url: t.url || '', title: t.title || '', loading: t.status === 'loading' };
    await this.refreshFrames().catch(() => {});
    return this.state;
  }
  /** List the frames inside the page (embedded sign-in, payment and form widgets) so snapshots can number their elements. */
  async refreshFrames() {
    if (!this.autoAttach) {
      // Frames from another site live in their own process and get a debugger session of their own: the extension reports them as they attach.
      this.autoAttach = true;
      this.on('cdp', (method, params, sid) => {
        if (sid) return;
        if (method === 'Target.attachedToTarget' && params.targetInfo?.type === 'iframe') this.oopifs.set(params.sessionId, params.targetInfo.url);
        if (method === 'Target.detachedFromTarget') this.oopifs.delete(params.sessionId);
      });
      await this.cmd('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }).catch(() => {});
      await new Promise((r) => setTimeout(r, 200));
    }
    const { frameTree } = await this.cmd('Page.getFrameTree');
    const out = [];
    const walk = (n) => { for (const c of n.childFrames || []) { out.push(c.frame); walk(c); } };
    walk(frameTree);
    const frames = out.filter((f) => /^https?:|^about:srcdoc/.test(f.url || '')).map((f) => ({ url: f.url, executeJavaScript: (code) => this.inFrameWorld(f, code) }));
    for (const [sid, url] of this.oopifs) frames.push({ url, executeJavaScript: (code) => this.evalIn(code, undefined, sid) });
    this.mainFrame.framesInSubtree.length = 0;
    this.mainFrame.framesInSubtree.push(this.mainFrame, ...frames);
    for (const id of [...this.frameWorlds.keys()]) if (!out.some((f) => f.id === id)) this.frameWorlds.delete(id);
  }
  async evalIn(code, contextId, sessionId) {
    await this.q;
    const r = await this.cmd('Runtime.evaluate', { expression: String(code), awaitPromise: true, returnByValue: true, userGesture: true, ...(contextId ? { contextId } : {}) }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'script failed');
    return r.result?.value;
  }
  /** Run a script in a frame of this page (an isolated world: the page's own DOM, not its script variables). */
  async inFrameWorld(f, code) {
    let ctx = this.frameWorlds.get(f.id);
    if (!ctx) this.frameWorlds.set(f.id, (ctx = (await this.cmd('Page.createIsolatedWorld', { frameId: f.id, worldName: 'sqiril' })).executionContextId));
    try { return await this.evalIn(code, ctx); } catch (e) { this.frameWorlds.delete(f.id); throw e; }
  }
  /** Only the address, title and loading flag (cheap: the tests poll it). */
  async refreshState() {
    const t = await this.ext.call('tabs.get', { tabId: this.tabId });
    this.state = { url: t.url || '', title: t.title || '', loading: t.status === 'loading' };
    return this.state;
  }
  async reload(ignoreCache = false) { await this.q; await this.cmd('Page.reload', { ignoreCache }); this.state.loading = true; }
  /** A script in a world of its own on the main frame: the page's scripts never see it (used for the accessibility check). */
  async executeIsolated(code) {
    await this.q;
    const { frameTree } = await this.cmd('Page.getFrameTree');
    const { executionContextId } = await this.cmd('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'sqiril-axe' });
    return this.evalIn(code, executionContextId);
  }
  getURL() { return this.state.url; }
  getTitle() { return this.state.title; }
  isLoading() { return this.state.loading; }
  getZoomFactor() { return 1; }
  isDestroyed() { return false; }
  focus() {}
  setAudioMuted() {}
  on(ev, fn) { (this.listeners.get(ev) || this.listeners.set(ev, new Set()).get(ev)).add(fn); }
  removeListener(ev, fn) { this.listeners.get(ev)?.delete(fn); }
  emit(ev, ...a) { this.listeners.get(ev)?.forEach((f) => f(...a)); }

  async executeJavaScript(code) {
    await this.q;
    const r = await this.cmd('Runtime.evaluate', { expression: String(code), awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'script failed');
    return r.result?.value;
  }
  async loadURL(url) {
    await this.q;
    const r = await this.cmd('Page.navigate', { url });
    if (r.errorText) throw new Error(`${r.errorText} (${url})`);
    this.state.loading = true; this.state.url = url;
  }
  async capturePage(rect) {
    await this.q;
    const p = { format: 'png' };
    if (rect) p.clip = { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 };
    return image((await this.cmd('Page.captureScreenshot', p)).data);
  }
  insertText(text) { this.q = this.q.then(() => this.cmd('Input.insertText', { text })); }

  /** Electron's sendInputEvent, mapped to Chrome's Input domain. Queued so events keep their order. */
  sendInputEvent(e) {
    const modifiers = bits(e.modifiers);
    let call;
    if (e.type === 'mouseMove') call = ['Input.dispatchMouseEvent', { type: 'mouseMoved', x: e.x, y: e.y, modifiers }];
    else if (e.type === 'mouseDown' || e.type === 'mouseUp') call = ['Input.dispatchMouseEvent', { type: e.type === 'mouseDown' ? 'mousePressed' : 'mouseReleased', x: e.x, y: e.y, button: e.button || 'left', clickCount: e.clickCount || 1, modifiers }];
    else if (e.type === 'mouseWheel') call = ['Input.dispatchMouseEvent', { type: 'mouseWheel', x: e.x, y: e.y, deltaX: e.deltaX || 0, deltaY: e.deltaY || 0, modifiers }];
    else if (e.type === 'keyDown' || e.type === 'keyUp' || e.type === 'char') {
      const k = keyInfo(e.keyCode);
      const typed = !(modifiers & (MOD.control | MOD.meta)) && k.text;
      const text = typed ? (modifiers & MOD.shift && /^[a-z]$/.test(k.text) ? k.text.toUpperCase() : k.text) : undefined;
      if (e.type === 'char') { if (text) call = ['Input.dispatchKeyEvent', { type: 'char', text, key: k.key, modifiers }]; }
      else call = ['Input.dispatchKeyEvent', { type: e.type === 'keyDown' ? 'rawKeyDown' : 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers }];
    } else return;
    if (call) this.q = this.q.then(() => this.cmd(call[0], call[1])).catch(() => {});
  }
}

/** The tab list and tab actions the page tools expect, backed by the extension. One tab is "current" for the agent. */
export class ChromeBrowser {
  constructor(ext) {
    this.ext = ext;
    this.tabs = []; // allowed tabs: { id, title, url }
    this.others = []; // every other web tab in Chrome: { id, title, url, active }, to find a site that is already open
    this.current = null; // tab id
    this.wcs = new Map();
  }
  isPrivate() { return false; }
  isInternal() { return false; }
  isBlank() { return !this.current; }
  background() { return false; }
  front() {}
  wc() {
    if (this.current == null) throw new Error('No tab is open for Sqiril yet. Use navigate or new_tab to open a page, or allow a tab in the side panel.');
    let wc = this.wcs.get(this.current);
    if (!wc) this.wcs.set(this.current, (wc = new ChromeWc(this.ext, this.current)));
    return wc;
  }
  /** Re-read the allowed tabs. Called before every snapshot so listTabs() can stay synchronous. */
  async sync() {
    const all = await this.ext.call('tabs.list');
    this.tabs = all.filter((t) => t.allowed);
    this.others = all.filter((t) => !t.allowed && /^https?:\/\//i.test(t.url || ''));
    if (this.current != null && !this.tabs.some((t) => t.id === this.current)) this.current = this.tabs[0]?.id ?? null;
    if (this.current == null && this.tabs.length) this.current = (this.tabs.find((t) => t.active) || this.tabs[0]).id;
    if (this.current != null) await this.wc().refresh().catch(() => {});
  }
  listTabs() { return this.tabs.map((t) => ({ title: t.title, url: t.url, active: t.id === this.current })); }
  /**
   * Use a tab the person already has open (not yet the Copilot's) whose address passes `match`: the one they look at first, else the
   * most recent. It joins the Copilot's tabs and becomes the current one. Returns its index in listTabs(), or -1 when none matches.
   */
  async adoptOpen(match) {
    const t = [...this.others].sort((a, b) => Number(!!b.active) - Number(!!a.active)).find((x) => match(x.url));
    if (!t) return -1;
    try { await this.ext.call('tabs.adopt', { tabId: t.id }); } catch { return -1; } // an older extension, or the tab just closed
    await this.sync();
    const at = this.tabs.findIndex((x) => x.id === t.id);
    if (at >= 0 && (await this.switchTab(at))) return at;
    return -1;
  }
  async newTab(url) {
    const r = await this.ext.call('tabs.open', { url: url || 'about:blank' });
    this.current = r.tabId;
    await this.focusTab();
    await this.sync();
    return true;
  }
  /** Show the tab the Copilot is working in, because the user has to look at it or act on it. */
  async focusTab() { if (this.current != null) await this.ext.call('tabs.focus', { tabId: this.current }).catch(() => {}); }
  // The tab the Copilot works in comes to the front: so the user sees it, and because Chrome slows background tabs
  // down (timers held back to once a second or less), which made every step on them wait and some clicks misfire.
  async switchTab(i) { const t = this.tabs[Number(i)]; if (!t) return false; this.current = t.id; await this.focusTab(); return true; }
  // Waits for Chrome to close the tab, then re-reads the list: the snapshot that follows must not find the closed tab (it used to, and the
  // tool then reported an error for a tab that had in fact closed). The first tab left becomes the current one; with none left, hasTab() is false.
  async closeTab(i) {
    const t = this.tabs[Number(i)];
    if (!t) return false;
    await this.ext.call('tabs.close', { tabId: t.id }).catch(() => {});
    this.wcs.delete(t.id);
    if (this.current === t.id) this.current = null;
    await this.sync().catch(() => {});
    return true;
  }
  hasTab() { return this.current != null; }
  async readTabs(max = 2500) {
    await this.sync();
    const out = [];
    for (const t of this.tabs.slice(0, 12)) {
      try { const wc = this.wcs.get(t.id) || new ChromeWc(this.ext, t.id); out.push({ index: this.tabs.indexOf(t), title: t.title, url: t.url, text: String(await wc.executeJavaScript('document.body ? document.body.innerText : ""')).slice(0, max) }); } catch { /* skip */ }
    }
    return out;
  }
}
