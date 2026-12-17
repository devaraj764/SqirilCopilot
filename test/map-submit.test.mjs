import test from "node:test"
import assert from "node:assert/strict"
import { launch, chromePath } from "./cdp.mjs"
import { actElement } from "../packages/core/lib/browser/act.js"
import { validateMap, riskOf } from "../packages/core/lib/sites/site-map.js"
const skip = chromePath() ? false : "no Chromium"

test("a map step can press Enter after typing; a field that only searches is not risky, one that may send is", () => {
  const m = (label, submit = true) => ({ version: 1, name: "t", steps: [{ id: "a", do: "type", target: { id: "q" }, label, text: "{x}", ...(submit ? { submit: true } : {}) }], inputs: { x: { ask: "?" } } })
  const v = validateMap(m("Search")); assert.equal(v.ok, true, JSON.stringify(v.errors)); assert.equal(v.map.steps[0].submit, true)
  assert.equal(validateMap(m("Search", false)).map.steps[0].submit, undefined)
  assert.equal(riskOf(v.map.steps[0], v.map.steps[0].target), "")
  assert.match(riskOf(validateMap(m("Message")).map.steps[0], { id: "q" }), /may send what was typed/)
  assert.equal(riskOf(validateMap(m("Message", false)).map.steps[0], { id: "q" }), "", "no Enter, nothing sent")
})

test("typing with submit: Enter is pressed like a person would, a page that handles the key itself is respected, and a plain field just gets the key events", { skip }, async () => {
  const page = await launch(); try {
    await page.navigate("data:text/html," + encodeURIComponent(`<form id=f onsubmit="event.preventDefault();document.title='submitted:'+document.getElementById('q').value"><input id=q aria-label="Search"></form>
      <input id=free aria-label="Quick find"><input id=own aria-label="Own handler"><script>document.getElementById('own').addEventListener('keydown',e=>{ if(e.key==='Enter'){ e.preventDefault(); document.title='own:'+e.target.value } }); document.getElementById('free').addEventListener('keydown',e=>{ if(e.key==='Enter') document.title='free:'+e.target.value })</script>`))
    const title = () => page.wc.executeJavaScript("document.title")
    let r = await actElement(page.wc, { id: "q" }, { kind: "type", text: "laptop", submit: true })
    assert.equal(r.code, "OK"); assert.equal(r.submitted, true); assert.equal(await title(), "submitted:laptop")
    await actElement(page.wc, { id: "free" }, { kind: "type", text: "abc", submit: true }); assert.equal(await title(), "free:abc")
    await actElement(page.wc, { id: "own" }, { kind: "type", text: "mine", submit: true }); assert.equal(await title(), "own:mine")
    r = await actElement(page.wc, { id: "q" }, { kind: "type", text: "no enter" }); assert.equal(r.submitted, undefined); assert.equal(await title(), "own:mine", "without submit nothing is pressed")
  } finally { page.close() }
})

test("a click that loads another page counts as done, as a change of page, instead of failing because the page went away", { skip }, async () => {
  const http = await import("node:http")
  const server = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(q.url === "/next" ? "<title>next</title>" : `<button id=go onclick="location.href='/next'">Go</button>`) })
  await new Promise((x) => server.listen(0, "127.0.0.1", x)); const base = `http://127.0.0.1:${server.address().port}`
  const page = await launch(); try {
    await page.navigate(base + "/")
    const r = await actElement(page.wc, { id: "go" }, { kind: "click" })
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.acted, true); assert.equal(r.changed, true); assert.equal(r.navigated, true)
    await new Promise((x) => setTimeout(x, 400)); assert.equal(await page.wc.executeJavaScript("document.title"), "next")
  } finally { page.close(); server.close() }
})
