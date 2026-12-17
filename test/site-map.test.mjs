import test from "node:test"
import assert from "node:assert/strict"
import { validateMap, fillText, fillBundle, riskOf, renderKind, MAX_STEPS } from "../packages/core/lib/sites/site-map.js"

const good = () => ({
  version: 1, name: "Find a laptop", host: "shop.example.com", render: "csr",
  inputs: { query: { ask: "What should I search for?" } },
  steps: [
    { id: "open", do: "navigate", url: "https://shop.example.com/", expect: { title_contains: "Shop" } },
    { id: "search", do: "type", target: { role: "searchbox", name: "Search" }, alternates: [{ testid: "search-input" }], text: "{query}", expect: { appears: { role: "list" }, within: 4000 } },
    { id: "pick", do: "click", who: "ai", goal: "open the best matching result", why: "which result fits is a judgment" },
    { id: "buy", do: "click", target: { role: "button", name: "Add to cart" }, risk: "buys" },
    { id: "pay", do: "handoff", say: "Enter your card details yourself, then say done." },
  ],
})

test("a good map is accepted and cleaned: defaults filled, who derived, unknown keys dropped", () => {
  const m = { ...good(), junk: 1 }; m.steps[0].extra = "x"
  const v = validateMap(m)
  assert.deepEqual(v.errors, []); assert.equal(v.ok, true)
  assert.equal(v.map.junk, undefined); assert.equal(v.map.steps[0].extra, undefined)
  assert.deepEqual(v.map.steps.map((s) => s.who), ["code", "code", "ai", "code", "user"])
  assert.deepEqual(v.map.steps.map((s) => s.on_fail), ["ai", "ai", "ask", "ai", "stop"], "code steps ask the AI, AI steps ask the user, user steps stop")
  assert.equal(v.map.steps[1].retries, 1); assert.deepEqual(v.map.budget, { steps: 100, ms: 180000 })
  assert.deepEqual(v.map.steps[1].alternates, [{ testid: "search-input" }])
})

test("a bad map says what to fix, in plain words, for each problem", () => {
  const bad = (edit) => { const m = good(); edit(m); return validateMap(m).errors.join(" | ") }
  assert.match(bad((m) => { m.version = 2 }), /version must be 1/)
  assert.match(bad((m) => { m.name = "" }), /name is required/)
  assert.match(bad((m) => { m.steps = [] }), /at least one step/)
  assert.match(bad((m) => { m.steps[1].id = "open" }), /"open" is used twice/)
  assert.match(bad((m) => { m.steps[0].do = "teleport" }), /do must be one of/)
  assert.match(bad((m) => { delete m.steps[3].target }), /needs a target/)
  assert.match(bad((m) => { m.steps[3].target = { landmark: "main", nth: 1 } }), /at least one of testid, id, role, name, href, text/)
  assert.match(bad((m) => { m.steps[3].target = { role: "button", onclick: "x" } }), /unknown locator field onclick/)
  assert.match(bad((m) => { delete m.steps[2].goal }), /AI step needs a goal/)
  assert.match(bad((m) => { m.steps[0].url = "javascript:alert(1)" }), /navigate needs an https/)
  assert.match(bad((m) => { m.steps[0].url = "file:///etc/passwd" }), /navigate needs an https/)
  assert.match(bad((m) => { m.steps[3].risk = "explodes" }), /risk must be one of/)
  assert.match(bad((m) => { m.steps[3].on_fail = "panic" }), /on_fail must be one of/)
  assert.match(bad((m) => { m.steps[3].retries = 9 }), /retries must be 0 to 3/)
  assert.match(bad((m) => { m.steps[4].who = "code" }), /always the user's/)
  assert.match(bad((m) => { m.steps[3].who = "user" }), /cannot be the user's step/)
  assert.match(bad((m) => { m.steps[4].do = "navigate"; m.steps[4].who = "ai" }), /only click, type, select, check, hover, wait_for can be an AI step/)
  assert.match(bad((m) => { m.steps[1].text = "{nope}" }), /\{nope\} is not an input/)
  assert.match(bad((m) => { m.steps[1].expect = { within: 5 } }), /within must be 100 to 15000/)
  assert.match(bad((m) => { m.steps[1].expect = { vibes: "good" } }), /unknown field vibes/)
  assert.match(bad((m) => { m.budget = { steps: 5000 } }), /budget.steps/)
  assert.match(bad((m) => { m.steps = Array.from({ length: MAX_STEPS + 1 }, (_, i) => ({ id: "s" + i, do: "wait_for", target: { id: "x" } })) }), /at most 200 steps/)
  assert.equal(validateMap(null).ok, false); assert.equal(validateMap([]).ok, false)
})

test("a secret can never be an input: the map must hand it to the user", () => {
  const m = good(); m.inputs.password = { ask: "Your password?", secret: true }
  assert.match(validateMap(m).errors.join(" "), /never types secrets\. Use a handoff step/)
})

test("an ask step defines its input for the steps after it, but not before it", () => {
  const ok = { version: 1, name: "n", steps: [{ id: "who", do: "ask", input: "city", question: "Which city?" }, { id: "go", do: "navigate", url: "https://x.example/{city}" }] }
  assert.deepEqual(validateMap(ok).errors, [])
  const before = { version: 1, name: "n", steps: [{ id: "go", do: "navigate", url: "https://x.example/{city}" }, ok.steps[0]] }
  assert.match(validateMap(before).errors.join(" "), /\{city\} is not an input/)
})

test("placeholders are filled from the answers, in text and in locators, and a missing one is named", () => {
  assert.deepEqual(fillText("Hello {Name}, {name}!", { name: "Ada" }), { text: "Hello Ada, Ada!" })
  assert.deepEqual(fillText("a {x} b", {}), { missing: "x" })
  assert.deepEqual(fillText("a {x} b", { x: "" }), { missing: "x" }, "an empty answer counts as missing")
  assert.deepEqual(fillBundle({ role: "link", name: "{product}", nth: 1 }, { product: "Laptop" }), { bundle: { role: "link", name: "Laptop", nth: 1 } })
  assert.deepEqual(fillBundle({ name: "{product}" }, {}), { missing: "product" })
  assert.deepEqual(fillBundle(null), { bundle: null })
})

test("a step needs approval when it says it is risky, or when a click's name sounds risky and nothing was declared", () => {
  assert.match(riskOf({ do: "click", risk: "buys" }, { name: "Next" }), /buys something/)
  assert.match(riskOf({ do: "click" }, { name: "Delete account" }), /"Delete account" sounds like/)
  assert.match(riskOf({ do: "click" }, { role: "button", name: "Place order" }), /sounds like/)
  assert.equal(riskOf({ do: "click" }, { name: "Next page" }), "")
  assert.equal(riskOf({ do: "type" }, { name: "Send to" }), "", "typing into a field called Send is not the risky act")
  assert.equal(riskOf({ do: "click" }, null), "")
})

test("render kind: found in the HTML the server sent means ssr, drawn later by a script means csr", () => {
  const ssr = `<html><body><h1>Shop</h1><button id="buy" data-testid="buy-btn">Add to cart</button><a href="/pricing">Pricing</a></body></html>`
  const csr = `<html><body><div id="root"></div><script>document.getElementById('root').innerHTML='<button id="buy" data-testid="buy-btn">Add to cart</button><a href="/pricing">Pricing</a>'</script></body></html>`
  for (const b of [{ id: "buy" }, { testid: "buy-btn" }, { name: "Add to cart" }, { href: "/pricing" }]) {
    assert.equal(renderKind(ssr, b), "ssr", JSON.stringify(b)); assert.equal(renderKind(csr, b), "csr", JSON.stringify(b))
  }
  assert.equal(renderKind(ssr, { role: "button" }), "unknown"); assert.equal(renderKind(ssr, null), "unknown")
})

test("a click whose locator is only an id is still recognised as risky, from the step's label", () => {
  assert.match(riskOf({ do: "click", label: "Place order" }, { id: "po" }), /"Place order" sounds like/)
  assert.match(riskOf({ do: "click", label: "Delete account" }, { testid: "x" }), /sounds like/)
  assert.equal(riskOf({ do: "click", label: "Next" }, { id: "n" }), "")
})
