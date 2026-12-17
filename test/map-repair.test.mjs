import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { launch, chromePath } from "./cdp.mjs"
import { repairMapFromRun } from "../packages/core/lib/sites/map-from-run.js"
import { runMap } from "../packages/core/lib/sites/map-runner.js"
import { PageTools } from "../packages/core/lib/browser/page-tools.js"
import * as packs from "../packages/core/lib/sites/site-packs.js"
import * as store from "../packages/core/lib/sites/map-store.js"
import { repairMaps } from "../packages/core/lib/brain/learn.js"
import { runMapTool } from "../packages/core/lib/agent/map-tools.js"

const skip = chromePath() ? false : "no Chromium"
const H = "repair.example.com", U = (p = "/") => `https://${H}${p}`
const b = (x) => ({ bundles: [{ bundle: x, grade: "A" }] })
const OP = { name: "Add a laptop", inputs: [{ name: "query", note: "What to search for" }], steps: ['Type {query} into "Search"', 'Click "Search"', 'Click "Add to basket"'] }
const MAP = () => ({ version: 1, name: "add-a-laptop", host: H, goal: "Add a laptop", inputs: { query: { ask: "What to search for?", required: true } },
  steps: [{ id: "s1", do: "navigate", url: U("/") }, { id: "s2", do: "type", target: { id: "q" }, text: "{query}" }, { id: "s3", do: "click", target: { id: "gone" }, label: "Search" }, { id: "s4", do: "click", target: { id: "add" }, label: "Add to basket" }] })

test("repair: the by-hand steps replace the step the map stopped at; the tail is kept only if the map was run again from there", () => {
  const learn = [{ do: "click", url: U("/"), label: "Search", ...b({ id: "s" }) }]
  const kept = repairMapFromRun({ map: MAP(), stopIndex: 2, nextFrom: 3, operation: OP, learn, host: H })
  assert.equal(kept.ok, true, JSON.stringify(kept)); assert.deepEqual(kept.map.steps.map((s) => s.id), ["s1", "s2", "fix1", "s4"]); assert.deepEqual(kept.map.steps[2].target, { id: "s" })
  assert.deepEqual(kept.changes[0], { step: "s3", kind: "replaced-by-hand", n: 1, from: { id: "gone" }, to: { id: "s" } })
  const tail = repairMapFromRun({ map: MAP(), stopIndex: 2, operation: OP, learn: [...learn, { do: "click", url: U("/r"), label: "Add to basket", ...b({ id: "a2" }) }], host: H })
  assert.deepEqual(tail.map.steps.map((s) => s.id), ["s1", "s2", "fix1", "fix2"], "no second run: what was done by hand is the rest of the map")
})

test("repair: refused, with the reason, when it could keep what a person typed or cannot place the stop", () => {
  const typed = (label) => [{ do: "type", url: U("/"), label, ...b({ id: "q" }) }]
  assert.match(repairMapFromRun({ map: MAP(), stopIndex: 1, nextFrom: 2, operation: OP, learn: typed("Other box"), host: H }).why, /no input in the operation/)
  assert.match(repairMapFromRun({ map: MAP(), stopIndex: 2, operation: OP, learn: [{ do: "click", url: U("/"), label: "Laptop B", ...b({ id: "x" }) }], host: H }).why, /changes from task to task/)
  const op2 = { ...OP, inputs: [{ name: "query" }, { name: "size" }], steps: ['Type {size} into "Size box"'] }
  assert.match(repairMapFromRun({ map: MAP(), stopIndex: 1, nextFrom: 2, operation: op2, learn: [{ do: "type", url: U("/"), label: "Size box", ...b({ id: "z" }) }], host: H }).why, /\{size\}, which the map does not ask for/)
  assert.match(repairMapFromRun({ map: MAP(), stopIndex: 9, operation: OP, learn: [], host: H }).why, /not known where/)
  assert.match(repairMapFromRun({ map: MAP(), stopIndex: 2, nextFrom: 1, operation: OP, learn: [{ do: "click", url: U("/"), label: "Search", ...b({ id: "s" }) }], host: H }).why, /started again from somewhere/)
})

const setupPack = (map, source) => {
  packs.ensurePackFor(U()); fs.writeFileSync(path.join(packs.packDirFor(H), "GUIDE.md"), `# R\n\nA shop.\n\n## Operations\n\n### Add a laptop\n\nUse when: adding a laptop\n\nInputs:\n- query: What to search for\n\nSteps:\n1. Type {query} into "Search"\n2. Click "Search"\n3. Click "Add to basket"\n\nDone when: it is in the basket\n`)
  for (const n of store.listMaps({ host: H })) store.removeMap({ host: H, name: n })
  store.saveMap({ host: H, map, source })
}
const fakePage = (over = {}) => ({ learnOk: true, sawPrivate: false, learn: [{ do: "click", url: U("/"), label: "Search", ...b({ id: "s" }) }], mapRuns: [{ host: H, name: "add-a-laptop", status: "stopped", fault: true, stopIndex: 2, from: 0, at: 0 }], ...over })

test("repairMaps: a map Sqiril made is replaced (the old one kept for undo, unproven again); a person's gets a suggestion", () => {
  setupPack(MAP(), "generated")
  const r = repairMaps({ page: fakePage(), settings: {} })
  assert.deepEqual(r, [{ name: "add-a-laptop", host: H, how: "replaced" }])
  const m = store.loadMap({ host: H, name: "add-a-laptop" }); assert.ok(m.steps.some((s) => s.id === "fix1")); assert.equal(m.source, "generated"); assert.equal(m.history.at(-1).kind, "replaced-by-hand")
  assert.equal(store.canUndo({ host: H, name: "add-a-laptop" }), true); store.restoreMap({ host: H, name: "add-a-laptop" }); assert.ok(store.loadMap({ host: H, name: "add-a-laptop" }).steps.some((s) => s.id === "s3"))
  setupPack(MAP(), "user")
  assert.deepEqual(repairMaps({ page: fakePage(), settings: {} }), [{ name: "add-a-laptop", host: H, how: "suggested" }])
  assert.ok(store.loadMap({ host: H, name: "add-a-laptop" }).steps.some((s) => s.id === "s3"), "the person's map is untouched")
  const sug = store.getSuggestion({ host: H, name: "add-a-laptop" }); assert.ok(sug.map.steps.some((s) => s.id === "fix1")); assert.match(store.viewMap({ host: H, name: "add-a-laptop" }).suggestion.changes[0].text, /replaced by 1 step done by hand/)
})

test("repairMaps: nothing changes when it should not", () => {
  const unchanged = (page, settings = {}) => { setupPack(MAP(), "generated"); const r = repairMaps({ page, settings }); assert.deepEqual(r, []); assert.ok(store.loadMap({ host: H, name: "add-a-laptop" }).steps.some((s) => s.id === "s3")) }
  unchanged(fakePage({ learnOk: false })); unchanged(fakePage({ sawPrivate: true })); unchanged(fakePage(), { learnFromChats: false })
  unchanged(fakePage({ learn: [] })); unchanged(fakePage({ mapRuns: [{ host: H, name: "add-a-laptop", status: "stopped", fault: false, stopIndex: 2, from: 0, at: 0 }] }))
  unchanged(fakePage({ mapRuns: [{ host: H, name: "add-a-laptop", status: "done", fault: false, from: 0, at: 0 }] }))
  unchanged(fakePage({ mapRuns: [{ host: H, name: "other-map", status: "stopped", fault: true, stopIndex: 2, from: 0, at: 0 }] }))
})

// ---------------------------------------------------------------------------------------------------- the whole thing in a real browser
const PAGES = {
  "/": `<!doctype html><title>Store</title><h1>Store</h1><label>Search <input id="q"></label><button id="s" onclick="location.href='/results?q='+encodeURIComponent(document.getElementById('q').value)">Search</button>`,
  "/results": `<!doctype html><title>Results</title><h1 id="h"></h1><button id="add" onclick="document.title='Added:'+new URLSearchParams(location.search).get('q')">Add to basket</button><script>document.getElementById('h').textContent='Results for '+new URLSearchParams(location.search).get('q')</script>`,
}
test("a map stops, the Copilot finishes by hand with its real tools, the map is fixed, and the fixed map runs by itself on a fresh page", { skip }, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-fakebin-")); fs.writeFileSync(path.join(bin, "claude"), "#!/bin/sh\ncat >/dev/null\necho '{\"stop\":true,\"reason\":\"the button is not on the page\"}'\n", { mode: 0o755 }) // the AI answers that it cannot find the element
  const oldPath = process.env.PATH; process.env.PATH = `${bin}:${oldPath}`
  const server = http.createServer((q, r) => { const h = PAGES[q.url.split("?")[0]]; r.statusCode = h ? 200 : 404; r.setHeader("content-type", "text/html"); r.end(h || "") })
  await new Promise((x) => server.listen(0, "127.0.0.1", x)); const base = `http://127.0.0.1:${server.address().port}`
  const rec = await launch(), play = await launch()
  try {
    // The page is served from a local address, which cannot have a pack, so the tab reports the shop's own address (the map and the guide belong to it).
    const shop = (u) => u.replace(base, U("").replace(/\/$/, ""))
    setupPack({ ...MAP(), steps: MAP().steps.map((s) => (s.do === "navigate" ? { ...s, url: base + "/" } : s)) }, "generated")
    let url = base + "/"
    const wc = { executeJavaScript: (s) => rec.wc.executeJavaScript(s), getURL: () => shop(url), isLoading: () => false, async refreshState() { return {} }, getTitle: () => "", sendInputEvent() {} }
    const page = new PageTools({ wc: () => wc, sync: async () => {}, listTabs: () => [{ url: shop(url) }], isBlank: () => false, isInternal: () => false, switchTab: async () => true, newTab: async () => {} })
    page.startRun(); page.learnOn = true;
    await rec.navigate(base + "/")
    // 1. the real map_run tool: stops at s3 (its button is gone), by the map's own fault
    const res = await runMapTool("map_run", { name: "add-a-laptop", inputs: { query: "laptop" } }, { page, confirm: async () => true, navigate: async (u) => { await rec.navigate(u); url = u } })
    assert.equal(page.mapRuns.length, 1, res.slice(0, 300)); assert.equal(page.mapRuns[0].status, "stopped"); assert.equal(page.mapRuns[0].fault, true); assert.equal(page.mapRuns[0].stopIndex, 2); assert.equal(page.mapRuns[0].host, H)
    // 2. by hand, with the real tools, from where it stopped
    const idOf = async (sel) => Number(await rec.wc.executeJavaScript(`document.querySelector(${JSON.stringify(sel)}).getAttribute('data-sqiril-id')`))
    await page.snapshot().catch(() => {}); await page.click(await idOf("#s")); await new Promise((r) => setTimeout(r, 400)); url = await rec.wc.executeJavaScript("location.href"); await page.snapshot().catch(() => {})
    await page.click(await idOf("#add"))
    assert.equal(page.learnOk, true); assert.equal(page.learn.length, 2)
    page.learn.forEach((r) => { r.url = shop(r.url) }) // the page's own address, as the shop's
    // 3. afterwards: the map is fixed in place
    const r3 = repairMaps({ page, settings: {} })
    assert.deepEqual(r3, [{ name: "add-a-laptop", host: H, how: "replaced" }])
    const fixed = store.loadMap({ host: H, name: "add-a-laptop" })
    assert.deepEqual(fixed.steps.map((s) => s.id), ["s1", "s2", "fix1", "fix2"]); assert.equal(store.healthOf ? store.healthOf(store.loadStats({ host: H, name: "add-a-laptop" })) : "", "drifting")
    // 4. the fixed map, on a fresh page, by code, with other values and no AI
    const env = { navigate: async (u) => { await play.navigate(u) }, confirm: async () => true }
    const r = await runMap(fixed, { wc: play.wc, env, inputs: { query: "monitor" } })
    assert.equal(r.status, "done", JSON.stringify(r).slice(0, 500)); assert.equal(await play.wc.executeJavaScript("document.title"), "Added:monitor")
  } finally { process.env.PATH = oldPath; fs.rmSync(bin, { recursive: true, force: true }); rec.close(); play.close(); server.close() }
})
