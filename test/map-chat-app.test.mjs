import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { launch, chromePath } from "./cdp.mjs"
import { PageTools } from "../packages/core/lib/browser/page-tools.js"
import { mapFromRun } from "../packages/core/lib/sites/map-from-run.js"
import { candidatesScript } from "../packages/core/lib/browser/candidates.js"
import { runMap } from "../packages/core/lib/sites/map-runner.js"

// A chat app: search box, a list of chats (found by their names only), a composer (Enter sends, Shift+Enter is a new line) and a Send button.
const PAGE = `<!doctype html><title>Chat</title><body>
<input id=search role=searchbox aria-label="Search or start a new chat" style="width:300px">
<div id=list>${["Andrea","AI4Contracts","Mum","Team lunch","Giuffre"].map((n) => `<div role=listitem tabindex=0 class=row data-chat="${n}" style="padding:8px;cursor:pointer">${n}</div>`).join("")}</div>
<div id=pane style="display:none"><h3 id=title></h3>
<div id=box role=textbox aria-label="Type a message" contenteditable=true style="border:1px solid #888;min-height:40px;width:500px"></div>
<button data-testid=send aria-label=Send id=send>Send</button></div>
<script>window.sent=[]; let cur='';
document.querySelectorAll('.row').forEach(r=>r.addEventListener('click',()=>{cur=r.dataset.chat; title.textContent=cur; pane.style.display='block'}));
search.addEventListener('input',()=>{ document.querySelectorAll('.row').forEach(r=>{ r.style.display = r.dataset.chat.toLowerCase().includes(search.value.toLowerCase()) ? '' : 'none' }) });
send.addEventListener('click',()=>{ window.sent.push({chat:cur,text:box.innerText.trim()}); box.innerHTML='' });
box.addEventListener('keydown',(e)=>{ if(e.key==='Enter'&&e.shiftKey){ e.preventDefault(); document.execCommand('insertLineBreak') } })</script>`

const skip = chromePath() ? false : "no Chromium"

test("a chat task is recorded once and becomes a map that sends a different message to a different chat, with one model call for the choice of chat", { skip }, async () => {
  const server = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(PAGE) }); await new Promise((x) => server.listen(0, "127.0.0.1", x))
  const base = `http://127.0.0.1:${server.address().port}`, rec = await launch()
  try {
    let url = "about:blank"
    const wc = { executeJavaScript: (s) => rec.wc.executeJavaScript(s), getURL: () => url, isLoading: () => false, async refreshState() { return {} }, getTitle: () => "", sendInputEvent: (e) => rec.wc.sendInputEvent(e), insertText: (t) => rec.wc.insertText(t) }
    const browser = { wc: () => wc, sync: async () => {}, listTabs: () => [{ url }], isBlank: () => true, isInternal: () => false, switchTab: async () => true, newTab: async (u) => { await rec.navigate(u); url = u } }
    const tools = new PageTools(browser); tools.startRun(); tools.learnOn = true
    const idOf = async (sel) => Number(await rec.wc.executeJavaScript(`document.querySelector(${JSON.stringify(sel)}).getAttribute('data-sqiril-id')`))
    const lap = async (_k, f) => f()
    await lap("navigate", () => tools.navigate(base + "/")); await tools.snapshot().catch(() => {})
    await lap("type search", async () => tools.type(await idOf("#search"), "AI4"))
    await lap("click chat", async () => tools.click(await idOf('[data-chat="AI4Contracts"]')))
    await tools.snapshot().catch(() => {})
    await lap("type message", async () => tools.type(await idOf("#box"), "Hi from the first run\nsecond line"))
    await lap("click send", async () => tools.click(await idOf("#send")))
    assert.equal(tools.learnOk, true, tools.learnWhy)
    assert.match(await rec.wc.executeJavaScript("JSON.stringify(sent)"), /AI4Contracts/, "the recorded run really sent it")

    // the drafted operation knows nothing usable
    const built = mapFromRun({ host: "127.0.0.1", operation: { name: "Send a message to a chat", inputs: [], steps: ["Find the chat", "Write the message", "Send it"] }, learn: tools.learn })
    assert.equal(built.ok, true, JSON.stringify(built))

    // run it for ANOTHER chat and ANOTHER message, with the model replaced by a stub that picks the chat by its name (a real run makes one model call here)
    await rec.navigate("about:blank"); url = "about:blank"
    let aiCalls = 0
    const want = "Mum"
    const env = { navigate: async (u) => { await rec.navigate(u); url = u }, confirm: async () => true, ask: async () => null,
      ai: async () => { aiCalls++; return { bundle: { role: "listitem", name: want } } } }
    const run = await runMap(built.map, { wc, env, inputs: { query: "Mu", message: "Hello Mum, second run" } })
    const sent = JSON.parse(await rec.wc.executeJavaScript("JSON.stringify(sent)"))
    assert.equal(run.status, "done"); assert.deepEqual(sent.at(-1), { chat: "Mum", text: "Hello Mum, second run" })
    assert.equal(aiCalls, 1, "the only model call is the choice of the chat; every other step ran in code")
    assert.deepEqual(built.map.steps.map((x) => `${x.do}${x.who === "ai" ? "(ai)" : ""}`), ["navigate", "type", "click(ai)", "type", "click"])
    assert.deepEqual(Object.keys(built.map.inputs).sort(), ["message", "query"]); assert.equal(built.map.steps[4].risk, "sends", "Send still asks first")
  } finally { rec.close(); server.close() }
})

test("rows made of divs are offered as clickable only when they look clickable, so every item of every list is not", { skip }, async () => {
  const rec = await launch()
  try {
    const server = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(`<!doctype html><title>L</title><ul><li role=listitem>Plain note one</li><li role=listitem>Plain note two</li></ul><div role=listitem class=c style="cursor:pointer">Clickable by cursor</div><div role=row tabindex=0>Focusable row</div><div role=listitem onclick="1">With a handler</div>`) })
    await new Promise((x) => server.listen(0, "127.0.0.1", x))
    await rec.navigate(`http://127.0.0.1:${server.address().port}/`)
    const names = (await rec.wc.executeJavaScript(candidatesScript({ max: 100 }))).items.map((c) => c.name)
    server.close()
    assert.deepEqual(names.sort(), ["Clickable by cursor", "Focusable row", "With a handler"])
  } finally { rec.close() }
})
