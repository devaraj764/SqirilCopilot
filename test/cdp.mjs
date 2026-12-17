// A real headless Chromium for tests, driven over the debugging pipe: no extension, no core, no network beyond a local server.
// launch() -> { wc, navigate(url), screenshot(file, {width, height}), close() }. wc.executeJavaScript(src) is what the page tools expect: the expression is evaluated in the page and awaited.
import { spawn } from "node:child_process"
import { ChromeWc } from "../packages/core/lib/browser/chrome-wc.js"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export const chromePath = () => [process.env.SQIRIL_TEST_CHROME, path.join(os.homedir(), ".cache/ms-playwright/chromium-1200/chrome-linux64/chrome")].find((p) => p && fs.existsSync(p))

export async function launch() {
  const chrome = chromePath(); if (!chrome) throw new Error("no Chromium found")
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cdp-"))
  const proc = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", "--remote-debugging-pipe", `--user-data-dir=${path.join(dir, "profile")}`, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] })
  const to = proc.stdio[3], from = proc.stdio[4]
  let id = 0, buf = ""
  const pending = new Map(), listeners = new Set()
  from.on("data", (d) => {
    buf += d.toString("utf8"); let i
    while ((i = buf.indexOf("\0")) >= 0) {
      const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1)
      if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result) }
      else for (const l of listeners) l(m)
    }
  })
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); to.write(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0") })
  const { targetId } = await send("Target.createTarget", { url: "about:blank" })
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true })
  await send("Page.enable", {}, sessionId)
  const wc = {
    executeJavaScript: async (src) => {
      const r = await send("Runtime.evaluate", { expression: src, awaitPromise: true, returnByValue: true }, sessionId)
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
      return r.result.value
    },
  }
  // Real mouse and key events, through the same mapping the extension path uses (ChromeWc.sendInputEvent), so tests of the real-input steps exercise that code.
  const ctx = { q: Promise.resolve(), cmd: (m, p) => send(m, p, sessionId) }
  wc.sendInputEvent = (e) => ChromeWc.prototype.sendInputEvent.call(ctx, e)
  wc.insertText = (text) => ChromeWc.prototype.insertText.call(ctx, text)
  wc.flush = () => ctx.q
  const navigate = async (url) => {
    const loaded = new Promise((resolve) => { const l = (m) => { if (m.method === "Page.loadEventFired" && m.sessionId === sessionId) { listeners.delete(l); resolve() } }; listeners.add(l) })
    await send("Page.navigate", { url }, sessionId); await loaded
  }
  const close = () => { try { proc.kill("SIGKILL") } catch { /* gone */ } fs.rmSync(dir, { recursive: true, force: true }) }
  const screenshot = async (file, { width = 1100, height = 900 } = {}) => {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, sessionId)
    const r = await send("Page.captureScreenshot", { format: "png" }, sessionId); fs.writeFileSync(file, Buffer.from(r.data, "base64"))
  }
  return { wc, navigate, screenshot, close }
}
