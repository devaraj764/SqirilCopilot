import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { mapFromOperation } from "../packages/core/lib/sites/map-from-guide.js"
import { mapsFromGuide, describeMaps } from "../packages/core/lib/sites/guide-maps.js"
import * as packs from "../packages/core/lib/sites/site-packs.js"
import * as store from "../packages/core/lib/sites/map-store.js"
const { createRpc } = await import("../packages/core/rpc.js")
const rpc = createRpc({ runner: { run: async () => {} }, push: () => {} })

const H = "guided.example.com", url = `https://${H}/`
const OP = { name: "Buy the cheapest laptop", inputs: [{ name: "query", note: "What to search for" }, { name: "size" }], start: "/", ask_first: "the total, before paying",
  steps: ['Type {query} into "Search" and press Enter', 'Click "Price: low to high"', 'Check the list is sorted', 'Choose {size} in "Size"', "Click the first result", 'Click "Place order"'] }

test("an operation's lines become map steps: names as locators, inputs as {inputs}, a line with no name as an AI step, looking lines left out, a question before the last action", () => {
  const r = mapFromOperation({ host: H, operation: OP })
  assert.equal(r.ok, true, JSON.stringify(r)); const m = r.map
  assert.deepEqual(m.steps.map((s) => `${s.do}${s.who === "ai" ? "(ai)" : ""}${s.risk ? "!" + s.risk : ""}${s.submit ? "+enter" : ""}`), ["navigate", "type+enter", "click", "select", "click(ai)", "confirm", "click!buys"])
  assert.equal(m.steps[0].url, `https://${H}/`); assert.deepEqual(m.steps[1].target, { name: "Search" }); assert.equal(m.steps[1].text, "{query}"); assert.equal(m.steps[3].option, "{size}")
  assert.match(m.steps[4].goal, /Click the first result/); assert.match(m.steps.find((s) => s.do === "confirm").question, /the total, before paying/)
  assert.deepEqual(Object.keys(m.inputs), ["query", "size"]); assert.equal(m.inputs.query.ask, "What to search for?"); assert.equal(m.name, "buy-the-cheapest-laptop"); assert.deepEqual(r.left, ["Check the list is sorted"])
})

test("no map, with the reason, for a judgment line, a value the operation does not list, or a step that goes nowhere a map can", () => {
  const why = (steps, over = {}) => { const r = mapFromOperation({ host: H, operation: { ...OP, ...over, steps } }); assert.equal(r.ok, false); return r.why }
  assert.match(why(['Click "Go"', "Decide which one looks best"]), /step 2 .*judgment/)
  assert.match(why(['Type {colour} into "Colour"']), /\{colour\}, which the operation does not list/)
  assert.match(why(['Go to http://insecure.example.com/']) , /judgment|cannot use/)
  assert.match(why(["Check the page"]), /nothing in it to click or type/)
  assert.match(why([]), /no steps/); assert.match(why(Array.from({ length: 31 }, () => 'Click "Next"')), /more than 30/)
  assert.equal(mapFromOperation({ host: H, operation: { ...OP, ask_first: "", steps: ['Type "red" into "Colour"', 'Go to /cart'] } }).ok, true, "a typed literal and a path are fine")
})

const GUIDE = `# Guided\n\nA shop.\n\n## Operations\n\n### Buy the cheapest laptop\n\nUse when: buying the lowest-priced laptop\n\nInputs:\n- query: What to search for\n- size: which size\n\nSteps:\n1. Type {query} into "Search" and press Enter\n2. Click "Price: low to high"\n3. Choose {size} in "Size"\n4. Click "Place order"\n\nDone when: the order page shows\n\nAsk first: the total, before paying\n\n### Compare two\n\nUse when: comparing laptops\n\nSteps:\n1. Decide which is better\n\nDone when: said\n`
const reset = () => { packs.ensurePackFor(url); for (const n of store.listMaps({ host: H })) store.removeMap({ host: H, name: n }); fs.writeFileSync(path.join(packs.packDirFor(H), "GUIDE.md"), GUIDE) }

test("a site's guide gets a map for each operation that has none, never touching one that exists, and says why when it cannot", () => {
  reset()
  const rows = mapsFromGuide(H); assert.deepEqual(rows.map((r) => `${r.id}:${r.how}`), ["buy-the-cheapest-laptop:made", "compare-two:none"]); assert.match(rows[1].why, /judgment/)
  const m = store.loadMap({ host: H, name: "buy-the-cheapest-laptop" }); assert.equal(m.source, "generated"); assert.equal(m.steps.at(-1).risk, "buys")
  store.saveMap({ host: H, map: { ...m, goal: "mine" }, source: "user" })
  assert.deepEqual(mapsFromGuide(H).map((r) => `${r.id}:${r.how}`), ["buy-the-cheapest-laptop:kept", "compare-two:none"]); assert.equal(store.loadMap({ host: H, name: "buy-the-cheapest-laptop" }).goal, "mine")
  assert.match(describeMaps(rows), /made a map from the guide \(Buy the cheapest laptop\).*no map for "Compare two": step 1/)
  assert.deepEqual(mapsFromGuide(H, { only: "compare-two" }).map((r) => r.id), ["compare-two"])
})

test("saving the guide in the panel (and the button) writes the maps; other files do not", async () => {
  reset(); const pack = packs.list().find((p) => p.host === H)
  const other = await rpc("packs:fileSave", [pack.path, "TIPS.md", "- a tip\n"]); assert.equal(other.ok, true); assert.deepEqual(store.listMaps({ host: H }), [])
  const saved = await rpc("packs:fileSave", [pack.path, "GUIDE.md", GUIDE]); assert.equal(saved.ok, true); assert.match(saved.mapNote, /made a map from the guide/); assert.deepEqual(store.listMaps({ host: H }), ["buy-the-cheapest-laptop"])
  const again = await rpc("packs:mapsFromGuide", [pack.path]); assert.equal(again.ok, true); assert.match(again.mapNote, /no map for "Compare two"/)
  for (const n of store.listMaps({ host: H })) store.removeMap({ host: H, name: n })
  const viaGuideSave = await rpc("packs:guideSave", [pack.path, GUIDE]); assert.equal(viaGuideSave.maps.find((r) => r.how === "made").id, "buy-the-cheapest-laptop")
})
