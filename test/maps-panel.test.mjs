import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import * as store from "../packages/core/lib/sites/map-store.js"
import * as packs from "../packages/core/lib/sites/site-packs.js"
const { createRpc } = await import("../packages/core/rpc.js")

const rpc = createRpc({ runner: { run: async () => {} }, push: () => {} })
const HOST = "panel.example.com"
const MAP = {
  version: 1, name: "buy", goal: "Buy the cheapest laptop", inputs: { query: { ask: "What should I search for?" } },
  steps: [
    { id: "open", do: "navigate", url: "https://panel.example.com/" },
    { id: "search", do: "type", target: { id: "q" }, alternates: [{ role: "textbox", name: "Search" }], label: "Search", text: "{query}" },
    { id: "go", do: "click", target: { id: "s" }, label: "Search", expect: { title_contains: "Results", appears: { role: "heading", name: "Laptop B" } } },
    { id: "size", do: "select", target: { role: "combobox", name: "Size" }, option: "15 inch" },
    { id: "pick", do: "click", who: "ai", goal: "Open the cheapest laptop" },
    { id: "buy", do: "click", target: { role: "button", name: "Place order" }, label: "Place order", risk: "buys" },
    { id: "pay", do: "handoff", say: "Enter your card yourself." },
  ],
}
let pack, dir

test.before(() => { packs.ensurePackFor(`https://${HOST}/`); dir = packs.packDirFor(HOST); pack = dir; fs.writeFileSync(path.join(dir, "GUIDE.md"), "A shop.\n") })
const ctx = () => ({ dir: path.dirname(pack), host: HOST })

test("a map is shown the way a person reads it: steps in words, how each is found, what is checked, risk, inputs, and the goal", () => {
  store.saveMap({ host: HOST, map: MAP, source: "generated" })
  const v = store.viewMap({ ...ctx(), name: "buy" })
  assert.equal(v.goal, "Buy the cheapest laptop"); assert.equal(v.source, "generated"); assert.equal(v.health, "new"); assert.equal(v.runs, 0)
  assert.deepEqual(v.inputs, [{ name: "query", ask: "What should I search for?", required: true }])
  assert.deepEqual(v.steps.map((s) => s.text), [
    "Go to https://panel.example.com/", 'Type {query} into "Search"', 'Click "Search"', 'Choose "15 inch" in "Size"',
    "AI step: Open the cheapest laptop", 'Click "Place order"', "You do this yourself: Enter your card yourself."])
  assert.equal(v.steps[1].how, "id #q"); assert.equal(v.steps[1].backups, 1)
  assert.equal(v.steps[2].expect, 'the title has "Results" and heading "Laptop B" shows')
  assert.equal(v.steps[5].risk, "buys"); assert.equal(v.steps[4].who, "ai"); assert.deepEqual(v.steps.map((s) => s.n), [1, 2, 3, 4, 5, 6, 7])
  assert.equal(v.suggestion, null); assert.equal(v.canUndo, false); assert.deepEqual(v.history, [])
  assert.deepEqual(store.viewMaps(ctx()).map((x) => x.name), ["buy"])
  assert.equal(store.viewMap({ ...ctx(), name: "ghost" }), null)
})

test("health and history show up: a map that was repaired is 'drifting', one that keeps failing is 'failing'", () => {
  const stored = store.loadMap({ ...ctx(), name: "buy" })
  const run = store.applyRun(stored, undefined, { status: "done", steps: [{ id: "go", status: "ok", attempts: [{ code: "OK", loc: 0 }] }], repairs: [{ id: "go", from: { id: "s" }, to: { id: "s2" }, grade: "A" }] }, "2026-12-17T10:00:00Z")
  fs.mkdirSync(path.join(pack, ".health"), { recursive: true }); fs.writeFileSync(path.join(pack, ".health", "buy.json"), JSON.stringify(run.stats))
  fs.writeFileSync(path.join(pack, "maps", "buy.map.json"), JSON.stringify(run.map))
  const v = store.viewMap({ ...ctx(), name: "buy" })
  assert.equal(v.health, "drifting"); assert.equal(v.runs, 1); assert.equal(v.ok, 1); assert.match(v.history[0].text, /^go was repaired: now found by id #s2; before: id #s$/)
  const bad = store.applyRun(run.map, run.stats, { status: "stopped", steps: [{ id: "go", status: "failed", reason: "x", attempts: [{ code: "TIMEOUT" }] }], repairs: [] })
  const bad2 = store.applyRun(bad.map, bad.stats, { status: "stopped", steps: [{ id: "go", status: "failed", reason: "x", attempts: [{ code: "TIMEOUT" }] }], repairs: [] })
  fs.writeFileSync(path.join(pack, ".health", "buy.json"), JSON.stringify(bad2.stats))
  assert.equal(store.viewMap({ ...ctx(), name: "buy" }).health, "failing")
})

test("rpc: list, then a waiting suggestion is accepted (with undo) or dismissed; only real packs are reachable", async () => {
  store.saveMap({ host: HOST, map: MAP, source: "user" }); fs.rmSync(path.join(pack, ".health"), { recursive: true, force: true })
  const listed = await rpc("maps:list", [pack]); assert.equal(listed.ok, true); assert.equal(listed.maps[0].source, "user")
  // what runAndLearn would have kept for a map that is the person's own
  const stored = store.loadMap({ ...ctx(), name: "buy" })
  const run = store.applyRun(stored, undefined, { status: "done", steps: [], repairs: [{ id: "buy", from: { role: "button", name: "Place order" }, to: { id: "po" }, grade: "A" }] })
  assert.equal(run.map, stored, "the person's map is not rewritten")
  fs.mkdirSync(path.join(pack, ".suggestions"), { recursive: true })
  fs.writeFileSync(path.join(pack, ".suggestions", "buy.json"), JSON.stringify({ at: new Date().toISOString(), note: "1 change learned from a finished run", changes: run.changes, map: run.suggestion.map }))
  const sug = (await rpc("maps:list", [pack])).maps[0].suggestion
  assert.equal(sug.changes.length, 1); assert.match(sug.changes[0].text, /^buy was repaired: now found by id #po; before: button "Place order"$/)
  const acc = await rpc("maps:suggestionAccept", [pack, "buy"]); assert.equal(acc.ok, true)
  let v = (await rpc("maps:list", [pack])).maps[0]; assert.equal(v.suggestion, null); assert.equal(v.canUndo, true); assert.equal(v.source, "user"); assert.equal(v.steps[5].how, "id #po")
  assert.equal((await rpc("maps:suggestionAccept", [pack, "buy"])).ok, false, "nothing waiting any more")
  const undo = await rpc("maps:restore", [pack, "buy"]); assert.equal(undo.ok, true)
  v = (await rpc("maps:list", [pack])).maps[0]; assert.equal(v.canUndo, false); assert.equal(v.steps[5].how, 'button "Place order"')
  assert.equal((await rpc("maps:restore", [pack, "buy"])).ok, false)
  fs.writeFileSync(path.join(pack, ".suggestions", "buy.json"), JSON.stringify({ at: "x", note: "n", changes: [], map: stored }))
  assert.equal((await rpc("maps:suggestionDismiss", [pack, "buy"])).ok, true); assert.equal((await rpc("maps:list", [pack])).maps[0].suggestion, null)
  for (const bad of ["/etc", path.join(pack, ".."), "", "panel.example.com"]) { const r = await rpc("maps:list", [bad]); assert.equal(r.ok, false, bad); assert.match(r.error, /Unknown pack/) }
  assert.equal((await rpc("maps:remove", ["/etc", "buy"])).ok, false)
})

test("rpc: delete removes the map and everything kept about it, and nothing else", async () => {
  store.saveMap({ host: HOST, map: { ...MAP, name: "other" }, source: "generated" })
  fs.mkdirSync(path.join(pack, ".health"), { recursive: true }); fs.writeFileSync(path.join(pack, ".health", "buy.json"), "{}")
  fs.mkdirSync(path.join(pack, ".prev"), { recursive: true }); fs.writeFileSync(path.join(pack, ".prev", "buy.map.json"), "{}")
  assert.equal((await rpc("maps:remove", [pack, "buy"])).ok, true)
  assert.deepEqual(store.listMaps(ctx()), ["other"]); assert.equal(fs.existsSync(path.join(pack, ".health", "buy.json")), false); assert.equal(fs.existsSync(path.join(pack, ".prev", "buy.map.json")), false)
  assert.equal(fs.readFileSync(path.join(pack, "GUIDE.md"), "utf8"), "A shop.\n", "the guide is untouched")
  assert.equal((await rpc("maps:remove", [pack, "../GUIDE"])).ok, true, "a name with dots and slashes is only ever a map name")
  assert.equal(fs.existsSync(path.join(pack, "GUIDE.md")), true)
})

test("a map edited in the Files tab becomes the person's, keeps its history, and must still be a valid map", () => {
  store.saveMap({ host: HOST, map: { ...MAP, name: "edit" }, source: "generated" })
  const f = path.join(pack, "maps", "edit.map.json"), cur = JSON.parse(fs.readFileSync(f, "utf8"))
  fs.writeFileSync(f, JSON.stringify({ ...cur, history: [{ at: "2026-01-01T00:00:00Z", step: "go", kind: "repair", to: { id: "x" } }] }))
  const edited = { ...cur, steps: cur.steps.map((s) => (s.id === "buy" ? { ...s, label: "Order now" } : s)), source: "generated" }
  packs.writePackFile(pack, "maps/edit.map.json", JSON.stringify(edited))
  const back = JSON.parse(fs.readFileSync(f, "utf8"))
  assert.equal(back.source, "user", "whatever the file said, an edit makes it the person's"); assert.equal(back.steps.find((s) => s.id === "buy").label, "Order now"); assert.equal(back.history.length, 1)
  assert.throws(() => packs.writePackFile(pack, "maps/edit.map.json", "{ nope"), /not valid JSON/)
  assert.throws(() => packs.writePackFile(pack, "maps/edit.map.json", JSON.stringify({ version: 1, name: "edit", steps: [] })), /not a valid map/)
  assert.equal(JSON.parse(fs.readFileSync(f, "utf8")).source, "user", "a refused edit leaves the file as it was")
  packs.writePackFile(pack, "GUIDE.md", "New guide.\n"); assert.equal(fs.readFileSync(path.join(pack, "GUIDE.md"), "utf8"), "New guide.\n")
})
