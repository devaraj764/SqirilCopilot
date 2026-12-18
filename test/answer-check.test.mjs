// Step 3 of the task flow: an action says what it did to the page, and an answer that claims "done" after acting is checked against
// the page before it is shown, where that pays (a plan said what done looks like, or the last action did not do what was expected).
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"

process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-check-"))
const settings = await import("../packages/core/lib/base/settings.js")
const { createRunner, wantsCheck, checkPrompt } = await import("../packages/core/agent-run.js")
const { outcomeOf, runTool, clearNotes, taskFacts } = await import("../packages/core/lib/agent/tools.js")

test("outcomeOf: same page, moved, changed, and whether what was expected is on the page", () => {
  assert.equal(outcomeOf({ before: "a", after: "a", urlBefore: "u", urlAfter: "u" }).kind, "same")
  assert.match(outcomeOf({ before: "a", after: "a" }).line, /exactly the same/)
  assert.equal(outcomeOf({ before: "a", after: "b", urlBefore: "u", urlAfter: "u" }).kind, "changed")
  const moved = outcomeOf({ before: "a", after: "a", urlBefore: "https://x.test/a", urlAfter: "https://x.test/b" })
  assert.equal(moved.kind, "moved"); assert.match(moved.line, /moved to https:\/\/x\.test\/b/)
  assert.equal(outcomeOf({ before: "a", after: "Message SENT ok", expect: "message sent" }).met, true)
  assert.equal(outcomeOf({ before: "a", after: "b", expect: "Dialog title" }).met, false)
  assert.equal(outcomeOf({ before: "a", after: "b" }).met, null)
})

test("wantsCheck only where it pays: after acting, with a stated done, or when the last action went wrong", () => {
  assert.equal(wantsCheck({ acted: false, doneWhen: "x", lastOutcome: "bad" }), false)
  assert.equal(wantsCheck({ acted: true, doneWhen: "", lastOutcome: "ok" }), false)
  assert.equal(wantsCheck({ acted: true, doneWhen: "the reply shows", lastOutcome: "ok" }), true)
  assert.equal(wantsCheck({ acted: true, doneWhen: "", lastOutcome: "bad" }), true)
  assert.match(checkPrompt({ doneWhen: "the reply shows", lastOutcome: "bad" }), /the reply shows[\s\S]*did not change the page[\s\S]*\[not done\]/)
})

test("the tool layer records that the task acted and what done was", async () => {
  clearNotes()
  assert.deepEqual(taskFacts(), { acted: false, doneWhen: "", lastOutcome: "" })
  const wc = { getURL: () => "https://x.test/", sendInputEvent() {} }
  const page = { wc, browser: { background: () => true }, learnTool() {}, learnPress() {}, snapshot: async () => "page" }
  await runTool("press_key", { key: "x" }, { page, confirm: async () => "Go", emit() {} })
  await runTool("plan", { steps: ["a", "b"], done_when: "the form shows Saved" }, { page, confirm: async () => "Go", emit() {} })
  assert.deepEqual(taskFacts(), { acted: true, doneWhen: "the form shows Saved", lastOutcome: "" })
  clearNotes(); assert.equal(taskFacts().acted, false)
})

// A scripted model API, as in message-flow.test.mjs.
let script = [], bodies = []
const api = http.createServer(async (req, res) => {
  let raw = ""; for await (const c of req) raw += c
  bodies.push(JSON.parse(raw))
  const next = script.shift()
  if (!next) { res.writeHead(500).end("no reply scripted"); return }
  const r = await next(bodies.at(-1))
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { role: "assistant", content: r.final } }] }))
})
await new Promise((ok) => api.listen(0, "127.0.0.1", ok))
await settings.save({ provider: "api", apiUrl: `http://127.0.0.1:${api.address().port}/v1`, apiModel: "scripted", learnFromChats: false })

const events = []
let facts = { acted: true, doneWhen: "the reply shows in the thread", lastOutcome: "ok" }
const runner = createRunner({ callExt: async (m) => (m === "tabs.list" ? [] : null), broadcast: (m) => events.push(m.data), facts: () => facts })
const of = (k) => events.filter((e) => e.kind === k)
const states = () => of("state").map((e) => JSON.parse(e.text).state).filter((s, i, a) => s !== a[i - 1])
const reset = () => { events.length = 0; bodies.length = 0 }

test("an answer that says done is held, checked against the page, and shown once; the check can confirm it", async () => {
  reset()
  script = [async () => ({ final: "Replied to Andrea." }), async (b) => { assert.match(JSON.stringify(b.messages), /check the result on the page itself[\s\S]*the reply shows in the thread/); assert.match(JSON.stringify(b.messages), /Replied to Andrea/); return { final: "Replied to Andrea." } }]
  await runner.run("reply to Andrea", [], "general", { msgId: "c1", noMemory: true })
  assert.deepEqual(of("final").map((e) => e.text), ["Replied to Andrea."], "one answer, not two")
  assert.deepEqual(states(), ["preparing", "verifying", "done"])
})

test("the check can overturn it: the user sees the corrected answer, and the task is not done", async () => {
  reset()
  script = [async () => ({ final: "Sent." }), async () => ({ final: "[not done] The reply is not in the thread; the Send button did nothing." })]
  await runner.run("reply", [], "general", { msgId: "c2", noMemory: true })
  assert.deepEqual(of("final").map((e) => e.text), ["The reply is not in the thread; the Send button did nothing."])
  assert.equal(states().at(-1), "not_done")
})

test("no check when nothing was acted on, or nothing is at stake: the answer is shown at once", async () => {
  reset(); facts = { acted: false, doneWhen: "x", lastOutcome: "bad" }
  script = [async () => ({ final: "Here is the summary." })]
  await runner.run("summarize", [], "general", { msgId: "c3", noMemory: true })
  assert.deepEqual(of("final").map((e) => e.text), ["Here is the summary."])
  assert.equal(bodies.length, 1); assert.ok(!states().includes("verifying"))
})

test.after(() => api.close())
