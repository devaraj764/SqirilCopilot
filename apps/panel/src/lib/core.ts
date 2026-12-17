// The window talks to the core over one WebSocket. Replaces SqirilBrowser's Electron preload (window.sqiril).
//   core.call(method, params)  -> extension command (tabs.list, page.read ...)
//   core.send(msg)             -> chat and approval messages
//   core.on(fn)                -> everything the core broadcasts (chat events, approvals, status)
// Two homes: the control panel (token and port injected into the page by the core) and the
// extension side panel (token saved by pairing, in chrome.storage.local).
declare const chrome: any
const meta = (n: string) => document.querySelector<HTMLMetaElement>(`meta[name="${n}"]`)?.content ?? ""
const inExtension = location.protocol === "chrome-extension:"
let token = meta("sqiril-token").startsWith("__") ? "" : meta("sqiril-token")
let port = (meta("sqiril-port").startsWith("__") ? "" : meta("sqiril-port")) || (inExtension ? "17871" : location.port)
const portOf = (p: unknown) => (Number.isInteger(p) && (p as number) > 1023 ? String(p) : "17871") // the side panel: the port saved by pairing

const RETRY_MS = 1500, WRONG_TOKEN_RETRY_MS = 30_000

type Msg = { type: string; [k: string]: unknown }
type Listener = (m: Msg) => void

class Core {
  private ws: WebSocket | null = null
  private seq = 0
  private waiting = new Map<number, { ok: (v: unknown) => void; bad: (e: Error) => void }>()
  private listeners = new Set<Listener>()
  private pushes = new Map<string, Set<(d: unknown) => void>>()
  connected = false
  extension = false
  /** The verdict on the loaded Chrome extension's version, sent by the core: ok | update | incompatible | newer. */
  extVersion: { state: string; loaded: string; bundled: string; detail: string } | null = null
  /** Why the last connection attempt failed (for example a wrong pairing token). */
  problem = ""

  constructor() {
    if (inExtension) {
      chrome.storage.local.get(["token", "port"]).then((r: { token?: string; port?: number }) => { token = r.token ?? ""; port = portOf(r.port); this.open() })
      chrome.storage.onChanged.addListener((c: Record<string, { newValue?: unknown }>, area: string) => {
        if (area === "local" && (c.token || c.port)) {
          if (c.token) token = (c.token.newValue as string) ?? ""
          if (c.port) port = portOf(c.port.newValue)
          if (this.ws && this.ws.readyState <= 1) this.ws.close() // its onclose reconnects with the new token
          else this.open()
        }
      })
    } else this.open()
  }
  get hasToken() { return !!token }

  private open() {
    if (!token) { this.emit({ type: "core", connected: false }); return }
    if (this.ws && this.ws.readyState <= 1) return // already connecting or open
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ui?token=${encodeURIComponent(token)}`)
    this.ws = ws
    ws.onopen = () => { this.connected = true; this.problem = ""; for (const t of this.outbox.splice(0)) ws.send(t); this.emit({ type: "core", connected: true }) }
    ws.onclose = (e) => {
      // A wrong token cannot fix itself by asking again every 1.5 s (that only fills the core's log), so wait much longer. The control panel's
      // token is fixed into the page it was served in: after the core restarts with a new one, the page must be opened again from the app.
      const wrong = e.code === 4001
      if (wrong) this.problem = inExtension ? "The pairing token does not match the Sqiril app. Press Pair this Chrome on the control panel." : "Sqiril restarted with a new key. Open the control panel again from the app, or run sqiril-copilot."
      this.connected = false; this.extension = false; this.extVersion = null
      this.emit({ type: "core", connected: false })
      this.waiting.forEach((w) => w.bad(new Error("core disconnected"))); this.waiting.clear(); this.outbox = []
      const again = () => this.open()
      setTimeout(() => {
        if (wrong && inExtension) chrome.storage.local.get(["token", "port"]).then((r: { token?: string; port?: number }) => { token = r.token ?? token; port = portOf(r.port); again() }).catch(again) // pairing may have saved a new one
        else again()
      }, wrong ? WRONG_TOKEN_RETRY_MS : RETRY_MS)
    }
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data) as Msg
      if (m.type === "status") { this.extension = !!m.extension; this.extVersion = (m.extVersion as typeof this.extVersion) ?? null }
      if (m.type === "rpc-result") {
        const w = this.waiting.get(m.id as number)
        if (!w) return
        this.waiting.delete(m.id as number)
        m.error ? w.bad(new Error(String(m.error))) : w.ok(m.result)
        return
      }
      if (m.type === "push") { this.pushes.get(m.ch as string)?.forEach((cb) => cb(m.data)); return }
      if (m.type === "result") {
        const w = this.waiting.get(m.id as number)
        if (!w) return
        this.waiting.delete(m.id as number)
        m.error ? w.bad(new Error(String(m.error))) : w.ok(m.result)
        return
      }
      this.emit(m)
    }
  }
  private emit(m: Msg) { this.listeners.forEach((l) => l(m)) }
  on(fn: Listener) { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  /** Messages sent before the socket is open wait here and go out as soon as it opens. */
  private outbox: string[] = []
  send(m: Msg) {
    const text = JSON.stringify(m)
    if (this.ws?.readyState === 1) this.ws.send(text)
    else if (this.outbox.length < 200) this.outbox.push(text)
  }
  /** A SqirilBrowser-style IPC call: same channel names as its main process. */
  rpc(ch: string, args: unknown[], wantReply: boolean): Promise<unknown> {
    if (!wantReply) { this.send({ type: "rpc", ch, args }); return Promise.resolve() }
    return new Promise((ok, bad) => {
      const id = ++this.seq
      this.waiting.set(id, { ok, bad })
      this.send({ type: "rpc", id, ch, args })
    })
  }
  /** Subscribe to something the core pushes (agent:event, settings ...). Returns an unsubscribe function. */
  push(ch: string, cb: (d: unknown) => void) {
    const set = this.pushes.get(ch) ?? this.pushes.set(ch, new Set()).get(ch)!
    set.add(cb)
    return () => { set.delete(cb) }
  }
  unpush(ch: string, cb: (d: unknown) => void) { this.pushes.get(ch)?.delete(cb) }
  call<T = unknown>(method: string, params: object = {}): Promise<T> {
    return new Promise((ok, bad) => {
      const id = ++this.seq
      this.waiting.set(id, { ok: ok as (v: unknown) => void, bad })
      this.send({ type: "cmd", id, method, params })
    })
  }
}
export const core = new Core()
