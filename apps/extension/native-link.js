// The link to the Sqiril app through the native-messaging host (apps/desktop/host). Same small surface as a WebSocket
// (readyState, send(text), close(), onopen / onmessage / onclose) so background.js does not care which it has.
export const HOST = "dev.sqiril.copilot";
export class NativeLink {
  constructor(port) {
    this.port = port; this.readyState = 0; this.chunks = new Map(); this.hostError = "";
    port.onMessage.addListener((m) => this.got(m));
    port.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message || "";
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.onclose?.({ code: 1006, reason: this.hostError || reason });
    });
  }
  got(m) {
    if (m?.type === "ready" && this.readyState === 0) { this.readyState = 1; this.onopen?.(); return; }
    if (m?.type === "host-error") { this.hostError = String(m.error || ""); return; }
    const c = m?.sqirilChunk; // the host cuts a message over Chrome's 1 MiB limit into pieces (apps/desktop/native/src/frames.rs)
    if (c) {
      const have = this.chunks.get(c.id) || [];
      have[c.i] = c.d; this.chunks.set(c.id, have);
      if (have.filter((x) => x !== undefined).length === c.n) { this.chunks.delete(c.id); this.onmessage?.({ data: have.join("") }); }
      return;
    }
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  send(text) { this.port.postMessage(JSON.parse(text)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; try { this.port.disconnect(); } catch {} setTimeout(() => this.onclose?.({ code: 1000, reason: "" }), 0); }
}
// Resolves { link } once the host has linked to the app, or { error } (no host installed, the app is not running, ...).
export const openNative = () => new Promise((resolve) => {
  let link;
  try { link = new NativeLink(chrome.runtime.connectNative(HOST)); } catch (e) { return resolve({ error: String(e.message || e) }); }
  const timer = setTimeout(() => { link.onclose = null; link.close(); resolve({ error: "timed out" }); }, 6000);
  link.onopen = () => { clearTimeout(timer); resolve({ link }); };
  link.onclose = (e) => { clearTimeout(timer); resolve({ error: e.reason || "closed" }); };
});

