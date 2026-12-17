import test from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { launch, chromePath } from "./cdp.mjs"
import { resolveElement } from "../packages/core/lib/browser/resolve.js"
import { actElement } from "../packages/core/lib/browser/act.js"
import { listCandidates, bundlesFor } from "../packages/core/lib/browser/candidates.js"
import { pageLimits } from "../packages/core/lib/browser/limits.js"
import { runMap } from "../packages/core/lib/sites/map-runner.js"
const skip = chromePath() ? false : "no Chromium"

// One page with the same kinds of control in four places: the page, an open shadow root, a shadow root inside a shadow root, and a same-origin frame (with a shadow root of its own).
const FRAME = `<!doctype html><title>f</title><button onclick="parent.__log.push('frame-button')">Frame button</button><input aria-label="Frame field"><div id=fh></div>
<script>var s=document.getElementById('fh').attachShadow({mode:'open'});s.innerHTML='<button id=fsb>Frame shadow button</button>';s.getElementById('fsb').onclick=function(){parent.__log.push('frame-shadow')}</script>`
const PAGE = (far) => `<!doctype html><title>Deep</title><body><main>
<button onclick="__log.push('page-button')">Page button</button><input aria-label="Page field">
<button onclick="__log.push('page-save')">Save</button>
<div id=host></div><div id=outer></div>
<iframe id=fr srcdoc="${FRAME.replace(/"/g, "&quot;")}" width=400 height=120></iframe>
<iframe src="${far}" width=200 height=60></iframe></main>
<script>
window.__log=[];
var h=document.getElementById('host').attachShadow({mode:'open'});
h.innerHTML='<button id=sb>Shadow button</button><input aria-label="Shadow field"><button id=save2>Save</button><div id=cover style="position:relative"><button id=under>Covered shadow</button><div style="position:absolute;inset:0"></div></div>';
h.getElementById('sb').onclick=function(){__log.push('shadow-button')}; h.getElementById('save2').onclick=function(){__log.push('shadow-save')};
var o=document.getElementById('outer').attachShadow({mode:'open'}); o.innerHTML='<div id=mid></div>';
var m=o.getElementById('mid').attachShadow({mode:'open'}); m.innerHTML='<button id=deep>Nested shadow button</button>'; m.getElementById('deep').onclick=function(){__log.push('nested')};
</script>`

test("resolve, act and the candidate list reach open shadow roots (nested too) and same-origin frames, like the page", { skip }, async () => {
  const far = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end("<button>Far button</button>") }) // another origin: another port
  await new Promise((x) => far.listen(0, "127.0.0.1", x))
  const server = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(PAGE(`http://127.0.0.1:${far.address().port}/`)) })
  await new Promise((x) => server.listen(0, "127.0.0.1", x)); const base = `http://127.0.0.1:${server.address().port}`
  const page = await launch(); try {
    await page.navigate(base + "/"); await new Promise((x) => setTimeout(x, 400))
    const log = () => page.wc.executeJavaScript("window.__log.slice()")
    for (const name of ["Page button", "Shadow button", "Nested shadow button", "Frame button", "Frame shadow button"]) { const r = await resolveElement(page.wc, { role: "button", name }); assert.equal(r.code, "OK", `${name}: ${JSON.stringify(r)}`) }
    assert.equal((await resolveElement(page.wc, { role: "button", name: "Far button" })).code, "NO_MATCH", "a frame from another site is still out of reach")
    for (const name of ["Page button", "Shadow button", "Nested shadow button", "Frame button", "Frame shadow button"]) { const r = await actElement(page.wc, { name }, { kind: "click" }); assert.equal(r.ok, true, `${name}: ${JSON.stringify(r)}`) }
    assert.deepEqual(await log(), ["page-button", "shadow-button", "nested", "frame-button", "frame-shadow"], "each click reached its own control")
    // typing, in the page, a shadow root and a frame
    for (const [name, sel] of [["Page field", "document.querySelector('input')"], ["Shadow field", "document.getElementById('host').shadowRoot.querySelector('input')"], ["Frame field", "document.getElementById('fr').contentDocument.querySelector('input')"]]) {
      const r = await actElement(page.wc, { name }, { kind: "type", text: `hello ${name}` }); assert.equal(r.ok, true, `${name}: ${JSON.stringify(r)}`); assert.equal(r.verified, true)
      assert.equal(await page.wc.executeJavaScript(`${sel}.value`), `hello ${name}`)
    }
    // the same name in two places is ambiguous, and a region or a position settles it
    const two = await resolveElement(page.wc, { role: "button", name: "Save" }); assert.equal(two.code, "AMBIGUOUS", JSON.stringify(two)); assert.equal(two.count, 2)
    const nth = await actElement(page.wc, { role: "button", name: "Save", nth: 1 }, { kind: "click" }); assert.equal(nth.ok, true, JSON.stringify(nth)); assert.equal((await log()).at(-1), "shadow-save")
    // something on top of a control inside a shadow root is seen as covering it
    assert.equal((await resolveElement(page.wc, { name: "Covered shadow" })).code, "COVERED")
    // the numbered list says where each one is, and a bundle made from it finds the same one
    const l = await listCandidates(page.wc), byName = (n) => l.items.find((c) => c.name === n)
    assert.equal(byName("Page button").place, ""); assert.equal(byName("Shadow button").place, "shadow"); assert.equal(byName("Frame button").place, "frame"); assert.equal(byName("Nested shadow button").place, "shadow")
    const b = bundlesFor(byName("Shadow button"), l.items)[0].bundle; assert.equal((await resolveElement(page.wc, b)).code, "OK")
    // the limits report no longer lists them; the frame from another site is still listed
    const lim = (await pageLimits(page.wc)).findings.map((f) => f.kind); assert.deepEqual(lim, ["cross-origin-frame"])
    // and a saved map runs through all of it by itself
    const map = { version: 1, name: "deep", steps: [{ id: "a", do: "type", target: { name: "Shadow field" }, text: "via map" }, { id: "b", do: "click", target: { name: "Nested shadow button" } }, { id: "c", do: "click", target: { name: "Frame shadow button" } }] }
    const run = await runMap(map, { wc: page.wc, env: { navigate: (u) => page.navigate(u) } }); assert.equal(run.status, "done", JSON.stringify(run).slice(0, 400))
    assert.equal(await page.wc.executeJavaScript("document.getElementById('host').shadowRoot.querySelector('input').value"), "via map")
  } finally { page.close(); server.close(); far.close() }
})
