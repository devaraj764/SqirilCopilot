import test from "node:test"
import assert from "node:assert/strict"
import { wantBody, NetWatch, MAX_CHARS } from "../apps/extension/netbody.js"

test("which answers are worth keeping the body of", () => {
  const ok = { type: "XHR", mime: "application/json", status: 200, size: 5000 }
  assert.equal(wantBody(ok), true)
  assert.equal(wantBody({ ...ok, type: "Fetch", mime: "application/vnd.api+json" }), true)
  assert.equal(wantBody({ ...ok, mime: "text/html" }), true, "server-rendered fragments")
  assert.equal(wantBody({ ...ok, mime: "application/x-ndjson" }), true)
  for (const bad of [{ type: "Image" }, { type: "Document" }, { type: "Script" }, { type: "Stylesheet" }, { mime: "image/png" }, { mime: "application/octet-stream" }, { mime: "application/pdf" }, { mime: "" },
    { status: 204 }, { status: 304 }, { status: 404 }, { status: 500 }, { size: 1_000_001 }]) assert.equal(wantBody({ ...ok, ...bad }), false, JSON.stringify(bad))
  assert.equal(wantBody({ ...ok, size: undefined }), true, "an unknown size is tried")
})

const run = async (events, body = { body: '{"a":1}', base64Encoded: false }) => {
  const sent = [], w = new NetWatch(); let asked = 0
  for (const [method, p] of events) {
    const handled = w.onEvent(7, method, p, (m) => sent.push(m), async () => { asked++; if (body instanceof Error) throw body; return body })
    if (method.startsWith("Network.")) assert.equal(handled, true)
  }
  await new Promise((r) => setTimeout(r, 20))
  return { sent, asked, w }
}
const req = (id, type = "XHR") => ["Network.requestWillBeSent", { requestId: id, type, request: { method: "GET", url: "https://x.test/api/" + id } }]
const res = (id, mime = "application/json", status = 200) => ["Network.responseReceived", { requestId: id, response: { status, mimeType: mime, fromDiskCache: false } }]
const fin = (id, n = 100) => ["Network.loadingFinished", { requestId: id, encodedDataLength: n }]

test("a data request gives req, res, done and then its body, in the shapes the core reads", async () => {
  const { sent, asked } = await run([req("1"), res("1"), fin("1", 7)])
  assert.deepEqual(sent.map((m) => m.k), ["req", "res", "done", "body"])
  assert.deepEqual(sent[0], { tabId: 7, k: "req", id: "1", method: "GET", url: "https://x.test/api/1", type: "XHR" })
  assert.equal(sent[1].mime, "application/json"); assert.equal(sent[2].size, 7); assert.equal(sent[3].text, '{"a":1}'); assert.equal(asked, 1)
})

test("an image, a page, a big answer or a base64 body is listed but its body is never asked for or sent", async () => {
  assert.equal((await run([req("2", "Image"), res("2", "image/png"), fin("2")])).asked, 0)
  assert.equal((await run([req("3", "Document"), res("3", "text/html"), fin("3")])).asked, 0)
  assert.equal((await run([req("4"), res("4"), fin("4", 2_000_000)])).asked, 0)
  const b64 = await run([req("5"), res("5"), fin("5")], { body: "AAAA", base64Encoded: true })
  assert.deepEqual(b64.sent.map((m) => m.k), ["req", "res", "done"], "asked, but a binary body is dropped")
})

test("a failed body fetch (the page moved on) never throws and the request stays listed", async () => {
  const { sent } = await run([req("6"), res("6"), fin("6")], new Error("No resource with given identifier found"))
  assert.deepEqual(sent.map((m) => m.k), ["req", "res", "done"])
})

test("a very long body is cut and says so; a failed or cancelled request is reported", async () => {
  const long = await run([req("7"), res("7"), fin("7")], { body: "x".repeat(MAX_CHARS + 50), base64Encoded: false })
  const b = long.sent.find((m) => m.k === "body"); assert.equal(b.text.length, MAX_CHARS); assert.equal(b.truncated, true)
  const f = await run([req("8"), ["Network.loadingFailed", { requestId: "8", errorText: "net::ERR_FAILED", canceled: false }]])
  assert.deepEqual(f.sent.at(-1), { tabId: 7, k: "fail", id: "8", error: "net::ERR_FAILED", canceled: false })
})

test("only six body fetches run at once; the rest are skipped rather than queued, and a tab's tracking can be forgotten", async () => {
  const w = new NetWatch(), sent = []; let release; const gate = new Promise((r) => { release = r })
  for (let n = 0; n < 10; n++) { w.onEvent(1, ...req("g" + n), (m) => sent.push(m), () => gate); w.onEvent(1, ...res("g" + n), () => {}, () => gate); w.onEvent(1, ...fin("g" + n), (m) => sent.push(m), () => gate) }
  assert.equal(w.busy, 6)
  release({ body: "{}", base64Encoded: false }); await new Promise((r) => setTimeout(r, 20))
  assert.equal(sent.filter((m) => m.k === "body").length, 6); assert.equal(w.busy, 0)
  w.onEvent(2, ...req("z"), () => {}, () => {}); assert.ok([...w.meta.keys()].some((k) => k.startsWith("2:")))
  w.forget(2); assert.ok(![...w.meta.keys()].some((k) => k.startsWith("2:")))
  assert.equal(w.onEvent(1, "Page.frameNavigated", {}, () => {}, () => {}), false, "other events are not handled here")
})
