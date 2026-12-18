#!/usr/bin/env node
// Replay set: recorded task shapes run through the REAL runner, tool layer and cards, with the model's steps scripted from each case file
// (no network, no browser, no cost). Scores accuracy (did the flow end the way the case says: state, answers, cards, steps) and speed
// (time per case). `npm run replay` exits 1 if a case that passed in replay/baseline.json fails now, or a case got much slower, so a
// change to the core cannot quietly make the agent worse. `--update` rewrites the baseline from this run.
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-replay-"))
const settings = await import("../packages/core/lib/base/settings.js")
const { createRunner } = await import("../packages/core/agent-run.js")

const dir = path.join(root, "replay", "cases")
const cases = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => ({ file: f, ...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) }))
const baselineFile = path.join(root, "replay", "baseline.json")
const baseline = fs.existsSync(baselineFile) ? JSON.parse(fs.readFileSync(baselineFile, "utf8")) : {}

let script = [], seen = []
const api = http.createServer(async (req, res) => {
  let raw = ""; for await (const c of req) raw += c
  seen.push(JSON.parse(raw))
  const r = script.shift()
  if (!r) { res.writeHead(500).end("the case ran out of scripted model steps"); return }
  const message = r.final !== undefined ? { role: "assistant", content: r.final } : { role: "assistant", content: "", tool_calls: [{ id: "c" + Math.random(), type: "function", function: { name: r.tool, arguments: JSON.stringify(r.args || {}) } }] }
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message }] }))
})
await new Promise((ok) => api.listen(0, "127.0.0.1", ok))
await settings.save({ provider: "api", apiUrl: `http://127.0.0.1:${api.address().port}/v1`, apiModel: "replay", learnFromChats: false })

const results = []
for (const c of cases) {
  const events = []
  const runner = createRunner({ callExt: async (m) => (m === "tabs.list" ? [] : null), broadcast: (m) => events.push(m.data), facts: () => c.facts || { acted: false, doneWhen: "", lastOutcome: "" } })
  script = JSON.parse(JSON.stringify(c.model)); seen = []
  const answered = new Set(), t0 = Date.now()
  const timer = setInterval(() => { // answer each card the case has an answer for, as the user would
    for (const e of events) if (e.kind === "approval" && !answered.has(e.text)) { const card = JSON.parse(e.text).card; if (c.answers?.[card] !== undefined) { answered.add(e.text); runner.note(c.answers[card], "a" + answered.size) } }
  }, 20)
  let error = ""
  try { await Promise.race([runner.run(c.goal, [], "general", { msgId: "r", noMemory: true }), new Promise((_, no) => setTimeout(() => no(new Error("timed out")), 15000))]) } catch (e) { error = String(e.message || e) }
  clearInterval(timer)
  const ms = Date.now() - t0, of = (k) => events.filter((e) => e.kind === k)
  const states = of("state").map((e) => JSON.parse(e.text).state).filter((s, i, a) => s !== a[i - 1])
  const finals = of("final").map((e) => e.text), cards = of("approval").map((e) => JSON.parse(e.text).card)
  const x = c.expect || {}, miss = []
  if (error) miss.push(error)
  if (x.state && states.at(-1) !== x.state) miss.push(`ended ${states.at(-1)}, wanted ${x.state}`)
  if (x.states && JSON.stringify(states) !== JSON.stringify(x.states)) miss.push(`states ${states.join(">")}, wanted ${x.states.join(">")}`)
  if (x.finals && JSON.stringify(finals) !== JSON.stringify(x.finals)) miss.push(`answers ${JSON.stringify(finals)}, wanted ${JSON.stringify(x.finals)}`)
  if (x.cards && JSON.stringify(cards) !== JSON.stringify(x.cards)) miss.push(`cards ${cards.join(",")}, wanted ${x.cards.join(",")}`)
  if (x.modelCalls != null && seen.length !== x.modelCalls) miss.push(`${seen.length} model calls, wanted ${x.modelCalls}`)
  results.push({ name: c.name || c.file, ok: !miss.length, miss, ms, calls: seen.length })
}
api.close()

const ok = results.filter((r) => r.ok).length
console.log(`\nReplay: ${ok}/${results.length} cases passed\n`)
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name.padEnd(46)} ${String(r.ms).padStart(5)} ms  ${r.calls} model calls${r.ok ? "" : `\n      ${r.miss.join("\n      ")}`}`)
const total = results.reduce((a, r) => a + r.ms, 0)
console.log(`\nAccuracy ${Math.round((ok / Math.max(1, results.length)) * 100)}%   Speed ${total} ms in all`)

if (process.argv.includes("--update")) {
  fs.writeFileSync(baselineFile, JSON.stringify(Object.fromEntries(results.map((r) => [r.name, { ok: r.ok, ms: r.ms }])), null, 2) + "\n")
  console.log("Baseline updated.")
} else {
  const worse = results.filter((r) => baseline[r.name]?.ok && !r.ok).map((r) => `${r.name} passed before and fails now`)
  const slower = results.filter((r) => baseline[r.name]?.ok && r.ok && r.ms > Math.max(2000, baseline[r.name].ms * 3)).map((r) => `${r.name} is much slower (${baseline[r.name].ms} ms -> ${r.ms} ms)`)
  if (worse.length || slower.length) { console.log(`\nRegressions:\n  ${[...worse, ...slower].join("\n  ")}`); process.exit(1) }
}
process.exit(0)
