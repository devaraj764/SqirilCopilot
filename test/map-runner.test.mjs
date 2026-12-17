import test from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { launch, chromePath } from "./cdp.mjs"
import { runMap } from "../packages/core/lib/sites/map-runner.js"

const skip = !chromePath() && "no Chromium found"

const SHOP = `<!doctype html><title>Shop</title><body><h1>Shop</h1>
<label>Search <input id="q"></label><button id="s">Search</button><div id="out"></div>
<script>
window.__clicks = 0;
document.getElementById('s').onclick = function () { setTimeout(function () { document.title = 'Results'; document.getElementById('out').innerHTML = '<ul id="list"><li><a href="#/p/1">Laptop A</a></li><li><a href="#/p/2">Laptop B</a></li></ul>' }, 300) };
window.onhashchange = function () { var id = location.hash.slice(-1); setTimeout(function () { document.getElementById('out').innerHTML = '<h2>Laptop ' + (id === '1' ? 'A' : 'B') + '</h2><button id="cart">Add to cart</button><p id="msg"></p>'; document.getElementById('cart').onclick = function () { window.__clicks++; document.getElementById('msg').textContent = 'In cart' } }, 200) };
</script>`
const PAGES = {
  "/": SHOP,
  "/secret": `<!doctype html><title>Pay</title><label>Card number <input name="card-number" id="cn"></label><button>Continue</button>`,
  "/dup": `<!doctype html><title>Dup</title><main><button>Save</button></main><div role="dialog" aria-label="Settings"><button onclick="document.title='saved-in-dialog'">Save</button></div>`,
  "/order": `<!doctype html><title>Order</title><script>window.__ordered=0</script><button id="po" onclick="window.__ordered++">Place order</button><button id="ok">Fine</button>`,
  "/cover": `<!doctype html><title>Cover</title><script>window.__clicks=0</script><div style="position:relative;width:120px;height:40px"><button id="b" style="width:120px;height:40px" onclick="window.__clicks++">Go</button><div id="ov" style="position:absolute;left:0;top:0;right:0;bottom:0"></div></div><script>setTimeout(function(){document.getElementById('ov').remove()},500)</script>`,
  "/late": `<!doctype html><title>Late</title><div id="x"></div><script>setTimeout(function(){document.getElementById('x').innerHTML='<button id="late" onclick="document.title=\\'late-clicked\\'">Late one</button>'},800)</script>`,
}

let server, base, page
const setup = async () => {
  server = http.createServer((q, r) => { const html = PAGES[q.url.split("?")[0]]; r.statusCode = html ? 200 : 404; r.setHeader("content-type", "text/html"); r.end(html || "") })
  await new Promise((r) => server.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${server.address().port}`
  page = await launch()
}
const teardown = () => { page?.close(); server?.close() }

const T = (b) => ({ ...b })
const shopMap = (over = {}) => ({
  version: 1, name: "Buy a laptop", render: "csr", inputs: { query: { ask: "What to search for?" }, product: { ask: "Which product?" } },
  steps: [
    { id: "open", do: "navigate", url: `${base}/`, expect: { title_contains: "Shop" } },
    { id: "search", do: "type", target: { role: "textbox", name: "Search" }, text: "{query}" },
    { id: "go", do: "click", target: { role: "button", name: "Search" }, expect: { appears: { role: "list" }, title_contains: "Results" } },
    { id: "pick", do: "click", target: { role: "link", name: "{product}" }, expect: { appears: { role: "heading", name: "{product}" } } },
    { id: "cart", do: "click", target: { role: "button", name: "Add to cart" }, risk: "buys", expect: { text_contains: "In cart" } },
  ], ...over,
})
const envOf = (o = {}) => {
  const calls = { ask: [], ai: [], confirm: [], navigate: [] }
  return { calls, navigate: async (u) => { calls.navigate.push(u); await page.navigate(u) },
    ...(o.ask ? { ask: async (q) => { calls.ask.push(q); return o.ask(q) } } : {}),
    ...(o.ai ? { ai: async (c) => { calls.ai.push(c); return o.ai(c) } } : {}),
    ...(o.confirm ? { confirm: async (c) => { calls.confirm.push(c); return o.confirm(c) } } : {}) }
}
const probe = (js) => page.wc.executeJavaScript(js)
const INPUTS = { query: "laptop", product: "Laptop B" }

test("runner", { skip }, async (t) => {
  await setup(); t.after(teardown)

  await t.test("a whole task runs by code alone: no AI, no questions, one approval for the purchase", async () => {
    const env = envOf({ confirm: () => true })
    const r = await runMap(shopMap(), { wc: page.wc, env, inputs: INPUTS })
    assert.equal(r.status, "done", JSON.stringify(r))
    assert.deepEqual(r.steps.map((s) => s.status), ["ok", "ok", "ok", "ok", "ok"])
    assert.equal(env.calls.ai.length, 0); assert.equal(env.calls.ask.length, 0)
    assert.equal(env.calls.confirm.length, 1); assert.match(env.calls.confirm[0].question, /"cart".*buys something/)
    assert.equal(await probe("window.__clicks"), 1); assert.equal(await probe("document.getElementById('msg').textContent"), "In cart")
    assert.equal(r.steps[3].after.title, "Results", "the answer carries what the page did"); assert.equal(r.repairs.length, 0)
  })

  await t.test("a risky step does nothing until the user approves: no approver, or a no, leaves the page untouched", async () => {
    const none = await runMap(shopMap(), { wc: page.wc, env: envOf(), inputs: INPUTS })
    assert.equal(none.status, "needs_user"); assert.equal(none.stoppedAt, "cart"); assert.match(none.reason, /needs approval/)
    assert.equal(await probe("window.__clicks"), 0, "nothing was clicked"); assert.equal(none.resume.from, 4)
    const no = await runMap(shopMap(), { wc: page.wc, env: envOf({ confirm: () => false }), inputs: INPUTS })
    assert.equal(no.status, "stopped"); assert.equal(no.steps.at(-1).status, "declined"); assert.equal(await probe("window.__clicks"), 0)
  })

  await t.test("a click that sounds risky asks even when the map did not say so", async () => {
    const m = shopMap(); delete m.steps[4].risk; m.steps[4].target = { role: "button", name: "Add to cart" }; m.steps[4].text = undefined
    m.steps[4].target.name = "Add to cart"; m.steps.push({ id: "danger", do: "click", target: { role: "button", name: "Place order" }, on_fail: "stop" })
    const env = envOf({ confirm: () => true })
    const r = await runMap(m, { wc: page.wc, env, inputs: INPUTS })
    assert.equal(r.steps.at(-1).id, "danger"); assert.equal(env.calls.confirm.length, 1, "only the Place order step asks"); assert.match(env.calls.confirm[0].reason, /"Place order" sounds like/)
  })

  await t.test("a risky click is recognised even when its locator is only an id, or the AI chose it: the element's own name is looked up first", async () => {
    const m = (target, extra = { on_fail: "stop" }) => ({ version: 1, name: "o", steps: [{ id: "open", do: "navigate", url: `${base}/order` }, { id: "go", do: "click", target, ...extra }] })
    const byId = await runMap(m({ id: "po" }), { wc: page.wc, env: envOf() })
    assert.equal(byId.status, "needs_user"); assert.match(byId.reason, /"Place order" sounds like/); assert.equal(await probe("window.__ordered"), 0, "nothing was clicked")
    const approved = await runMap(m({ id: "po" }), { wc: page.wc, env: envOf({ confirm: () => true }) })
    assert.equal(approved.status, "done", JSON.stringify(approved)); assert.equal(await probe("window.__ordered"), 1)
    // a harmless step whose locator misses: the AI points at the risky button by id, and that still asks
    const ai = envOf({ ai: () => ({ bundle: { id: "po" } }) })
    const viaAi = await runMap(m({ role: "button", name: "Nope" }, {}), { wc: page.wc, env: { ...ai, navigate: (u) => page.navigate(u) } })
    assert.equal(viaAi.status, "needs_user", "the AI's choice went through the approval too"); assert.match(viaAi.reason, /needs approval/); assert.equal(await probe("window.__ordered"), 0)
  })

  await t.test("a locator that is not found falls to the alternate, with no AI call", async () => {
    const m = shopMap(); m.steps[4] = { id: "cart", do: "click", target: { role: "button", name: "Add to basket" }, alternates: [{ id: "cart" }], risk: "buys", expect: { text_contains: "In cart" } }
    const env = envOf({ confirm: () => true, ai: () => { throw new Error("the AI must not be called") } })
    const r = await runMap(m, { wc: page.wc, env, inputs: INPUTS })
    assert.equal(r.status, "done", JSON.stringify(r)); assert.deepEqual(r.steps[4].attempts.map((a) => a.code), ["TIMEOUT", "OK"], "on a client-rendered step the first locator got its wait, then the alternate"); assert.equal(await probe("window.__clicks"), 1)
  })

  await t.test("a renamed button: the AI only chooses a locator, code does the click, and the repair is reported, not saved", async () => {
    const m = shopMap(); m.steps[4].target = { role: "button", name: "Add to basket" }
    const env = envOf({ confirm: () => true, ai: (c) => { assert.equal(c.step.id, "cart"); assert.equal(c.code, "TIMEOUT"); assert.match(c.page, /<page_map/); return { bundle: { id: "cart" } } } })
    const r = await runMap(m, { wc: page.wc, env, inputs: INPUTS })
    assert.equal(r.status, "done", JSON.stringify(r)); assert.equal(env.calls.ai.length, 1); assert.equal(await probe("window.__clicks"), 1)
    assert.deepEqual(r.repairs.map((x) => [x.id, x.to, x.grade]), [["cart", { id: "cart" }, "A"]]); assert.deepEqual(r.repairs[0].from, { role: "button", name: "Add to basket" })
    assert.equal(env.calls.confirm.length, 1, "the AI's choice still went through the approval")
  })

  await t.test("two matches: the AI is shown the candidates and picks by region", async () => {
    const m = { version: 1, name: "Save", steps: [{ id: "open", do: "navigate", url: `${base}/dup` }, { id: "save", do: "click", target: { role: "button", name: "Save" } }] }
    const env = envOf({ ai: (c) => { assert.equal(c.code, "AMBIGUOUS"); assert.equal(c.candidates.length, 2); return { bundle: { role: "button", name: "Save", landmark: "dialog" } } } })
    const r = await runMap(m, { wc: page.wc, env })
    assert.equal(r.status, "done", JSON.stringify(r)); assert.equal(await probe("document.title"), "saved-in-dialog")
  })

  await t.test("the AI can ask the user, skip an optional step, or stop; a refusal to guess ends the run", async () => {
    const m = () => ({ version: 1, name: "n", steps: [{ id: "open", do: "navigate", url: `${base}/dup` }, { id: "find", do: "click", who: "ai", goal: "open the settings", optional: true }] })
    const skipped = await runMap(m(), { wc: page.wc, env: envOf({ ai: () => ({ skip: true }) }) })
    assert.equal(skipped.status, "done"); assert.equal(skipped.steps[1].status, "skipped")
    const asked = []; const env = envOf({ ai: (c) => (c.answer ? { bundle: { role: "button", name: "Save", landmark: "dialog" } } : { ask: "Which Save do you mean?" }), ask: (q) => { asked.push(q); return "the one in the dialog" } })
    const r = await runMap({ ...m(), steps: [m().steps[0], { id: "find", do: "click", who: "ai", goal: "press Save" }] }, { wc: page.wc, env })
    assert.equal(r.status, "done", JSON.stringify(r)); assert.equal(asked[0].question, "Which Save do you mean?"); assert.equal(r.answers.find_answer, "the one in the dialog")
    const stop = await runMap(m(), { wc: page.wc, env: envOf({ ai: () => ({ stop: true, reason: "no settings here" }) }) })
    assert.equal(stop.status, "stopped"); assert.match(stop.reason, /no settings here/, "when the AI says stop, the run stops and says why")
  })

  await t.test("a secret field is never typed: the user is asked to do it, and the field stays empty", async () => {
    const m = { version: 1, name: "Pay", steps: [{ id: "open", do: "navigate", url: `${base}/secret` }, { id: "card", do: "type", target: { role: "textbox", name: "Card number" }, text: "4111111111111111" }] }
    const env = envOf({ ask: (q) => { assert.equal(q.kind, "handoff"); return "done" } })
    const r = await runMap(m, { wc: page.wc, env })
    assert.equal(r.status, "done", JSON.stringify(r)); assert.match(r.steps[1].note, /user filled in a secret field/); assert.equal(await probe("document.getElementById('cn').value"), "")
    const nobody = await runMap(m, { wc: page.wc, env: envOf() }); assert.equal(nobody.status, "needs_user")
    const cancel = await runMap(m, { wc: page.wc, env: envOf({ ask: () => "cancel" }) }); assert.equal(cancel.status, "stopped")
  })

  await t.test("missing inputs: the run says what it needs, then resumes with the answers", async () => {
    const first = await runMap(shopMap(), { wc: page.wc, env: envOf({ confirm: () => true }) })
    assert.equal(first.status, "needs_user"); assert.deepEqual(first.needs.map((n) => n.input), ["query", "product"]); assert.equal(first.steps.length, 0, "nothing ran")
    const asked = envOf({ ask: (q) => (q.input === "query" ? "laptop" : "Laptop B"), confirm: () => true })
    const r = await runMap(shopMap(), { wc: page.wc, env: asked })
    assert.equal(r.status, "done", JSON.stringify(r)); assert.deepEqual(r.answers, { query: "laptop", product: "Laptop B" })
  })

  await t.test("a step whose expectation is not met is never repeated: the user is asked, or the run waits for them", async () => {
    const m = shopMap(); m.steps[4].expect = { text_contains: "Order shipped", within: 300 }
    const none = await runMap(m, { wc: page.wc, env: envOf({ confirm: () => true }), inputs: INPUTS })
    assert.equal(none.status, "needs_user"); assert.match(none.reason, /expectation not met: text does not contain "order shipped"/); assert.equal(await probe("window.__clicks"), 1, "clicked once and not again")
    const carry = await runMap(m, { wc: page.wc, env: envOf({ confirm: () => true, ask: (q) => { assert.equal(q.code, "EXPECT"); return "continue" } }), inputs: INPUTS })
    assert.equal(carry.status, "done"); assert.match(carry.steps[4].note, /the user chose to continue/); assert.equal(await probe("window.__clicks"), 1)
    const stop = await runMap(m, { wc: page.wc, env: envOf({ confirm: () => true, ask: () => "stop" }), inputs: INPUTS })
    assert.equal(stop.status, "stopped"); assert.match(stop.reason, /did not reach the expected state/)
  })

  await t.test("a covered element is tried again before anything is done, and then clicked exactly once", async () => {
    const m = { version: 1, name: "c", steps: [{ id: "open", do: "navigate", url: `${base}/cover` }, { id: "go", do: "click", target: { role: "button", name: "Go" }, retries: 3 }] }
    const r = await runMap(m, { wc: page.wc, env: envOf() })
    assert.equal(r.status, "done", JSON.stringify(r)); const codes = r.steps[1].attempts.map((a) => a.code)
    assert.equal(codes[0], "COVERED"); assert.equal(codes.at(-1), "OK"); assert.equal(await probe("window.__clicks"), 1)
  })

  await t.test("a page that draws late is waited for by the step's render mark", async () => {
    const m = (render) => ({ version: 1, name: "l", steps: [{ id: "open", do: "navigate", url: `${base}/late` }, { id: "late", do: "click", render, target: { role: "button", name: "Late one" }, on_fail: "stop" }] })
    const csr = await runMap(m("csr"), { wc: page.wc, env: envOf() }); assert.equal(csr.status, "done", JSON.stringify(csr)); assert.equal(await probe("document.title"), "late-clicked")
    const ssr = await runMap(m("ssr"), { wc: page.wc, env: envOf() }); assert.equal(ssr.status, "stopped", "an ssr mark waits only 0.5 s, so a button drawn at 0.8 s is not found"); assert.equal(ssr.steps[1].attempts[0].code, "TIMEOUT")
  })

  await t.test("user steps: a confirm, a handoff, and an ask each wait for the user; nobody there means the run stops, not guesses", async () => {
    const m = { version: 1, name: "u", steps: [{ id: "open", do: "navigate", url: `${base}/` }, { id: "ok", do: "confirm", question: "Start the order?" }, { id: "hand", do: "handoff", say: "Log in yourself." }, { id: "who", do: "ask", input: "city", question: "Which city?" }] }
    const all = await runMap(m, { wc: page.wc, env: envOf({ confirm: () => true, ask: (q) => (q.kind === "handoff" ? "done" : "Berlin") }) })
    assert.equal(all.status, "done"); assert.equal(all.answers.city, "Berlin")
    const nobody = await runMap(m, { wc: page.wc, env: envOf() }); assert.equal(nobody.status, "needs_user"); assert.equal(nobody.stoppedAt, "ok"); assert.equal(nobody.resume.from, 1)
    const resumed = await runMap(m, { wc: page.wc, env: envOf({ confirm: () => true, ask: (q) => (q.kind === "handoff" ? "done" : "Berlin") }), from: 1 }); assert.equal(resumed.status, "done"); assert.equal(resumed.steps.length, 3, "it picked up at step 1")
  })

  await t.test("the budget stops a long run and says where to resume; an invalid map is refused before anything runs", async () => {
    const r = await runMap(shopMap({ budget: { steps: 2 } }), { wc: page.wc, env: envOf({ confirm: () => true }), inputs: INPUTS })
    assert.equal(r.status, "stopped"); assert.match(r.reason, /step budget \(2\)/); assert.equal(r.resume.from, 2); assert.equal(r.steps.length, 2)
    const bad = await runMap({ version: 1, name: "x", steps: [{ id: "a", do: "click" }] }, { wc: page.wc, env: envOf() })
    assert.equal(bad.status, "invalid"); assert.match(bad.errors[0], /needs a target/); assert.equal(bad.steps.length, 0)
  })

  await t.test("nobody to ask and nothing found: the run stops with needs_user and touches nothing", async () => {
    const m = { version: 1, name: "n", steps: [{ id: "open", do: "navigate", url: `${base}/dup` }, { id: "x", do: "click", target: { role: "button", name: "Nonexistent" } }] }
    const r = await runMap(m, { wc: page.wc, env: envOf() }); assert.equal(r.status, "needs_user"); assert.match(r.reason, /nobody to ask/)
    const asked = await runMap(m, { wc: page.wc, env: envOf({ ask: () => "skip" }) }); assert.equal(asked.status, "done"); assert.equal(asked.steps[1].status, "skipped")
    const stopped = await runMap(m, { wc: page.wc, env: envOf({ ask: () => "stop" }) }); assert.equal(stopped.status, "stopped")
  })
})
