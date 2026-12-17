import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { launch, chromePath } from "./cdp.mjs"
import { PageTools } from "../packages/core/lib/browser/page-tools.js"
import { readElements } from "../packages/core/lib/browser/elements.js"
const skip = chromePath() ? false : "no Chromium"

// A chat box as chat apps make it: Enter SENDS the message, Shift+Enter starts a new line.
const PAGE = `<!doctype html><title>Chat</title><body>
<div id=box role=textbox aria-label="Type a message" contenteditable=true style="border:1px solid #888;min-height:40px;width:600px"></div>
<p id=note>some other text that is long: ${"lorem ipsum ".repeat(40)}</p>
<script>window.sent=[];
box.addEventListener('keydown',(e)=>{ if(e.key!=='Enter') return; e.preventDefault();
  if(e.shiftKey){ document.execCommand('insertLineBreak'); return }
  window.sent.push(box.innerText); box.innerHTML='' })</script>`

const LINES = Array.from({ length: 7 }, (_, i) => `${i + 1}. ${"Invoice check number ".repeat(10).trim()} line ${i + 1}, with €74.844,40 and a final full stop.`)
const MESSAGE = LINES.join("\n")

test("a long message of several lines goes into a chat box in ONE call, as new lines and never as a send, and reading the box back shows all of it", { skip }, async () => {
  assert.ok(MESSAGE.length > 1400, "the message is longer than the old 1000-character read")
  const server = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(PAGE) }); await new Promise((x) => server.listen(0, "127.0.0.1", x))
  const base = `http://127.0.0.1:${server.address().port}`, rec = await launch()
  try {
    let url = "about:blank"
    const wc = { executeJavaScript: (s) => rec.wc.executeJavaScript(s), getURL: () => url, isLoading: () => false, async refreshState() { return {} }, getTitle: () => "", sendInputEvent: (e) => rec.wc.sendInputEvent(e), insertText: (t) => rec.wc.insertText(t) }
    const browser = { wc: () => wc, sync: async () => {}, listTabs: () => [{ url }], isBlank: () => true, isInternal: () => false, switchTab: async () => true, newTab: async (u) => { await rec.navigate(u); url = u } }
    const tools = new PageTools(browser); tools.startRun()
    await tools.navigate(base + "/"); await tools.snapshot().catch(() => {})
    const id = Number(await rec.wc.executeJavaScript("document.querySelector('#box').getAttribute('data-sqiril-id')"))

    const said = await tools.type(id, MESSAGE)
    await rec.wc.flush()
    assert.equal(await rec.wc.executeJavaScript("sent.length"), 0, "no line break was sent as Enter: nothing was sent")
    const inBox = await rec.wc.executeJavaScript("document.querySelector('#box').innerText")
    assert.deepEqual(inBox.split("\n").map((l) => l.trim()).filter(Boolean), LINES, "every line is in the box, in order, as its own line")
    assert.doesNotMatch(said, /not exactly what was typed/, "the result does not claim the box differs, so there is nothing to retype")

    // The read-back the agent does afterwards: the whole message, no cut-off.
    const back = await readElements(wc, { selector: "#box", max_text: 1200 })
    assert.ok(back.includes(LINES[6].slice(-40)), "the last line is in the read")
    assert.doesNotMatch(back, /more characters not shown/, "a text box is read whole")

    // Anything else that is cut says so, with how much, instead of just stopping.
    const cut = await readElements(wc, { selector: "#note", max_text: 100 })
    assert.match(cut, /…\[\d+ more characters not shown; read again with a larger max_text\]/)
  } finally { rec.close(); server.close() }
})
