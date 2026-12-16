// The debugger's Network events, turned into the small messages the core's request log reads (core/lib/browser/netcap.js).
// For a data request (XHR or fetch, answered with text), the response body is fetched the moment the request finishes: Chrome
// forgets it once the debugger lets go of the tab, and the page may have long since moved on when the Copilot asks.
// Plain module with no chrome.* calls, so it is tested in Node.

export const MAX_ENCODED = 1_000_000;  // bytes on the wire: a bigger answer is listed, but its body is not kept
export const MAX_CHARS = 300_000;      // characters of one body sent to the core
const MAX_INFLIGHT = 6;                // body fetches running at once; the rest are skipped, never queued
const TEXTUAL = /^(text\/|application\/(json|xml|javascript|x-ndjson|graphql)|[^;]*\+(json|xml))/i;

/** Is this answer worth keeping the body of? { type, mime, status, size } as the debugger reports them. */
export const wantBody = ({ type, mime, status, size }) =>
  /^(XHR|Fetch)$/i.test(String(type || "")) && status >= 200 && status < 300 && status !== 204 && TEXTUAL.test(String(mime || "")) && !(size > MAX_ENCODED);

export class NetWatch {
  constructor() { this.meta = new Map(); this.busy = 0; }
  /** A tab closed or let go: forget what is being tracked for it. */
  forget(tabId) { for (const k of [...this.meta.keys()]) if (k.startsWith(`${tabId}:`)) this.meta.delete(k); }
  /**
   * Handle one debugger event. send(message) goes to the core; getBody(requestId) resolves { body, base64Encoded }.
   * Returns true when the event was a Network one that was handled.
   */
  onEvent(tabId, method, p, send, getBody) {
    const key = `${tabId}:${p.requestId}`;
    if (method === "Network.requestWillBeSent") {
      this.meta.set(key, { type: p.type });
      if (this.meta.size > 600) this.meta.delete(this.meta.keys().next().value);
      send({ tabId, k: "req", id: p.requestId, method: p.request.method, url: p.request.url, type: p.type });
    } else if (method === "Network.responseReceived") {
      const m = this.meta.get(key) || {};
      m.mime = p.response.mimeType; m.status = p.response.status; m.type = m.type || p.type;
      this.meta.set(key, m);
      send({ tabId, k: "res", id: p.requestId, status: p.response.status, cached: !!p.response.fromDiskCache, mime: p.response.mimeType });
    } else if (method === "Network.loadingFinished") {
      const m = this.meta.get(key); this.meta.delete(key);
      send({ tabId, k: "done", id: p.requestId, size: p.encodedDataLength });
      if (m && wantBody({ ...m, size: p.encodedDataLength }) && this.busy < MAX_INFLIGHT) {
        this.busy++;
        Promise.resolve().then(() => getBody(p.requestId)).then((r) => {
          if (r && !r.base64Encoded && typeof r.body === "string") send({ tabId, k: "body", id: p.requestId, text: r.body.slice(0, MAX_CHARS), truncated: r.body.length > MAX_CHARS });
        }).catch(() => { /* the page moved on, or the debugger let go: the request is listed without its body */ }).finally(() => { this.busy--; });
      }
    } else if (method === "Network.loadingFailed") {
      this.meta.delete(key);
      send({ tabId, k: "fail", id: p.requestId, error: p.errorText, canceled: !!p.canceled });
    } else return false;
    return true;
  }
}
