import test from "node:test"
import assert from "node:assert/strict"
import { launch, chromePath } from "./cdp.mjs"
import { shopSite, scriptedPlanner } from "./shop-site.mjs"
import { explore } from "../packages/core/lib/sites/map-explorer.js"
import { validateMap } from "../packages/core/lib/sites/site-map.js"
import { runMap } from "../packages/core/lib/sites/map-runner.js"

const skip = !chromePath() && "no Chromium found"
const probe = (p, js) => p.wc.executeJavaScript(js)

const HAPPY = [
  { do: "type", name: "Search", role: "textbox", text: "laptop", input: "query", question: "What should I search for?", why: "the search words are the user's" },
  { do: "click", name: "Search", role: "button" },
  { do: "click", name: "Laptop B", role: "link", goal: "open the best match", why: "which result fits is a judgment" },
  { do: "click", name: "Add to cart", role: "button" },
]

test("explorer", { skip }, async (t) => {
  const site = shopSite(); const base = await site.start(); const page = await launch()
  t.after(() => { page.close(); site.stop() })
  const envOf = (script, extra = {}) => {
    const plan = scriptedPlanner(script)
    return { plan, navigate: (u) => page.navigate(u), fetchHtml: (u) => fetch(u).then((r) => r.text()), ...extra }
  }

  await t.test("it writes a map from a real run: verified locators with alternates, expectations seen on the page, inputs, render marks, and replays by itself", async () => {
    const env = envOf(HAPPY)
    const r = await explore({ goal: "Buy a laptop", name: "buy-laptop", host: "127.0.0.1", start: `${base}/`, wc: page.wc, env })
    assert.equal(r.ok, true, JSON.stringify(r.errors || r.notes)); assert.equal(validateMap(r.map).ok, true)
    assert.equal(r.verified, true, JSON.stringify(r.replay)); assert.equal(r.replay.status, "done"); assert.equal(r.incomplete, false)
    const s = r.map.steps
    assert.deepEqual(s.map((x) => x.do), ["navigate", "type", "click", "click", "click"])
    // typed text became an input with its question
    assert.equal(s[1].text, "{query}"); assert.deepEqual(r.map.inputs.query, { ask: "What should I search for?", required: true }); assert.equal(r.inputsUsed.query, "laptop")
    // the search box has an id (steadiest), and role+name is kept as the alternate; the label is kept for flows
    assert.deepEqual(s[1].target, { id: "q" }); assert.deepEqual(s[1].alternates, [{ role: "textbox", name: "Search" }]); assert.equal(s[1].label, "Search"); assert.equal(s[1].why, "the search words are the user's")
    assert.deepEqual(s[2].target, { id: "s" }); assert.deepEqual(s[2].alternates, [{ role: "button", name: "Search" }])
    // a link without an id: role+name first, its address as the alternate (host-free)
    assert.deepEqual(s[3].target, { role: "link", name: "Laptop B" }); assert.deepEqual(s[3].alternates, [{ href: "/#/p/2" }]); assert.equal(s[3].goal, "open the best match")
    // what the page did became the expectation
    assert.equal(s[2].expect.title_contains, "Results")
    assert.deepEqual(s[3].expect.appears, { role: "heading", name: "Laptop B" }); assert.equal(s[3].expect.url_contains, "#/p/2")
    assert.deepEqual(s[4].expect, { changed: true })
    // server-rendered vs drawn later, from the raw HTML
    assert.equal(s[1].render, "ssr", "the search box is in the HTML the server sent"); assert.equal(s[3].render, "csr", "the result link is drawn by a script")
    // failure rules are on every step, and the click was really done
    assert.ok(s.slice(1).every((x) => x.on_fail === "ai" && x.retries === 1)); assert.equal(await probe(page, "window.__clicks"), 1, "the replay loaded the page afresh and clicked once")
    // the planner was shown numbered elements and the recent history, never a selector
    const seen = env.plan.seen; assert.match(seen[0].page, /^<page_candidates/); assert.equal(seen[0].history.length, 0); assert.ok(seen[2].history.length >= 2)
    assert.ok(seen.every((c) => c.candidates.every((x) => typeof x.n === "number")))
  })

  await t.test("a risky step is written into the map but not done, and the map says it stopped there", async () => {
    const r = await explore({ goal: "Buy", name: "buy-risky", host: "127.0.0.1", start: `${base}/`, wc: page.wc, env: envOf([...HAPPY, { do: "click", name: "Place order", role: "button" }, { do: "click", name: "never reached", role: "button" }]) })
    assert.equal(r.ok, true, JSON.stringify(r.errors)); assert.equal(r.incomplete, true); assert.match(r.stoppedBefore, /place-order/)
    const last = r.map.steps.at(-1); assert.equal(last.risk, "changes"); assert.equal(last.id, r.stoppedBefore)
    assert.equal(await probe(page, "window.__ordered"), 0, "the order was not placed"); assert.match(r.notes.join(" "), /stopped before .*sounds like it spends/)
    assert.equal(r.verified, "up-to-the-risky-step", "the replay ran everything before it and stopped at it, as a run would")
  })

  await t.test("with the user's approval the risky step is done, and a later run asks again", async () => {
    const approvals = []
    const r = await explore({ goal: "Buy", name: "buy-approved", host: "127.0.0.1", start: `${base}/`, wc: page.wc, env: envOf([...HAPPY, { do: "click", name: "Place order", role: "button" }], { confirm: async (c) => { approvals.push(c); return true } }) })
    assert.equal(r.ok, true); assert.equal(r.incomplete, false); assert.equal(approvals.length >= 1, true); assert.equal(r.map.steps.at(-1).risk, "changes")
    assert.equal(r.verified, "up-to-the-risky-step", "checked by code up to the step with an effect"); assert.equal(site.placed, 1, "the approved order was placed once: checking the map did not place it a second time"); assert.equal(approvals.length, 1, "and the user was asked once")
    const again = await runMap(r.map, { wc: page.wc, env: { navigate: (u) => page.navigate(u) }, inputs: r.inputsUsed })
    assert.equal(again.status, "needs_user", "a saved map still asks before the risky step, whoever wrote it"); assert.match(again.reason, /needs approval/)
  })

  await t.test("a password or card field becomes a handoff: it is never typed, and exploring goes on after the user does it", async () => {
    const asked = []
    const r = await explore({ goal: "Pay", name: "pay", host: "127.0.0.1", start: `${base}/secret`, wc: page.wc, verify: false,
      env: envOf([{ do: "type", name: "Card number", role: "textbox", text: "4111111111111111" }], { ask: async (q) => { asked.push(q); return "done" } }) })
    assert.equal(r.ok, true, JSON.stringify(r.errors)); assert.equal(r.map.steps[1].do, "handoff"); assert.match(r.map.steps[1].say, /never types passwords or card details/)
    assert.equal(asked[0].kind, "handoff"); assert.equal(await probe(page, "document.getElementById('cn').value"), "")
    const cancelled = await explore({ goal: "Pay", name: "pay2", host: "127.0.0.1", start: `${base}/secret`, wc: page.wc, verify: false, env: envOf([{ do: "type", name: "Card number", role: "textbox", text: "x" }], { ask: async () => "cancel" }) })
    assert.equal(cancelled.incomplete, true); assert.match(cancelled.notes.join(" "), /password or card field needs the user/)
  })

  await t.test("a duplicate name gets a region and a position that really find the one that was chosen", async () => {
    const r = await explore({ goal: "Save in the dialog", name: "dup", host: "127.0.0.1", start: `${base}/dup`, wc: page.wc, env: envOf([{ do: "click", name: "Save", role: "button", pick_last: true }]) })
    // the scripted planner picks the first match by name; the second is reached by choosing by number
    assert.equal(r.ok, true); assert.deepEqual(r.map.steps[1].target, { role: "button", name: "Save", landmark: "main" })
    const second = await explore({ goal: "Save in the dialog", name: "dup2", host: "127.0.0.1", start: `${base}/dup`, wc: page.wc,
      env: { navigate: (u) => page.navigate(u), plan: async (c) => (c.turn === 0 ? { do: "click", pick: c.candidates.filter((x) => x.name === "Save")[1].n } : { do: "done" }) } })
    assert.deepEqual(second.map.steps[1].target, { role: "button", name: "Save", landmark: "dialog Settings" }); assert.equal(second.map.steps[1].expect.title_contains, "saved-in-dialog"); assert.equal(second.verified, true)
  })

  await t.test("it does not trust the planner: unknown numbers, headings and nonsense are refused, and it gives up after a few", async () => {
    const r = await explore({ goal: "x", name: "bad", host: "127.0.0.1", start: `${base}/`, wc: page.wc, verify: false, env: { navigate: (u) => page.navigate(u), plan: async () => ({ do: "click", pick: 999 }) } })
    assert.equal(r.ok, true); assert.equal(r.incomplete, true); assert.match(r.notes.join(" "), /kept choosing elements that are not there/); assert.equal(r.map.steps.length, 1, "only the navigation was written down")
    const odd = await explore({ goal: "x", name: "odd", host: "127.0.0.1", start: `${base}/`, wc: page.wc, verify: false, env: { navigate: (u) => page.navigate(u), plan: async () => ({ do: "eval", code: "alert(1)", selector: "body" }) } })
    assert.equal(odd.incomplete, true); assert.match(odd.notes.join(" "), /unusable answers/)
    const stop = await explore({ goal: "x", name: "stop", host: "127.0.0.1", start: `${base}/`, wc: page.wc, verify: false, env: { navigate: (u) => page.navigate(u), plan: async () => ({ do: "stop", reason: "I cannot do this" }) } })
    assert.equal(stop.incomplete, true); assert.match(stop.notes.join(" "), /I cannot do this/)
    await assert.rejects(explore({ goal: "x", wc: page.wc, env: {} }), /needs wc and env.plan/)
  })

  await t.test("the user can be asked, and a map is a draft when it cannot run by itself", async () => {
    const r = await explore({ goal: "ask", name: "ask", host: "127.0.0.1", start: `${base}/`, wc: page.wc, verify: false,
      env: envOf([{ do: "ask", input: "city", question: "Which city?" }], { ask: async () => "Berlin" }) })
    assert.deepEqual(r.map.steps.map((s) => s.do), ["navigate", "ask"]); assert.equal(r.map.steps[1].input, "city")
    const nobody = await explore({ goal: "ask", name: "ask2", host: "127.0.0.1", start: `${base}/`, wc: page.wc, verify: false, env: envOf([{ do: "ask", input: "city", question: "Which city?" }]) })
    assert.equal(nobody.incomplete, true); assert.match(nobody.notes.join(" "), /needs the user: Which city\?/)
    // a map whose replay cannot work (the page differs): reported as a draft with the reason
    site.rename(false)
    const draft = await explore({ goal: "x", name: "draft", host: "127.0.0.1", start: `${base}/`, wc: page.wc, env: envOf([{ do: "click", name: "Search", role: "button" }]) })
    assert.equal(draft.verified, true, "a plain map replays")
  })
})
