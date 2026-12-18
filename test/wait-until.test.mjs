import test from "node:test"
import assert from "node:assert/strict"
import { chromePath, launch } from "./cdp.mjs"

// Waiting ends when what the Copilot waits for happens, not after a guessed time: on a page (text appears, a label goes, a streamed
// reply stops changing) and for a long terminal command (it finishes, or prints a line).

const page = `<!doctype html><html><body><p id="s">Generating…</p><div id="r"></div><script>
let n = 0; const r = document.getElementById("r");
const t = setInterval(() => { r.textContent += " word" + n; if (++n === 12) { clearInterval(t); document.getElementById("s").remove(); r.textContent += " REPLY-DONE" } }, 150)
</script></body></html>`

test("wait with a condition returns as soon as it is met, and says so when it is not", { skip: !chromePath() && "no Chromium for tests" }, async () => {
  const { PageTools } = await import("../packages/core/lib/browser/page-tools.js")
  const b = await launch()
  try {
    const wc = Object.assign(Object.create(b.wc), b.wc, { isLoading: () => false, getURL: () => "data:" })
    const tools = new PageTools({ wc: () => wc, isInternal: () => false })
    await b.navigate("data:text/html;charset=utf-8," + encodeURIComponent(page))
    let t0 = Date.now()
    assert.match(await tools.waitUntil({ text: "reply-done", timeout_s: 20 }), /Done waiting after \d+ s: "reply-done" appeared/)
    assert.ok(Date.now() - t0 < 6000, "it did not wait the full time")
    await b.navigate("data:text/html;charset=utf-8," + encodeURIComponent(page))
    assert.match(await tools.waitUntil({ gone: "Generating", settled: true, timeout_s: 20 }), /"Generating" is gone, the page stopped changing/)
    t0 = Date.now()
    assert.match(await tools.waitUntil({ text: "never shows", timeout_s: 2 }), /did not happen \("never shows" has not appeared\)/)
    assert.ok(Date.now() - t0 < 5000)
    let stop = false; setTimeout(() => { stop = true }, 700)
    assert.match(await tools.waitUntil({ text: "never shows", timeout_s: 60 }, () => stop), /the user pressed Stop/)
  } finally { b.close() }
})

test("a background command returns at once, and command_status waits until it prints a line or finishes", { skip: process.platform === "win32" }, async () => {
  const { runTool, clearNotes } = await import("../packages/core/lib/agent/tools.js")
  clearNotes()
  const ctx = { page: { commands: [] }, confirm: async () => true }
  const t0 = Date.now()
  const started = await runTool("run_command", { command: "echo starting; sleep 2; echo READY-LINE; sleep 1; echo finished", background: true }, ctx)
  const no = Number(/job (\d+)/.exec(started)[1])
  assert.ok(Date.now() - t0 < 3000, "starting did not wait for the command"); assert.match(started, /starting/)
  const ready = await runTool("command_status", { job: no, until_text: "ready-line", wait_s: 30 }, ctx)
  assert.match(ready, /"ready-line" appeared/); assert.match(ready, /status="running/); assert.doesNotMatch(ready, /starting/, "only the output since the last look")
  const done = await runTool("command_status", { job: no, wait_s: 30 }, ctx)
  assert.match(done, /status="finished: exit code 0"/); assert.match(done, /finished/)
  const long = await runTool("run_command", { command: "sleep 30", background: true }, ctx)
  const n2 = Number(/job (\d+)/.exec(long)[1])
  assert.match(await runTool("command_status", { job: n2, wait_s: 1 }, ctx), /Still running after waiting 1 s/)
  assert.match(await runTool("command_status", { job: n2, stop: true }, ctx), /stopped/)
  assert.ok(Date.now() - t0 < 15000)
})

test("a long wait asks the user whether it is done, acts on the answer, and closes the question if it ends first", { skip: !chromePath() && "no Chromium for tests" }, async () => {
  const { PageTools } = await import("../packages/core/lib/browser/page-tools.js")
  const { makeCheckIn } = await import("../packages/core/lib/agent/tools.js")
  const b = await launch()
  try {
    const wc = Object.assign(Object.create(b.wc), b.wc, { isLoading: () => false, getURL: () => "data:" })
    const tools = new PageTools({ wc: () => wc, isInternal: () => false })
    await b.navigate("data:text/html;charset=utf-8," + encodeURIComponent("<p>working</p>"))
    const asked = []
    const answering = (reply) => async (q, o) => { asked.push({ q, o }); return reply }
    // "It's done": the wait ends and the model is told to look again
    let r = await tools.waitUntil({ text: "never", ask_after_s: 1, timeout_s: 30 }, () => false, makeCheckIn(answering("It's done")))
    assert.match(r, /The user says "never" to show is done/); assert.match(asked[0].q, /^Still waiting for "never" to show \(\d+ s so far\)\. Is it done\?$/)
    assert.deepEqual(asked[0].o.options, ["Keep waiting", "It's done", "Skip it"])
    // "Skip it"
    r = await tools.waitUntil({ text: "never", ask_after_s: 1, timeout_s: 30 }, () => false, makeCheckIn(answering("Skip it")))
    assert.match(r, /chose to skip waiting/)
    // nobody answers (an unattended run): it keeps waiting to the end and asks only once
    asked.length = 0
    r = await tools.waitUntil({ text: "never", ask_after_s: 1, timeout_s: 3 }, () => false, makeCheckIn(answering(false)))
    assert.match(r, /did not happen/); assert.equal(asked.length, 1)
    // the condition is met while the question is open: the question is closed on its own
    let closed = false
    const open = async (q, o) => new Promise((res) => o.signal.addEventListener("abort", () => { closed = true; res(null) }))
    setTimeout(() => b.wc.executeJavaScript(`document.body.append("ARRIVED")`), 2500)
    r = await tools.waitUntil({ text: "arrived", ask_after_s: 1, timeout_s: 30 }, () => false, makeCheckIn(open))
    assert.match(r, /Done waiting after \d+ s: "arrived" appeared/); assert.equal(closed, true)
  } finally { b.close() }
})

test("command_status asks too, and a question card closed by the wait says so in the chat", { skip: process.platform === "win32" }, async () => {
  const { runTool, clearNotes } = await import("../packages/core/lib/agent/tools.js")
  const approvals = await import("../packages/core/lib/safety/approvals.js")
  clearNotes()
  const sent = []
  const send = (e) => sent.push(e)
  // a real question card through approvals.ask; the wait ends first (the command finishes) and closes it
  const confirm = (q, o) => (o?.question ? approvals.ask(send, q, o) : Promise.resolve(true))
  const ctx = { page: { commands: [] }, confirm }
  const started = await runTool("run_command", { command: "sleep 3; echo all done", background: true }, ctx)
  const no = Number(/job (\d+)/.exec(started)[1])
  const r = await runTool("command_status", { job: no, ask_after_s: 1, wait_s: 30 }, ctx)
  assert.match(r, /finished: exit code 0/)
  const card = sent.find((e) => e.kind === "approval"), done = sent.find((e) => e.kind === "approval-done")
  assert.match(JSON.parse(card.text).action, /Still waiting for job \d+/)
  assert.equal(JSON.parse(done.text).decision, "Finished waiting on its own")
  // "Skip it" on a command that would run long
  const n2 = Number(/job (\d+)/.exec(await runTool("run_command", { command: "sleep 30", background: true }, ctx))[1])
  const skip = await runTool("command_status", { job: n2, ask_after_s: 1, wait_s: 30 }, { ...ctx, confirm: async (q, o) => (o?.question ? "Skip it" : true) })
  assert.match(skip, /chose to skip waiting for job/); assert.match(skip, /status="running/)
  await runTool("command_status", { job: n2, stop: true }, ctx)
})

test("a script that only polls (a loop of wait and reads, no actions) is refused with advice to use wait", async () => {
  const { pollingLoop } = await import("../packages/core/lib/agent/script-tool.js")
  // the loop from the report: read progress elements 14 times, waiting in between
  assert.match(pollingLoop("const out=[];let last='';for(let i=0;i<14;i++){const r=await tools.read_elements({selector:'[class*=progress]'});await tools.wait({ms:2000});out.push(r)} return out"), /Use the wait tool instead/)
  assert.match(pollingLoop("while (true) { const s = await tools.snapshot(); if (s.includes('Risultato')) break; await tools.wait({ms:1000}) }"), /polling/)
  // a real repeated task with actions is fine, and so is a script without a loop
  assert.equal(pollingLoop("for (const u of urls) { await tools.navigate({url:u}); out.push(await tools.read_elements({selector:'h1'})) }"), "")
  assert.equal(pollingLoop("return await tools.read_elements({selector:'h1'})"), "")
})
