import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { launch, chromePath } from "./cdp.mjs"
import { PageTools } from "../packages/core/lib/browser/page-tools.js"
const skip = chromePath() ? false : "no Chromium"

// A chat list whose rows react only to a REAL mouse (a trusted event), as some apps do; a row that reacts to anything; a button that does something nobody can see.
const PAGE = `<!doctype html><title>Chats</title><body><div id=list>
<div role=row id=picky tabindex=-1 style="padding:10px;cursor:pointer">Deva (You)</div>
<div role=row id=easy style="padding:10px;cursor:pointer">Easy chat</div>
<button id=quiet>Quiet</button></div><div id=shown></div>
<script>window.__n={picky:0,easy:0,quiet:0};
picky.addEventListener('mousedown',(e)=>{ if(!e.isTrusted) return; __n.picky++; shown.textContent='Opened: Deva (You)' });
easy.addEventListener('click',()=>{ __n.easy++; shown.textContent='Opened: Easy chat' });
quiet.addEventListener('click',()=>{ __n.quiet++ })</script>`

test("a click that changes nothing is noticed: a row that needs a real mouse is clicked again as one, a button is not clicked twice", { skip }, async () => {
  const server = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(PAGE) }); await new Promise((x) => server.listen(0, "127.0.0.1", x))
  const base = `http://127.0.0.1:${server.address().port}`, rec = await launch()
  try {
    let url = "about:blank"
    const wc = { executeJavaScript: (s) => rec.wc.executeJavaScript(s), getURL: () => url, isLoading: () => false, async refreshState() { return {} }, getTitle: () => "", sendInputEvent: (e) => rec.wc.sendInputEvent(e) }
    const browser = { wc: () => wc, sync: async () => {}, listTabs: () => [{ url }], isBlank: () => true, isInternal: () => false, switchTab: async () => true, newTab: async (u) => { await rec.navigate(u); url = u } }
    const tools = new PageTools(browser); tools.startRun()
    await tools.navigate(base + "/"); await tools.snapshot().catch(() => {})
    const idOf = async (sel) => Number(await rec.wc.executeJavaScript(`document.querySelector(${JSON.stringify(sel)}).getAttribute('data-sqiril-id')`))
    const n = () => rec.wc.executeJavaScript("JSON.stringify(__n)").then(JSON.parse)

    const picky = await tools.click(await idOf("#picky"))
    assert.match(picky, /repeated as a real mouse click/); assert.equal((await n()).picky, 1); assert.equal(await rec.wc.executeJavaScript("shown.textContent"), "Opened: Deva (You)")

    const easy = await tools.click(await idOf("#easy"))
    assert.equal(easy, `Clicked [${await idOf("#easy")}]`, "it worked the first time: nothing more is said or done"); assert.equal((await n()).easy, 1, "clicked once")

    const quiet = await tools.click(await idOf("#quiet"))
    assert.match(quiet, /did not change after the click/); assert.doesNotMatch(quiet, /click_at/, "a button is not told to try coordinates"); assert.equal((await n()).quiet, 1, "a button is never clicked twice")
  } finally { rec.close(); server.close() }
})
