// The message flow of a task, end to end through the real runner, tool server and model loop, with a scripted model API in place of the
// AI: every message is tracked (received -> seen -> answered), a message sent after the model's last step becomes a follow-up task, a
// message typed while a question is open answers it, Stop drops unread messages visibly, and the task's state is sent as it changes.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"

process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-msgflow-"))
const settings = await import("../packages/core/lib/base/settings.js")
const { createRunner } = await import("../packages/core/agent-run.js")

// A model API that answers each request with the next scripted reply. A reply is a function of the request body (so a test can act
// while the model "thinks") returning { final } or { tool, args }.
let script = [], bodies = []
const api = http.createServer(async (req, res) => {
  let raw = ""; for await (const c of req) raw += c
  const body = JSON.parse(raw); bodies.push(body)
  const next = script.shift()
  if (!next) { res.writeHead(500).end("no reply scripted"); return }
  let r
  try { r = await next(body) } catch { return } // a reply that never comes (the task is stopped meanwhile)
  const message = r.final ? { role: "assistant", content: r.final } : { role: "assistant", content: "", tool_calls: [{ id: "c" + Math.random(), type: "function", function: { name: r.tool, arguments: JSON.stringify(r.args || {}) } }] }
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message }] }))
})
await new Promise((ok) => api.listen(0, "127.0.0.1", ok))
await settings.save({ provider: "api", apiUrl: `http://127.0.0.1:${api.address().port}/v1`, apiModel: "scripted", learnFromChats: false })

const events = []
const runner = createRunner({ callExt: async (m) => (m === "tabs.list" ? [] : null), broadcast: (m) => events.push(m.data) })
const of = (kind) => events.filter((e) => e.kind === kind)
const msgs = (id) => of("msg").map((e) => JSON.parse(e.text)).filter((m) => m.id === id).map((m) => m.state + (m.how ? `(${m.how})` : ""))
const states = () => of("state").map((e) => JSON.parse(e.text).state)
const until = async (f, ms = 15000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 25)) } }
const reset = () => { events.length = 0; bodies.length = 0 }
const lastPrompt = () => JSON.stringify(bodies[bodies.length - 1].messages)

test("a message sent while the task works is queued, then seen with the next step, and the task's states are sent", async () => {
  reset()
  script = [
    async () => { runner.note("also check the totals", "m2"); return { tool: "list_recordings" } },
    async (b) => { assert.match(JSON.stringify(b.messages), /also check the totals/); return { final: "Done, totals checked." } },
  ]
  await runner.run("summarize the invoices", [], "general", { msgId: "m1", noMemory: true })
  assert.deepEqual(msgs("m1"), ["seen", "answered"])
  assert.deepEqual(msgs("m2"), ["received", "seen"])
  assert.deepEqual(states().filter((s, i, a) => s !== a[i - 1]), ["preparing", "working", "done"])
})

test("a message sent after the model's last step is not lost: it starts a follow-up task at once", async () => {
  reset()
  script = [
    async () => { runner.note("and send it to Andrea", "m4"); return { final: "Here is the summary." } },
    async (b) => { assert.match(JSON.stringify(b.messages), /and send it to Andrea[\s\S]*while you were finishing/); assert.match(JSON.stringify(b.messages), /Here is the summary/); return { final: "Draft for Andrea is ready." } },
  ]
  await runner.run("summarize", [], "general", { msgId: "m3", noMemory: true })
  await until(() => msgs("m4").includes("answered"))
  assert.deepEqual(msgs("m3"), ["seen", "answered"])
  assert.deepEqual(msgs("m4"), ["received", "seen", "answered"])
  assert.equal(of("final").length, 2)
  await until(() => states().filter((s) => s === "done").length === 2)
})

test("a message typed while a question card is open answers that question", async () => {
  reset()
  script = [
    async () => ({ tool: "ask_user", args: { question: "Which colour?", options: ["red", "blue"] } }),
    async (b) => { assert.match(JSON.stringify(b.messages), /<user_answer>\\nblue/); return { final: "Blue it is." } },
  ]
  const done = runner.run("paint it", [], "general", { msgId: "m5", noMemory: true })
  await until(() => of("approval").length)
  assert.ok(states().includes("waiting"))
  runner.note("blue", "m6")
  await done
  assert.deepEqual(msgs("m6"), ["answered(the open question)"])
  assert.ok(states().indexOf("working", states().indexOf("waiting")) > 0, "back to working after the answer")
})

test("Stop before the model reads a message drops it visibly, and the task ends as stopped", async () => {
  reset()
  script = [async () => { runner.note("one more thing", "m8"); setTimeout(() => runner.stop(), 50); return new Promise(() => {}) }]
  await runner.run("long job", [], "general", { msgId: "m7", noMemory: true })
  assert.deepEqual(msgs("m8"), ["received", "dropped(you stopped the task before I read it)"])
  assert.equal(states().at(-1), "stopped")
  assert.equal(bodies.length, 1, "no follow-up task after Stop")
})

test("a follow-up message tells the model that earlier answers may be out of date", async () => {
  reset()
  script = [async () => ({ final: "ok" })]
  await runner.run("check again", [{ role: "user", text: "check the chat" }, { role: "assistant", text: "The last message is from 12:11." }], "general", { msgId: "m9", noMemory: true })
  assert.match(lastPrompt(), /Earlier answers in this conversation describe pages as they were then/)
})

test.after(() => { api.close(); fs.rmSync(process.env.SQIRIL_DATA, { recursive: true, force: true }); setTimeout(() => process.exit(0), 50).unref?.() })
