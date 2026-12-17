import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { launch, chromePath } from "./cdp.mjs"
import { mapFromRun } from "../packages/core/lib/sites/map-from-run.js"
import { runMap } from "../packages/core/lib/sites/map-runner.js"
import { explore } from "../packages/core/lib/sites/map-explorer.js"
import { validateMap } from "../packages/core/lib/sites/site-map.js"
import { PageTools } from "../packages/core/lib/browser/page-tools.js"
import { scriptedPlanner } from "./shop-site.mjs"
const skip = chromePath() ? false : "no Chromium"
const H = "prefs.example.com", U = (p = "/") => `https://${H}${p}`

const PAGE = `<!doctype html><title>Prefs</title><body><main>
<label><input type=checkbox id=news> Send me news</label>
<label><input type=checkbox id=tips checked> Show tips</label>
<input id=note aria-label="Note"><div id=out></div></main>
<script>window.__log=[];
news.onchange=()=>__log.push('news:'+news.checked); tips.onchange=()=>__log.push('tips:'+tips.checked);
note.addEventListener('keydown',(e)=>{ if(e.key==='Enter') __log.push('enter') })</script>`

test("recorded: a click on a box becomes check (ticked or cleared), a key press becomes press, and only what the operation names is kept", () => {
  const OP = { name: "Set prefs", inputs: [], steps: ['Tick "Send me news"', 'Clear "Show tips"', 'Press Enter in "Search"'] }
  const learn = [
    { do: "goto", url: U("/") },
    { do: "check", url: U("/"), label: "Send me news", on: true, bundles: [{ bundle: { id: "news" }, grade: "A" }] },
    { do: "check", url: U("/"), label: "Show tips", on: false, bundles: [{ bundle: { id: "tips" }, grade: "A" }] },
    { do: "press", url: U("/"), keys: "Escape", label: "", bundles: [] },
    { do: "press", url: U("/"), keys: "Enter", label: "Search", bundles: [{ bundle: { id: "q" }, grade: "A" }] },
  ]
  const r = mapFromRun({ host: H, operation: OP, learn })
  assert.equal(r.ok, true, JSON.stringify(r))
  const s = r.map.steps
  assert.deepEqual(s.map((x) => x.do), ["navigate", "check", "check", "press", "press"])
  assert.equal(s[1].on, true); assert.equal(s[2].on, false); assert.equal(s[3].keys, "Escape"); assert.equal(s[3].target, undefined, "no element was focused")
  assert.deepEqual(s[4].target, { id: "q" }); assert.equal(s[4].risk, undefined, "Enter in a field named Search only searches")
  // not named by the operation: not kept, and nothing is invented
  const loose = mapFromRun({ host: H, operation: { name: "x", inputs: [], steps: ['Tick "Other"'] }, learn: [learn[0], learn[1]] })
  assert.equal(loose.ok, false); assert.match(loose.why, /does not name/)
  // Enter in a field that is not a search box may send: it asks first
  const send = mapFromRun({ host: H, operation: { name: "Say hi", inputs: [], steps: ['Tick "Send me news"', 'Press Enter in "Message"'] }, learn: [learn[1], { do: "press", url: U("/"), keys: "Enter", label: "Message", bundles: [{ bundle: { id: "m" }, grade: "A" }] }] })
  assert.equal(send.ok, true, JSON.stringify(send)); assert.equal(send.map.steps[1].risk, "posts")
  assert.equal(mapFromRun({ host: H, operation: { name: "Only keys", inputs: [], steps: ["Press Escape"] }, learn: [learn[3]] }).ok, false, "keys alone are not a task")
})

test("recorded in a real browser by the real tools: a click on a box and a key press are written as check and press and replayed by code", { skip }, async () => {
  const server = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(PAGE) }); await new Promise((x) => server.listen(0, "127.0.0.1", x))
  const base = `http://127.0.0.1:${server.address().port}`
  const rec = await launch(), play = await launch()
  try {
    let url = "about:blank"
    const wc = { executeJavaScript: (s) => rec.wc.executeJavaScript(s), getURL: () => url, isLoading: () => false, async refreshState() { return {} }, getTitle: () => "", sendInputEvent: (e) => rec.wc.sendInputEvent(e) }
    const browser = { wc: () => wc, sync: async () => {}, listTabs: () => [{ url }], isBlank: () => true, isInternal: () => false, switchTab: async () => true, newTab: async (u) => { await rec.navigate(u); url = u } }
    const tools = new PageTools(browser); tools.startRun(); tools.learnOn = true
    const idOf = async (sel) => rec.wc.executeJavaScript(`document.querySelector(${JSON.stringify(sel)}).getAttribute('data-sqiril-id')`)
    await tools.navigate(base + "/"); await tools.snapshot().catch(() => {})
    await tools.click(Number(await idOf("#news"))); await tools.click(Number(await idOf("#tips")))
    await rec.wc.executeJavaScript("document.getElementById('note').focus()")
    await tools.learnPress("Enter")
    assert.equal(tools.learnOk, true); assert.deepEqual(tools.learn.map((r) => r.do), ["goto", "check", "check", "press"])
    assert.deepEqual([tools.learn[1].on, tools.learn[2].on], [true, false], "ticked the one that was empty, cleared the one that was ticked")
    assert.equal(tools.learn[3].keys, "Enter"); assert.equal(tools.learn[3].label, "Note")
    const host = new URL(base).hostname
    const built = mapFromRun({ host, operation: { name: "Set prefs", inputs: [], steps: ['Tick "Send me news"', 'Clear "Show tips"', 'Press Escape in "Note"'] }, learn: tools.learn.map((r) => (r.do === "press" ? { ...r, keys: "Escape" } : r)) })
    assert.equal(built.ok, true, JSON.stringify(built))
    // replayed on a fresh page: the boxes end in the same state whatever state they started in
    await play.navigate(base + "/"); await play.wc.executeJavaScript("news.checked = true; tips.checked = false; true")
    const run = await runMap(built.map, { wc: play.wc, env: { navigate: (u) => play.navigate(u), confirm: async () => true } })
    assert.equal(run.status, "done", JSON.stringify(run).slice(0, 500))
    assert.deepEqual(await play.wc.executeJavaScript("[news.checked, tips.checked]"), [true, false])
    // unplayed key presses are never recorded for a task that did something a map cannot repeat
    tools.startRun(); tools.learnOn = true; tools.learnTool("click_at"); await tools.learnPress("Enter"); assert.deepEqual(tools.learn, [])
  } finally { rec.close(); play.close(); server.close() }
})

test("the explorer takes check, hover, scroll and press decisions, proves the locators and replays them by itself", { skip }, async () => {
  const server = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(PAGE) }); await new Promise((x) => server.listen(0, "127.0.0.1", x))
  const base = `http://127.0.0.1:${server.address().port}`, page = await launch()
  try {
    const plan = scriptedPlanner([
      { name: "Send me news", role: "checkbox", do: "check", on: true, why: "they want the news" },
      { name: "Show tips", role: "checkbox", do: "check", on: false },
      { name: "Note", do: "press", keys: "Escape", why: "leave the field" },
      { do: "press", keys: "Tab" },
      { do: "done" },
    ])
    const r = await explore({ goal: "Set prefs", name: "set-prefs", host: "127.0.0.1", start: `${base}/`, wc: page.wc, env: { plan, navigate: (u) => page.navigate(u), fetchHtml: (u) => fetch(u).then((x) => x.text()), confirm: async () => true } })
    assert.equal(r.ok, true, JSON.stringify(r.errors || r.notes)); assert.equal(validateMap(r.map).ok, true)
    assert.deepEqual(r.map.steps.map((s) => s.do), ["navigate", "check", "check", "press", "press"])
    assert.deepEqual([r.map.steps[1].on, r.map.steps[2].on], [true, false]); assert.equal(r.map.steps[3].target.id, "note"); assert.equal(r.map.steps[4].target, undefined)
    assert.equal(r.verified, true, JSON.stringify(r.replay))
    assert.deepEqual(await page.wc.executeJavaScript("[news.checked, tips.checked]"), [true, false])
  } finally { page.close(); server.close() }
})

test("an upload and a download command no longer stop a task from becoming a map: the map does the page part and hands the upload to the agent", { skip }, async () => {
  const OP = { name: "Send an image to yourself", inputs: [{ name: "file", note: "Which file to send" }], steps: ['Click "Attach"', 'Click "Photos & videos"', "Attach the file", 'Click "Send"'] }
  const learn = [
    { do: "goto", url: U("/") },
    { do: "click", url: U("/"), label: "Attach", bundles: [{ bundle: { id: "attach" }, grade: "A" }] },
    { do: "tool", method: "upload-tool", url: U("/"), label: "Photos & videos", bundles: [{ bundle: { role: "menuitem", name: "Photos & videos" }, grade: "B" }] },
    { do: "click", url: U("/"), label: "Send", bundles: [{ bundle: { id: "send" }, grade: "A" }] },
  ]
  const r = mapFromRun({ host: H, operation: OP, learn }); assert.equal(r.ok, true, JSON.stringify(r))
  const s = r.map.steps; assert.deepEqual(s.map((x) => x.do), ["navigate", "click", "tool", "click"])
  assert.equal(s[2].method, "upload-tool"); assert.match(s[2].say, /\{file\}/); assert.deepEqual(s[2].target, { role: "menuitem", name: "Photos & videos" }); assert.deepEqual(Object.keys(r.map.inputs), ["file"])
  assert.equal(validateMap(r.map).ok, true)
  // a map with no file input listed still works: the step says "the file this task is about"
  const bare = mapFromRun({ host: H, operation: { ...OP, inputs: [] }, learn }); assert.equal(bare.ok, true); assert.match(bare.map.steps[2].say, /the file this task is about/)
  // the runner stops at the upload for the agent, and says where to carry on
  const page = await launch()
  const server = http.createServer((q, res) => { res.setHeader("content-type", "text/html"); res.end('<!doctype html><title>Chat</title><button id=attach onclick="window.__a=1">Attach</button><button id=send>Send</button>') }); await new Promise((x) => server.listen(0, "127.0.0.1", x))
  try {
    const base = `http://127.0.0.1:${server.address().port}/`
    const m = { version: 1, name: "up", inputs: { file: { ask: "Which file?", required: true } }, steps: [{ id: "open", do: "navigate", url: base }, { id: "attach", do: "click", target: { id: "attach" } }, { id: "up", do: "tool", method: "upload-tool", say: "Attach {file} with upload_file" }, { id: "send", do: "click", target: { id: "send" } }] }
    const run = await runMap(m, { wc: page.wc, inputs: { file: "/tmp/meme.jpg" }, env: { navigate: (u) => page.navigate(u) } })
    assert.equal(run.status, "handover", JSON.stringify(run).slice(0, 400)); assert.equal(run.handover.method, "upload-tool"); assert.match(run.handover.tools, /upload_file/); assert.match(run.reason, /Attach \/tmp\/meme\.jpg/)
    assert.equal(run.stoppedAt, "up"); assert.equal(run.after.from, 3, "carry on from the click on Send once the file is attached"); assert.equal(await page.wc.executeJavaScript("window.__a"), 1, "the click before it was done by code")
    const rest = await runMap(m, { wc: page.wc, from: run.after.from, inputs: run.after.inputs, env: { navigate: (u) => page.navigate(u) } }); assert.equal(rest.status, "needs_user", "a click on Send asks first")
    const sent = await runMap(m, { wc: page.wc, from: run.after.from, inputs: run.after.inputs, env: { navigate: (u) => page.navigate(u), confirm: async () => true } }); assert.equal(sent.status, "done")
  } finally { page.close(); server.close() }
  assert.equal(validateMap({ version: 1, name: "x", steps: [{ id: "a", do: "tool", method: "rm -rf", say: "x" }] }).ok, false, "only the tools that exist")
})

test("recorded by the real tools: an upload, typing with real keys and a download command keep the task mappable; anything else still does not", { skip }, async () => {
  const server = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end('<!doctype html><title>Chat</title><div contenteditable=true role=textbox aria-label="Type a message" id=box></div><button id=attach aria-label="Attach">+</button><input type=file id=f hidden>') }); await new Promise((x) => server.listen(0, "127.0.0.1", x))
  const base = `http://127.0.0.1:${server.address().port}`, rec = await launch()
  try {
    let url = "about:blank"
    const wc = { executeJavaScript: (s) => rec.wc.executeJavaScript(s), getURL: () => url, isLoading: () => false, async refreshState() { return {} }, getTitle: () => "", sendInputEvent: (e) => rec.wc.sendInputEvent(e) }
    const browser = { wc: () => wc, sync: async () => {}, listTabs: () => [{ url }], isBlank: () => true, isInternal: () => false, switchTab: async () => true, newTab: async (u) => { await rec.navigate(u); url = u } }
    const tools = new PageTools(browser); tools.startRun(); tools.learnOn = true
    await tools.navigate(base + "/"); await tools.snapshot().catch(() => {})
    for (const name of ["run_command", "find_api", "upload_file", "type_keys", "press_key", "switch_tab"]) tools.learnTool(name)
    assert.equal(tools.learnOk, true, "these no longer end the recording")
    const idOf = async (sel) => rec.wc.executeJavaScript(`document.querySelector(${JSON.stringify(sel)}).getAttribute('data-sqiril-id')`)
    await tools.learnUpload(Number(await idOf("#attach")))
    await rec.wc.executeJavaScript("document.getElementById('box').focus()"); await tools.learnTypeKeys("hello\n")
    assert.deepEqual(tools.learn.map((r) => r.do), ["goto", "tool", "type"]); assert.equal(tools.learn[2].submit, true); assert.equal(tools.learn[2].label, "Type a message"); assert.equal(JSON.stringify(tools.learn).includes("hello"), false, "the typed text is not kept")
    // typing with nothing focused cannot be described: not mappable
    await rec.wc.executeJavaScript("document.activeElement.blur()"); await tools.learnTypeKeys("x"); assert.equal(tools.learnOk, false)
    // anything else a map cannot repeat still ends it
    tools.startRun(); tools.learnOn = true; tools.learnTool("click_at"); assert.equal(tools.learnOk, false)
  } finally { rec.close(); server.close() }
})
