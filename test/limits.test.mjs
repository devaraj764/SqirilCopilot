import test from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { launch, chromePath } from "./cdp.mjs"
import { pageLimits, limitsText, METHODS } from "../packages/core/lib/browser/limits.js"
import { actElement } from "../packages/core/lib/browser/act.js"
import { listCandidates, formatCandidates } from "../packages/core/lib/browser/candidates.js"
import { resolveElement } from "../packages/core/lib/browser/resolve.js"
import { scoutPage } from "../packages/core/lib/browser/scout.js"
import { runMap } from "../packages/core/lib/sites/map-runner.js"

const skip = !chromePath() && "no Chromium found"
const serve = async (html) => { const s = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(typeof html === "function" ? html(s) : html) }); await new Promise((r) => s.listen(0, "127.0.0.1", r)); return s }
const url = (s) => `http://127.0.0.1:${s.address().port}/`
const kinds = (res) => res.findings.map((f) => f.kind).sort()

test("limits: what locators cannot reach is found by code, with why and which way in", { skip }, async (t) => {
  const far = await serve('<button id="far">Far button</button>')
  const main = await serve(`<!doctype html><title>Limits</title><body><main>
    <button id="plain">Plain button</button>
    <canvas id="game" width="300" height="100"></canvas>
    <iframe srcdoc="<button>Inside same-origin frame</button>" width="300" height="80"></iframe>
    <iframe src="http://127.0.0.1:${far.address().port}/" width="300" height="80"></iframe>
    <iframe src="https://www.google.com/recaptcha/api2/anchor?k=x" width="300" height="80"></iframe>
    <div id="open"></div>
    <div contenteditable="true" role="textbox" aria-label="Rich editor" style="min-height:40px">x</div>
    <input type="file" aria-label="Upload file">
    <div class="h-captcha" style="width:100px;height:40px">c</div>
  </main><script>document.getElementById('open').attachShadow({ mode: 'open' }).innerHTML = '<button>Open shadow button</button>'</script>`)
  const page = await launch()
  t.after(() => { page.close(); main.close(); far.close() })
  await page.navigate(url(main)); await new Promise((r) => setTimeout(r, 400))

  await t.test("every kind of limit is reported once, with its reach and a method that exists", async () => {
    const res = await pageLimits(page.wc)
    assert.deepEqual(kinds(res), ["canvas", "captcha", "cross-origin-frame", "file-input"])
    for (const f of res.findings) { assert.ok(METHODS.has(f.method), f.kind + " names a real method"); assert.ok(f.why.length > 10); assert.ok(f.count >= 1) }
    assert.equal(res.findings.find((f) => f.kind === "captcha").count, 2, "a captcha frame and a captcha widget")
    assert.equal(res.findings.find((f) => f.kind === "captcha").method, "user")
    assert.equal(res.findings.find((f) => f.kind === "file-input").reach, "partial")
    assert.equal(res.findings.find((f) => f.kind === "canvas").method, "coordinates")
  })

  await t.test("the text the AI reads says it plainly, and a plain page says there is nothing", async () => {
    const txt = limitsText(await pageLimits(page.wc))
    assert.match(txt, /^<page_limits url="http:\/\/127.0.0.1:\d+\/">/); assert.match(txt, /canvas x1 \(reach: none\)/); assert.match(txt, /Way in: upload-tool \(upload_file\)/)
    const plain = await serve("<!doctype html><button>Ok</button>"); await page.navigate(url(plain)); plain.close()
    assert.match(limitsText(await pageLimits(page.wc)), /no known limits/)
    await page.navigate(url(main))
  })

  await t.test("what resolve cannot see really is out of its reach (the report is not guessing); what it walks into is not reported", async () => {
    assert.equal((await resolveElement(page.wc, { role: "button", name: "Far button" })).code, "NO_MATCH", "a frame from another site cannot be read by script")
    for (const name of ["Open shadow button", "Inside same-origin frame", "Plain button"]) assert.equal((await resolveElement(page.wc, { role: "button", name })).code, "OK", name)
  })

  await t.test("a file input is never clicked and names the tool that can; a rich editor is typed into like a person types", async () => {
    const f = await actElement(page.wc, { name: "Upload file" }, { kind: "click" })
    assert.equal(f.code, "UNSUPPORTED"); assert.equal(f.acted, false); assert.equal(f.method, "upload-tool")
    const e = await actElement(page.wc, { role: "textbox", name: "Rich editor" }, { kind: "type", text: "hi" })
    assert.equal(e.ok, true, JSON.stringify(e)); assert.equal(e.verified, true)
    assert.equal(await page.wc.executeJavaScript("document.querySelector('[contenteditable]').textContent"), "hi", "the editor's old text was replaced")
  })

  await t.test("the candidate list marks them, so the planner is told before it chooses", async () => {
    const l = await listCandidates(page.wc)
    assert.deepEqual(l.items.filter((c) => c.limit).map((c) => c.limit).sort(), ["file-input"])
    assert.match(formatCandidates(l), /a file input: use the upload tool/); assert.match(formatCandidates(l), /an editor: typing works/)
    assert.equal(l.items.find((c) => c.name === "Rich editor").editable, true)
  })

  await t.test("page_map's note is true: it does not look inside frames, the snapshot tool does", async () => {
    const m = await scoutPage(page.wc)
    assert.match(m, /canvas element\(s\): their contents are not elements; use a screenshot and click_at/); assert.match(m, /this map and resolve do not look inside frames; the snapshot tool does/)
  })

  await t.test("the report is read-only: the page is the same afterwards", async () => {
    const before = await page.wc.executeJavaScript("document.documentElement.outerHTML.length")
    await pageLimits(page.wc); await pageLimits(page.wc)
    assert.equal(await page.wc.executeJavaScript("document.documentElement.outerHTML.length"), before)
  })
})

test("runner: where code cannot go the run hands over with the tool to use, and a captcha goes to the user", { skip }, async (t) => {
  const far = await serve('<button id="far">Far</button>')
  const main = await serve(`<!doctype html><title>H</title><body>
    <button id="plain" onclick="window.__plain=1">Plain</button>
    <iframe src="http://127.0.0.1:${far.address().port}/" width="200" height="60"></iframe>
    <input type="file" aria-label="Upload file" id="up">`)
  const cap = await serve(`<!doctype html><title>C</title><body><button id="plain">Plain</button><div class="g-recaptcha" style="width:100px;height:40px">c</div>`)
  const plainOnly = await serve(`<!doctype html><title>P</title><body><button id="plain">Plain</button>`)
  const page = await launch()
  t.after(() => { page.close(); main.close(); far.close(); cap.close(); plainOnly.close() })
  const env = (o = {}) => ({ navigate: (u) => page.navigate(u), ...o })
  const map = (base, step) => ({ version: 1, name: "h", steps: [{ id: "open", do: "navigate", url: base }, step] })

  await t.test("a file input: handed over to the upload tool, nothing clicked, and the AI is not asked for another locator", async () => {
    let asked = 0
    const r = await runMap(map(url(main), { id: "up", do: "click", target: { id: "up" } }), { wc: page.wc, env: env({ ai: () => { asked++; return null } }) })
    assert.equal(r.status, "handover", JSON.stringify(r)); assert.equal(r.handover.method, "upload-tool"); assert.match(r.handover.tools, /upload_file/); assert.equal(asked, 0)
    assert.equal(r.stoppedAt, "up"); assert.equal(r.resume.from, 1, "run this step again from here"); assert.equal(r.after.from, 2, "or carry on after doing it by hand"); assert.equal(r.ok, false)
    assert.ok(r.handover.limits.some((f) => f.kind === "file-input"))
  })

  await t.test("an element inside a frame from another site: not found by code, and no AI, so the agent takes over with the frame tools", async () => {
    const r = await runMap(map(url(main), { id: "in", do: "click", target: { role: "button", name: "Far" } }), { wc: page.wc, env: env() })
    assert.equal(r.status, "handover", JSON.stringify(r)); assert.equal(r.handover.method, "frame-tools"); assert.match(r.reason, /frame \(x1\)/)
    assert.equal(r.steps.at(-1).attempts.at(-1).code, "TIMEOUT", "the attempts still say what code saw (nothing matched within the wait)")
  })

  await t.test("the AI is told the limits, may name a way in the page really needs, and is refused one it does not", async () => {
    let seen = ""
    const good = await runMap(map(url(main), { id: "in", do: "click", target: { role: "button", name: "Far" } }), { wc: page.wc, env: env({ ai: (q) => { seen = q.limits; return { use: "frame-tools", why: "the button is in a frame" } } }) })
    assert.equal(good.status, "handover"); assert.equal(good.handover.method, "frame-tools"); assert.match(good.reason, /the button is in a frame/); assert.match(seen, /<page_limits/); assert.match(seen, /frame x1/)
    const bad = await runMap(map(url(main), { id: "in", do: "click", target: { role: "button", name: "Far" } }), { wc: page.wc, env: env({ ai: () => ({ use: "coordinates" }) }) })
    assert.equal(bad.status, "stopped", JSON.stringify(bad)); assert.match(bad.reason, /does not call for/)
    const made = await runMap(map(url(main), { id: "in", do: "click", target: { id: "plain" }, on_fail: "ai" }), { wc: page.wc, env: env({ ai: () => ({ use: "upload-tool" }) }) })
    assert.equal(made.status, "done", "a step that works never reaches the AI")
  })

  await t.test("a missing element on a plain page is still an ordinary failure, not a handover", async () => {
    const r = await runMap(map(url(plainOnly), { id: "x", do: "click", target: { role: "button", name: "Nowhere" } }), { wc: page.wc, env: env() })
    assert.equal(r.status, "needs_user", JSON.stringify(r)); assert.match(r.reason, /TIMEOUT/)
    const s = await runMap(map(url(plainOnly), { id: "x", do: "click", target: { role: "button", name: "Nowhere" }, on_fail: "stop" }), { wc: page.wc, env: env() })
    assert.equal(s.status, "stopped")
  })

  await t.test("a captcha always goes to the user, never to a tool; and a map that says skip still skips", async () => {
    const r = await runMap(map(url(cap), { id: "x", do: "click", target: { role: "button", name: "Nowhere" } }), { wc: page.wc, env: env({ ai: () => ({ use: "coordinates" }) }) })
    assert.equal(r.status, "needs_user", JSON.stringify(r)); assert.match(r.reason, /captcha/)
    const sk = await runMap(map(url(cap), { id: "x", do: "click", target: { role: "button", name: "Nowhere" }, on_fail: "skip" }), { wc: page.wc, env: env() })
    assert.equal(sk.status, "done")
  })
})
