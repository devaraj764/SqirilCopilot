import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import * as packs from "../packages/core/lib/sites/site-packs.js"
import * as store from "../packages/core/lib/sites/map-store.js"
import { runCli } from "../packages/core/lib/agent/cli-agent.js"

const HOST = "hint.example.com", url = `https://${HOST}/`
const GUIDE = `# Hint\n\nA shop.\n\n## Operations\n\n### Buy the cheapest laptop\n\nUse when: buying the lowest-priced laptop\n\nInputs:\n- query: what to search for\n\nSteps:\n1. Type {query} into "Search" and press Enter\n2. Click "Price: low to high"\n3. Click "Add to basket"\n\nDone when: the basket shows it\n`
const MAP = { version: 1, name: "buy-the-cheapest-laptop", host: HOST, goal: "Buy the cheapest laptop", inputs: { query: { ask: "What to search for?", required: true } },
  steps: [{ id: "s1", do: "navigate", url }, { id: "s2", do: "type", target: { id: "q" }, text: "{query}", submit: true }, { id: "s3", do: "click", target: { id: "sort" } }] }

test("mapHint: names the map, its inputs and its health; silent with no map or a failing one", () => {
  packs.ensurePackFor(url)
  assert.equal(store.mapHint({ host: HOST, name: "buy-the-cheapest-laptop" }), "")
  store.saveMap({ host: HOST, map: MAP, source: "generated" })
  const h = store.mapHint({ host: HOST, name: "buy-the-cheapest-laptop" })
  assert.match(h, /saved map, "buy-the-cheapest-laptop" \(3 steps, not run yet\)/); assert.match(h, /map_run with map "buy-the-cheapest-laptop"/); assert.match(h, /\{query\} \(What to search for\?\)/); assert.match(h, /instead of doing the steps one by one/)
  const dir = packs.packDirFor(HOST); fs.mkdirSync(path.join(dir, ".health"), { recursive: true })
  fs.writeFileSync(path.join(dir, ".health", "buy-the-cheapest-laptop.json"), JSON.stringify({ runs: 3, ok: 1, failStreak: 2, lastRun: "x", lastChange: null, steps: {} }))
  assert.equal(store.mapHint({ host: HOST, name: "buy-the-cheapest-laptop" }), "", "a map that keeps failing is not recommended")
  fs.rmSync(path.join(dir, ".health"), { recursive: true, force: true })
})

// The prompt the real agent code builds, read from a stand-in `claude` that only records what it is sent.
async function promptFor(goal) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-fakebin-")), out = path.join(bin, "stdin.txt")
  fs.writeFileSync(path.join(bin, "claude"), `#!/bin/sh\ncat > "${out}"\necho '{"type":"result","subtype":"success","result":"done","is_error":false}'\n`, { mode: 0o755 })
  const old = process.env.PATH; process.env.PATH = `${bin}:${old}`
  const page = { wc: { getURL: () => url }, hostOf: (u) => { try { return new URL(u).hostname.replace(/^www\./, "") } catch { return "" } }, listTabs: () => `* ${url} | Hint`, browser: { sync: async () => {}, listTabs: () => [{ url }] }, trace: [], visited: new Map(), sawPrivate: false, switchTab: async () => {} }
  try {
    const ctrl = new AbortController(), emitted = []
    await runCli({ provider: "claude-code", model: "", goal, history: [], page, emit: (k, t) => emitted.push([k, t]), confirm: async () => true, signal: ctrl.signal, noMemory: true })
    return { text: fs.existsSync(out) ? fs.readFileSync(out, "utf8") : "", emitted }
  } finally { process.env.PATH = old; fs.rmSync(bin, { recursive: true, force: true }) }
}

test("the agent's prompt tells it to run the map when the operation that fits has one, and not when it has none", async () => {
  packs.ensurePackFor(url); fs.writeFileSync(path.join(packs.packDirFor(HOST), "GUIDE.md"), GUIDE)
  store.saveMap({ host: HOST, map: MAP, source: "generated" })
  const withMap = await promptFor("buy me the cheapest laptop")
  assert.match(withMap.text, /fits the request, already read for you/, withMap.emitted.map((e) => e.join(": ")).join(" | ").slice(0, 400))
  assert.match(withMap.text, /saved map, "buy-the-cheapest-laptop"/); assert.match(withMap.text, /Call map_run with map "buy-the-cheapest-laptop"/)
  store.removeMap({ host: HOST, name: "buy-the-cheapest-laptop" })
  const without = await promptFor("buy me the cheapest laptop")
  assert.match(without.text, /fits the request, already read for you/); assert.doesNotMatch(without.text, /saved map/, "this task follows the operation: the map had not run once")
  assert.ok(without.emitted.some(([k, t]) => k === "status" && /Wrote a map for "Buy the cheapest laptop"/.test(t)), "the task says it wrote one")
  const made = store.loadMap({ host: HOST, name: "buy-the-cheapest-laptop" }); assert.ok(made, "while the Copilot worked on the operation, a map was written from the guide's steps"); assert.equal(made.source, "generated")
  assert.deepEqual(made.steps.map((x) => x.do), ["type", "click", "click"], "this guide names no start page, so there is no navigate step")
  const next = await promptFor("buy me the cheapest laptop")
  assert.match(next.text, /Call map_run with map "buy-the-cheapest-laptop"/, "the next task is told to use it")
  assert.doesNotMatch(next.emitted.map((e) => e.join(":")).join("|"), /Wrote a map/, "and does not write another")
})
