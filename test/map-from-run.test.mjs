import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import { launch, chromePath } from "./cdp.mjs"
import { mapFromRun } from "../packages/core/lib/sites/map-from-run.js"
import { runMap } from "../packages/core/lib/sites/map-runner.js"
import { PageTools } from "../packages/core/lib/browser/page-tools.js"
import * as packs from "../packages/core/lib/sites/site-packs.js"
import * as store from "../packages/core/lib/sites/map-store.js"
import { learnOperations } from "../packages/core/lib/brain/learn.js"
const { createRpc } = await import("../packages/core/rpc.js")
const rpc = createRpc({ runner: { run: async () => {} }, push: () => {} })

const skip = chromePath() ? false : "no Chromium"
const H = "shop.example.com", U = (p = "/") => `https://${H}${p}`
const bundle = (b) => ({ bundles: [{ bundle: b, grade: "A" }, { bundle: { role: "button", name: "x" }, grade: "B" }] })
const RUN = [
  { do: "goto", url: U("/") },
  { do: "type", url: U("/"), label: "Search", submit: true, ...bundle({ id: "q" }) },
  { do: "click", url: U("/results?q=SECRETWORD"), label: "Price: low to high", ...bundle({ id: "sort" }) },
  { do: "select", url: U("/results?q=SECRETWORD"), label: "Size", option: "15 inch", ...bundle({ id: "size" }) },
  { do: "click", url: U("/results?q=SECRETWORD"), label: "Add to basket", ...bundle({ testid: "add" }) },
]
const OP = { name: "Buy the cheapest laptop", inputs: [{ name: "query", note: "What to search for" }, { name: "size" }], steps: ['Type {query} into "Search" and press Enter', 'Click "Price: low to high"', 'Choose {size} in "Size"', 'Click "Add to basket"'] }

test("a finished run becomes a map: real identifiers, {inputs} for typed and chosen values, nothing a person typed or the address carried", () => {
  const r = mapFromRun({ host: H, operation: OP, learn: RUN })
  assert.equal(r.ok, true, JSON.stringify(r))
  const m = r.map
  assert.deepEqual(m.steps.map((s) => s.do), ["navigate", "type", "click", "select", "click"])
  assert.equal(m.steps[0].url, U("/")); assert.equal(m.steps[1].text, "{query}"); assert.equal(m.steps[1].submit, true); assert.deepEqual(m.steps[1].target, { id: "q" }); assert.equal(m.steps[1].alternates.length, 1)
  assert.equal(m.steps[3].option, "{size}"); assert.deepEqual(m.steps[4].target, { testid: "add" })
  assert.deepEqual(m.steps[1].expect, { changed: true }, "the page moved after the search")
  assert.deepEqual(Object.keys(m.inputs), ["query", "size"]); assert.equal(m.inputs.query.ask, "What to search for?")
  assert.equal(m.name, "buy-the-cheapest-laptop"); assert.equal(m.goal, "Buy the cheapest laptop")
  assert.doesNotMatch(JSON.stringify(m), /SECRETWORD/, "the typed word and the query string are nowhere in the map")
})

test("a fixed choice is kept as written; a risky click is marked", () => {
  const run = [{ do: "goto", url: U("/") }, { do: "select", url: U("/"), label: "Sort", option: "Price: low to high", ...bundle({ id: "sort" }) }, { do: "click", url: U("/"), label: "Place order", ...bundle({ role: "button", name: "Place order" }) }]
  const r = mapFromRun({ host: H, operation: { name: "Order", inputs: [], steps: ['Choose "Price: low to high" in "Sort"', 'Click "Place order"'] }, learn: run })
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.map.steps[1].option, "Price: low to high"); assert.equal(r.map.steps[2].risk, "buys")
})

test("no map, with the reason, when it cannot be written down safely", () => {
  const why = (over) => { const r = mapFromRun({ host: H, operation: OP, learn: over }); assert.equal(r.ok, false); return r.why }
  assert.match(why([...RUN, { do: "check", url: U("/results"), label: "Gift wrap", on: true, ...bundle({ id: "gift" }) }]), /ticked "Gift wrap", which the operation does not name/)
  assert.match(why([...RUN, { do: "click", url: "https://other.example.com/", label: "Add to basket", ...bundle({ id: "z" }) }]), /more than one site/)
  assert.equal(mapFromRun({ host: H, operation: { ...OP, steps: ['Type {query} into "Search"', 'Click "Price: low to high"', 'Choose "17 inch" in "Size"', 'Click "Add to basket"'] }, learn: RUN }).ok, false, "the operation says 17 inch, 15 inch was chosen")
  assert.match(why([]), /nothing was recorded/); assert.match(why(Array.from({ length: 41 }, () => RUN[2])), /more than 40/)
  assert.match(why([{ do: "goto", url: "http://shop.example.com/" }, RUN[1]]), /https|more than one site/)
})

test("a typed value the operation does not name gets an input made from its field, and a click it does not name is the AI's step, so a WhatsApp-like task still becomes a map", () => {
  const CHAT = [
    { do: "goto", url: "https://chat.example.com/" },
    { do: "type", url: "https://chat.example.com/", label: "Search or start a new chat", ...bundle({ role: "textbox", name: "Search or start a new chat" }) },
    { do: "click", url: "https://chat.example.com/", label: "AI4Contracts", ...bundle({ role: "listitem", name: "AI4Contracts" }) },
    { do: "type", url: "https://chat.example.com/", label: "Type a message to group AI4Contracts", ...bundle({ role: "textbox", name: "Type a message" }) },
    { do: "click", url: "https://chat.example.com/", label: "Send", ...bundle({ testid: "send" }) },
  ]
  // The drafted operation says nothing usable: no Type {x} into lines at all.
  const r = mapFromRun({ host: "chat.example.com", operation: { name: "Send a message to a chat", inputs: [], steps: ["Open the chat", "Write the message", "Send it"] }, learn: CHAT })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(Object.keys(r.map.inputs).sort(), ["message", "query"], "one input per typed field, named for what the field is")
  assert.match(r.map.inputs.message.ask, /What should I type into "Type a message to group AI4Contracts"\?/)
  const [nav, search, pick, msg, send] = r.map.steps
  assert.equal(nav.do, "navigate"); assert.equal(search.text, "{query}"); assert.equal(msg.text, "{message}")
  assert.equal(pick.do, "click"); assert.equal(pick.who, "ai", "the chat to open differs from task to task: the AI picks it, code does the rest")
  assert.match(pick.goal, /when this was recorded it was "AI4Contracts"/)
  assert.equal(send.who, "code"); assert.equal(send.risk, "sends", "Send still asks first")
  assert.ok(!JSON.stringify(r.map).includes("SECRET"), "nothing typed is kept")
  // Two typed fields with the same kind of name do not share an input.
  const two = mapFromRun({ host: "chat.example.com", operation: { name: "Reply twice", inputs: [], steps: ["Reply"] }, learn: [CHAT[0], CHAT[3], { ...CHAT[3], label: "Reply to the thread" }] })
  assert.deepEqual(Object.keys(two.map.inputs).sort(), ["message", "message_2"])
})

// ---------------------------------------------------------------------------------------------------- the real thing, in a browser
const PAGES = {
  "/": `<!doctype html><title>Store</title><h1>Store</h1><label>Search <input id="q"></label><button id="s" onclick="location.href='/results?q='+encodeURIComponent(document.getElementById('q').value)">Search</button>`,
  "/results": `<!doctype html><title>Results</title><h1 id="h"></h1><select id="size" aria-label="Size"><option>13 inch</option><option>15 inch</option></select><button id="add" onclick="document.title='Added:'+document.getElementById('size').value+':'+new URLSearchParams(location.search).get('q')">Add to basket</button><script>document.getElementById('h').textContent='Results for '+new URLSearchParams(location.search).get('q')</script>`,
}
let server, base
const serve = async () => { server = http.createServer((q, r) => { const h = PAGES[q.url.split("?")[0]]; r.statusCode = h ? 200 : 404; r.setHeader("content-type", "text/html"); r.end(h || "") }); await new Promise((r) => server.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${server.address().port}` }

test("recorded in a real browser by the real tools, written as a map, and replayed by code on a fresh page", { skip }, async () => {
  await serve()
  const rec = await launch(), play = await launch()
  try {
    // 1. The Copilot's tools do the task, with learning on. A tiny stand-in for the browser window around a headless page.
    let url = "about:blank"
    const wc = { executeJavaScript: (s) => rec.wc.executeJavaScript(s), getURL: () => url, isLoading: () => false, async refreshState() { return {} }, getTitle: () => "", sendInputEvent() {} }
    const browser = { wc: () => wc, sync: async () => {}, listTabs: () => [{ url }], isBlank: () => true, isInternal: () => false, switchTab: async () => true, newTab: async (u) => { await rec.navigate(u); url = u } }
    const tools = new PageTools(browser); tools.startRun(); tools.learnOn = true
    const idOf = async (sel) => rec.wc.executeJavaScript(`document.querySelector(${JSON.stringify(sel)}).getAttribute('data-sqiril-id')`)
    await tools.navigate(base + "/"); await tools.snapshot().catch(() => {})
    await tools.type(Number(await idOf("#q")), "laptop SECRETWORD", false)
    await tools.click(Number(await idOf("#s"))); await new Promise((r) => setTimeout(r, 400)); url = await rec.wc.executeJavaScript("location.href"); await tools.snapshot().catch(() => {})
    await tools.selectOption(Number(await idOf("#size")), "15 inch")
    await tools.click(Number(await idOf("#add")))
    assert.equal(tools.learnOk, true, "everything the tools did can be repeated by a map"); assert.equal(tools.learn.length, 5)
    assert.ok(tools.learn.every((r) => r.do === "goto" || (r.bundles && r.bundles.length)), "each step has identifiers")
    assert.equal(JSON.stringify(tools.learn).includes("SECRETWORD"), false, "what was typed was never recorded, nor the address query")
    const typedRec = tools.learn.find((r) => r.do === "type"); assert.equal(typedRec.value, undefined); assert.ok(tools.learn.every((r) => !String(r.url || "").includes("?")), "addresses are kept without their query")
    // 2. The map, built from the record and the operation the AI drafted.
    const host = new URL(base).hostname
    const built = mapFromRun({ host, operation: { name: "Add a laptop", inputs: [{ name: "query", note: "What to search for" }, { name: "size" }], steps: ['Type {query} into "Search"', 'Click "Search"', 'Choose {size} in "Size"', 'Click "Add to basket"'] }, learn: tools.learn })
    assert.equal(built.ok, true, JSON.stringify(built))
    // 3. Replayed on a fresh page, with other values, by code: no AI.
    const env = { navigate: async (u) => { await play.navigate(u) }, confirm: async () => true }
    const r = await runMap(built.map, { wc: play.wc, env, inputs: { query: "monitor", size: "13 inch" } })
    assert.equal(r.status, "done", JSON.stringify(r).slice(0, 600))
    assert.equal(await play.wc.executeJavaScript("document.title"), "Added:13 inch:monitor", "the replay used the new values")
  } finally { rec.close(); play.close(); server.close() }
})

test("learning off, or a task that did something a map cannot repeat, records nothing usable", { skip }, async () => {
  const t = new PageTools({ wc: () => ({ getURL: () => "https://shop.example.com/", executeJavaScript: async () => ({}) }) })
  t.startRun(); assert.equal(t.learnOn, false); assert.equal(await t.learnCapture(1, "click"), null); assert.deepEqual(t.learn, [])
  t.learnOn = true; t.learnTool("click"); t.learnTool("snapshot"); assert.equal(t.learnOk, true)
  t.learnTool("click_at"); assert.equal(t.learnOk, false, "a coordinate click cannot be a map step")
  t.startRun(); assert.equal(t.learnOk, true, "a new task starts clean"); t.learnTool("click_at"); assert.equal(t.learnOk, false)
  t.startRun(); t.learnTool("map_run"); t.learnTool("map_list"); assert.equal(t.learnOk, true, "a map run is allowed: learn.js builds no new map from such a task but repairs the one that stopped")
  t.learnTool("map_explore"); assert.equal(t.learnOk, false, "exploring writes its own map")
})

test("the map travels with the suggestion: shown with it, saved next to the guide when it is added, never over a map of the same name, and a draft without one still works", async () => {
  const HOST = "mapped.example.com", url = `https://${HOST}/`
  const trace = Array.from({ length: 4 }, (_, i) => ({ host: HOST, step: `click "x${i}"` }))
  const ask = async () => ({ operation: { name: "Buy the cheapest laptop", use_when: "the lowest-priced laptop", inputs: [{ name: "query" }, { name: "size" }], start: "/", steps: OP.steps, done_when: "the basket shows it", ask_first: "" } })
  const learn = RUN.map((r) => ({ ...r, url: r.url.replace(H, HOST) }))
  packs.ensurePackFor(url); fs.writeFileSync(path.join(packs.packDirFor(HOST), "GUIDE.md"), "# Mapped\n\nA shop.\n")
  const res = await learnOperations({ goal: "buy me the cheapest laptop", trace, settings: {}, ask, learn, learnOk: true })
  assert.equal(res.map, true, JSON.stringify(res))
  const pack = packs.list().find((p) => p.host === HOST)
  assert.equal(pack.proposals[0].map.steps, 5); assert.deepEqual(pack.proposals[0].map.inputs, ["query", "size"])
  assert.equal(res.saved, true); assert.deepEqual(store.listMaps({ host: HOST }), ["buy-the-cheapest-laptop"], "the map is saved while the task is fresh: the user's say is over the guide, not over this")
  const acc = await rpc("packs:proposalAccept", [pack.path, "buy-the-cheapest-laptop"])
  assert.equal(acc.ok, true, JSON.stringify(acc)); assert.equal(acc.map, "buy-the-cheapest-laptop")
  assert.deepEqual(store.listMaps({ host: HOST }), ["buy-the-cheapest-laptop"]); assert.equal(store.loadMap({ host: HOST, name: "buy-the-cheapest-laptop" }).source, "generated")
  // the same again: the guide has it now, so it is not suggested; a different operation with the same map name keeps the existing map
  store.saveMap({ host: HOST, map: { ...store.loadMap({ host: HOST, name: "buy-the-cheapest-laptop" }), goal: "mine" }, source: "user" })
  const ask2 = async () => ({ operation: { name: "Buy the cheapest laptop two", use_when: "quite another request about gift wrap", inputs: [{ name: "query" }, { name: "size" }], steps: OP.steps, done_when: "ok", ask_first: "" } })
  const res2 = await learnOperations({ goal: "gift wrap please", trace, settings: {}, ask: ask2, learn, learnOk: true })
  assert.equal(res2.map, true)
  assert.equal(res2.saved, true); assert.ok(store.loadMap({ host: HOST, name: "buy-the-cheapest-laptop-two" }), "a new operation gets its own map at once"); assert.equal(store.loadMap({ host: HOST, name: "buy-the-cheapest-laptop" }).goal, "mine", "the map you wrote is untouched")
  // a task that cannot be a map still gives a suggestion, saying why
  const res3 = await learnOperations({ goal: "something about postage", trace, settings: {}, ask: async () => ({ operation: { name: "Buy postage stamps", use_when: "postage", inputs: [{ name: "query" }], steps: ['Type {query} into "Search"', 'Click "Search"', 'Click "Add to basket"'], done_when: "ok", ask_first: "" } }), learn, learnOk: false })
  assert.equal(res3.map, false); assert.match(res3.mapWhy, /cannot repeat/)
})
