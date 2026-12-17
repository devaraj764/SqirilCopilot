import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { launch, chromePath } from "./cdp.mjs"
import { shopSite } from "./shop-site.mjs"
import * as store from "../packages/core/lib/sites/map-store.js"
import { compileFlow } from "../packages/core/lib/sites/flow-exec.js"
import * as flowHealth from "../packages/core/lib/sites/flow-health.js"
const sitePacks = await import("../packages/core/lib/sites/site-packs.js")

const skip = !chromePath() && "no Chromium found"
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "mapstore-"))
const CART = { role: "button", name: "Add to cart" }
const baseMap = (base = "https://shop.example.com", over = {}) => ({
  version: 1, name: "buy", host: "127.0.0.1", inputs: { query: { ask: "What to search for?" } },
  steps: [
    { id: "open", do: "navigate", url: `${base}/` },
    { id: "search", do: "type", target: { id: "q" }, alternates: [{ role: "textbox", name: "Search" }], label: "Search", text: "{query}" },
    { id: "go", do: "click", target: { id: "s" }, label: "Search", expect: { title_contains: "Results" } },
    { id: "pick", do: "click", target: { role: "link", name: "Laptop B" }, expect: { appears: { role: "heading", name: "Laptop B" } } },
    { id: "cart", do: "click", target: CART, label: "Add to cart", render: "ssr", expect: { text_contains: "In cart" } },
  ], ...over,
})
const stored = (over = {}) => ({ ...baseMap(), source: "generated", ...over })
const ok = (steps = []) => ({ status: "done", steps, repairs: [] })
const stepOk = (id, attempts = [{ via: "role+name", code: "OK", loc: 0 }]) => ({ id, status: "ok", attempts })

test("who is to blame: only a map that finds nothing or too much, or a page that never got where it should", () => {
  assert.equal(store.blame({ status: "done" }), false)
  assert.equal(store.blame({ status: "needs_user", steps: [] }), null)
  assert.equal(store.blame({ status: "invalid" }), null)
  const stopped = (attempts, reason = "x") => ({ status: "stopped", steps: [{ id: "a", status: "failed", reason, attempts }] })
  for (const code of ["NO_MATCH", "TIMEOUT", "AMBIGUOUS", "UNSUPPORTED", "MISMATCH"]) assert.equal(store.blame(stopped([{ code }])), true, code)
  for (const code of ["COVERED", "HIDDEN", "DISABLED", "STALE"]) assert.equal(store.blame(stopped([{ code }])), null, code + " is a passing state of the page")
  assert.equal(store.blame(stopped([{ code: "OK" }], "the page did not reach the expected state: x")), true)
  assert.equal(store.blame(stopped([], "the user did not approve a risky step")), null)
  assert.equal(store.blame({ status: "stopped", steps: [] }), null)
})

test("a repair from a finished run becomes the target and the old target is kept; a weak locator is only kept as an alternate; an unfinished run keeps nothing", () => {
  const repairs = [{ id: "cart", from: CART, to: { id: "cart" }, grade: "A", label: "Add to basket" }]
  const r = store.applyRun(stored(), undefined, { ...ok([stepOk("cart")]), repairs }, "2026-12-17T10:00:00Z")
  const cart = r.map.steps.find((s) => s.id === "cart")
  assert.deepEqual(cart.target, { id: "cart" }); assert.deepEqual(cart.alternates, [CART], "the old target is the first alternate"); assert.equal(cart.label, "Add to basket")
  assert.equal(r.map.history.length, 1); assert.equal(r.map.history[0].kind, "repair"); assert.equal(r.map.history[0].at, "2026-12-17T10:00:00Z")
  assert.equal(r.status, "drifting"); assert.equal(r.stats.runs, 1); assert.equal(r.stats.ok, 1); assert.equal(r.stats.lastChange, 1)
  const weak = store.applyRun(stored(), undefined, { ...ok(), repairs: [{ id: "cart", to: { text: "Add to basket" }, grade: "C" }] })
  const wc = weak.map.steps.find((s) => s.id === "cart"); assert.deepEqual(wc.target, CART, "a text-only locator is not made the target"); assert.deepEqual(wc.alternates[0], { text: "Add to basket" }); assert.equal(weak.changes[0].kind, "repair-kept-as-alternate")
  const unfinished = store.applyRun(stored(), undefined, { status: "stopped", steps: [{ id: "x", status: "failed", reason: "r", attempts: [] }], repairs })
  assert.equal(unfinished.map.steps.find((s) => s.id === "cart").target.name, "Add to cart"); assert.equal(unfinished.changes.length, 0); assert.match(unfinished.skipped[0], /did not finish/)
  const noStep = store.applyRun(stored(), undefined, { ...ok(), repairs: [{ id: "ghost", to: { id: "g" }, grade: "A" }] }); assert.equal(noStep.changes.length, 0)
})

test("what the AI brought is checked: a locator that would make an invalid map is dropped, not saved", () => {
  const r = store.applyRun(stored(), undefined, { ...ok(), repairs: [{ id: "cart", to: { id: "cart", onclick: "steal()" }, grade: "A" }] })
  assert.equal(r.changes.length, 0); assert.match(r.skipped[0], /did not make a valid map/); assert.equal(r.map.steps.find((s) => s.id === "cart").target.name, "Add to cart")
})

test("a person's map is never rewritten: the same change becomes a suggestion, and only the statistics move", () => {
  const mine = stored({ source: "user" })
  const r = store.applyRun(mine, undefined, { ...ok(), repairs: [{ id: "cart", from: CART, to: { id: "cart" }, grade: "A" }] })
  assert.equal(r.map, mine, "the stored map is returned as it was"); assert.equal(r.suggestion.map.steps.find((s) => s.id === "cart").target.id, "cart"); assert.equal(r.suggestion.changes.length, 1)
  assert.equal(r.stats.runs, 1)
})

test("an alternate that rescues the same step in two finished runs becomes the target", () => {
  const m = stored(); m.steps[4] = { ...m.steps[4], target: { role: "button", name: "Add to basket" }, alternates: [{ id: "cart" }] }
  const rescued = { ...ok([stepOk("cart", [{ code: "TIMEOUT", loc: 0 }, { code: "OK", loc: 1 }])]), repairs: [] }
  const one = store.applyRun(m, undefined, rescued)
  assert.equal(one.changes.length, 0); assert.equal(one.stats.steps.cart.viaAlt[1], 1)
  const two = store.applyRun(one.map, one.stats, rescued)
  const cart = two.map.steps.find((s) => s.id === "cart")
  assert.deepEqual(cart.target, { id: "cart" }); assert.deepEqual(cart.alternates, [{ role: "button", name: "Add to basket" }]); assert.equal(two.changes[0].kind, "promoted-alternate"); assert.deepEqual(two.stats.steps.cart.viaAlt, {})
  const targetOk = store.applyRun(two.map, two.stats, ok([stepOk("cart", [{ code: "OK", loc: 0 }])])); assert.equal(targetOk.changes.length, 0)
})

test("health: failing after two runs that were the map's fault, healthy again after one that finishes; waiting for the user changes nothing", () => {
  const bad = { status: "stopped", steps: [{ id: "cart", status: "failed", reason: "x", attempts: [{ code: "TIMEOUT" }] }], repairs: [] }
  let r = store.applyRun(stored(), undefined, bad); assert.equal(r.status, "healthy", "one failure is not yet failing"); assert.equal(r.stats.failStreak, 1)
  r = store.applyRun(r.map, r.stats, { status: "needs_user", steps: [], repairs: [] }); assert.equal(r.stats.failStreak, 1, "a question for the user is not a failure"); assert.equal(r.stats.runs, 2)
  r = store.applyRun(r.map, r.stats, bad); assert.equal(r.status, "failing"); assert.equal(r.stats.failStreak, 2)
  r = store.applyRun(r.map, r.stats, ok([stepOk("cart")])); assert.equal(r.status, "healthy"); assert.equal(r.stats.failStreak, 0)
  assert.equal(store.healthOf({ runs: 0 }), "new")
})

test("files: a valid map is saved with its owner, statistics stay beside it, a person's file is not given extra keys", () => {
  const dir = tmp()
  try {
    assert.throws(() => store.saveMap({ dir, host: "shop.example.com", map: { version: 1, name: "x", steps: [] } }), /not valid/)
    assert.throws(() => store.saveMap({ dir, host: "shop.example.com", map: baseMap(), source: "robot" }), /source must be/)
    assert.equal(store.saveMap({ dir, host: "www.Shop.example.com", map: baseMap(), source: "user" }), "buy")
    assert.deepEqual(store.listMaps({ dir, host: "shop.example.com" }), ["buy"])
    const m = store.loadMap({ dir, host: "shop.example.com", name: "buy" }); assert.equal(m.source, "user"); assert.equal(m.stats, undefined); assert.equal(Object.keys(m).includes("history"), false)
    assert.deepEqual(store.loadStats({ dir, host: "shop.example.com", name: "buy" }), { runs: 0, ok: 0, failStreak: 0, lastRun: null, lastChange: null, steps: {} })
    store.removeMap({ dir, host: "shop.example.com", name: "buy" }); assert.deepEqual(store.listMaps({ dir, host: "shop.example.com" }), [])
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test("a map written as flow lines: code-runnable forms where possible, plain sentences where a person or the AI is needed, and the flow runner agrees", () => {
  const m = baseMap("https://shop.example.com"); m.steps.push({ id: "ai", do: "click", who: "ai", goal: "Pick the cheapest delivery option" }, { id: "hand", do: "handoff", say: "Enter your card yourself." }, { id: "q", do: "ask", input: "city", question: "Which city?" })
  const lines = store.mapToFlowSteps(m)
  assert.deepEqual(lines.slice(0, 5), ["Go to https://shop.example.com/", 'Type {query} into "Search"', 'Click "Search"', 'Click "Laptop B"', 'Click "Add to cart"'])
  assert.deepEqual(lines.slice(5), ["Pick the cheapest delivery option", "Ask the user to do this themselves: Enter your card yourself.", "Ask the user: Which city?"])
  const c = compileFlow(lines.map((l, i) => `${i + 1}. ${l}`).join("\n"), { query: "laptop" })
  assert.deepEqual(c.steps.map((s) => s.tool), ["navigate", "type", "click", "click", "click"], "the flow runner understands every runnable line")
  assert.equal(c.stop.n, 6, "and stops exactly where the map needs the AI or the user")
  assert.deepEqual(store.mapToFlowSteps({ steps: [{ id: "a", do: "click", target: { id: "x" }, label: 'Say "hi"' }] }), ['Click "Say \'hi\'"'], "quotes cannot break a line")
})

test("store", { skip }, async (t) => {
  const site = shopSite(); const base = await site.start(); const page = await launch()
  t.after(() => { page.close(); site.stop() })
  const env = (o = {}) => ({ navigate: (u) => page.navigate(u), ...o })
  const IN = { query: "laptop" }
  const fresh = (over = {}) => ({ dir: tmp(), host: "127.0.0.1", name: "buy", wc: page.wc, inputs: IN, ...over })
  const gen = (c, source = "generated", map = baseMap(base)) => store.saveMap({ dir: c.dir, host: c.host, map, source })

  await t.test("a renamed button: the AI repairs it once, the map keeps the repair, and the next run needs no AI", async () => {
    const c = fresh(); site.rename(true); gen(c)
    const r1 = await store.runAndLearn({ ...c, env: env({ ai: () => ({ bundle: { id: "cart" } }) }) })
    assert.equal(r1.report.status, "done", JSON.stringify(r1.report)); assert.equal(r1.changes.length, 1); assert.equal(r1.status, "drifting")
    const saved = store.loadMap(c); const cart = saved.steps.find((s) => s.id === "cart")
    assert.deepEqual(cart.target, { id: "cart" }); assert.deepEqual(cart.alternates, [CART]); assert.equal(cart.label, "Add to basket", "the label follows the page's new wording"); assert.equal(saved.history.length, 1)
    const r2 = await store.runAndLearn({ ...c, env: env({ ai: () => { throw new Error("the AI must not be needed again") } }) })
    assert.equal(r2.report.status, "done", JSON.stringify(r2.report)); assert.equal(r2.changes.length, 0); assert.equal(r2.report.steps.find((s) => s.id === "cart").attempts.length, 1); assert.equal(r2.status, "healthy")
    const st = store.loadStats(c); assert.equal(st.runs, 2); assert.equal(st.ok, 2); assert.equal(JSON.stringify(saved).includes('"runs"'), false, "statistics are beside the map, not inside it")
    fs.rmSync(c.dir, { recursive: true, force: true })
  })

  await t.test("a person's map is left alone: the repair waits as a suggestion, and accepting it keeps the earlier map for undo", async () => {
    const c = fresh(); site.rename(true); gen(c, "user")
    const before = fs.readFileSync(path.join(c.dir, "127.0.0.1", "maps", "buy.map.json"), "utf8")
    const r = await store.runAndLearn({ ...c, env: env({ ai: () => ({ bundle: { id: "cart" } }) }) })
    assert.equal(r.report.status, "done"); assert.equal(r.suggestion.changes.length, 1)
    assert.equal(fs.readFileSync(path.join(c.dir, "127.0.0.1", "maps", "buy.map.json"), "utf8"), before, "the file is byte for byte what the person wrote")
    const s = store.getSuggestion(c); assert.match(s.note, /1 change learned from a finished run/); assert.equal(s.map.steps.find((x) => x.id === "cart").target.id, "cart")
    store.acceptSuggestion(c)
    assert.equal(store.loadMap(c).steps.find((x) => x.id === "cart").target.id, "cart"); assert.equal(store.loadMap(c).source, "user"); assert.equal(store.getSuggestion(c), null)
    assert.equal(fs.readFileSync(path.join(c.dir, "127.0.0.1", ".prev", "buy.map.json"), "utf8").includes("Add to cart"), true, "the earlier map is kept")
    assert.throws(() => store.acceptSuggestion(c), /no suggestion waiting/)
    await store.runAndLearn({ ...c, name: "buy", env: env({ ai: () => ({ bundle: { id: "cart" } }) }) })
    store.dismissSuggestion(c); assert.equal(store.getSuggestion(c), null)
    fs.rmSync(c.dir, { recursive: true, force: true })
  })

  await t.test("a locator that keeps being rescued by its alternate is made the target after two runs, with no AI at all", async () => {
    const c = fresh(); site.rename(false)
    const m = baseMap(base); m.steps[4] = { ...m.steps[4], target: { role: "button", name: "Add to basket" }, alternates: [{ id: "cart" }] }; gen(c, "generated", m)
    const never = env({ ai: () => { throw new Error("no AI") } })
    const a = await store.runAndLearn({ ...c, env: never }); assert.equal(a.report.status, "done", JSON.stringify(a.report)); assert.deepEqual(a.report.steps[4].attempts.map((x) => [x.code, x.loc]), [["TIMEOUT", 0], ["OK", 1]]); assert.equal(a.changes.length, 0)
    const b = await store.runAndLearn({ ...c, env: never }); assert.equal(b.changes[0].kind, "promoted-alternate"); assert.equal(store.loadMap(c).steps[4].target.id, "cart")
    const d = await store.runAndLearn({ ...c, env: never }); assert.deepEqual(d.report.steps[4].attempts.map((x) => [x.code, x.loc]), [["OK", 0]], "from now on the first try works")
    fs.rmSync(c.dir, { recursive: true, force: true })
  })

  await t.test("a map that keeps failing is marked failing, and a run that finishes clears it", async () => {
    const c = fresh(); site.rename(false)
    const m = baseMap(base); m.steps[4] = { ...m.steps[4], target: { role: "button", name: "Nowhere" }, on_fail: "stop" }; gen(c, "generated", m)
    const r1 = await store.runAndLearn({ ...c, env: env() }); assert.equal(r1.report.status, "stopped"); assert.equal(r1.status, "healthy")
    const r2 = await store.runAndLearn({ ...c, env: env() }); assert.equal(r2.status, "failing", "two of the map's own failures in a row")
    gen(c); const r3 = await store.runAndLearn({ ...c, env: env() }); assert.equal(r3.report.status, "done", JSON.stringify(r3.report)); assert.equal(r3.status, "healthy")
    const q = await store.runAndLearn({ ...c, inputs: {}, env: env() }); assert.equal(q.report.status, "needs_user"); assert.equal(store.loadStats(c).failStreak, 0)
    await assert.rejects(store.runAndLearn({ ...c, name: "ghost", env: env() }), /There is no map "ghost"/)
    fs.rmSync(c.dir, { recursive: true, force: true })
  })

  await t.test("flows follow the map by suggestion only: the flow file is never overwritten, the text carries the new wording, and a second suggestion is not piled on", async () => {
    const c = fresh(); site.rename(true); gen(c)
    const md = `1. Go to ${base}/\n2. Type {query} into "Search"\n3. Click "Search"\n4. Click "Laptop B"\n5. Click "Add to cart"\n`
    const pack = sitePacks.saveNewFlow("https://shop.example.com/", "buy-laptop", md, "Buy a laptop")
    const file = `${pack.dir}/flows/buy-laptop.md`; const before = fs.readFileSync(file, "utf8")
    const r = await store.runAndLearn({ ...c, env: env({ ai: () => ({ bundle: { id: "cart" } }) }), flow: { packPath: pack.dir, flowName: "buy-laptop" } })
    assert.equal(r.flow.suggested, true, JSON.stringify(r.flow))
    assert.equal(fs.readFileSync(file, "utf8"), before, "the flow file itself is untouched")
    const s = flowHealth.getSuggestion(pack.dir, "buy-laptop"); assert.match(s.text, /Click "Add to basket"/); assert.doesNotMatch(s.text, /Click "Add to cart"/); assert.equal(s.old.trim(), before.trim())
    const again = store.suggestFlowUpdate({ packPath: pack.dir, flowName: "buy-laptop", map: store.loadMap(c) }); assert.equal(again.suggested, false); assert.match(again.why, /already waiting/)
    // accepting goes through the flow system's own checks and undo
    sitePacks.acceptSuggestion(pack.dir, "buy-laptop"); assert.match(fs.readFileSync(file, "utf8"), /Click "Add to basket"/)
    flowHealth.clearSuggestion(pack.dir, "buy-laptop")
    const same = store.suggestFlowUpdate({ packPath: pack.dir, flowName: "buy-laptop", map: store.loadMap(c) }); assert.equal(same.suggested, false); assert.match(same.why, /already says this/)
    assert.equal(store.suggestFlowUpdate({ packPath: pack.dir, flowName: "ghost", map: store.loadMap(c) }).suggested, false)
    fs.rmSync(c.dir, { recursive: true, force: true })
  })
})
