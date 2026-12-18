import test from "node:test"
import assert from "node:assert/strict"
import { chromePath, launch } from "./cdp.mjs"
import { SNAPSHOT_SCRIPT } from "../packages/core/lib/browser/page-tools.js"

// A chat app like WhatsApp Web: a chat list on the left, then a message pane scrolled to its newest message at the bottom. The text a
// snapshot keeps must include what is on screen, above all the newest messages, not run out of room on the list and older messages.
const words = (n, w) => Array.from({ length: n }, (_, i) => `${w}${i}`).join(" ")
const page = () => {
  const chats = Array.from({ length: 40 }, (_, i) => `<li>Chat ${i}: ${words(12, "preview")}</li>`).join("")
  const msgs = Array.from({ length: 80 }, (_, i) => `<div class="m"><p>Message ${i} from Andrea: ${words(60, "older")}</p><span>12:${String(i % 60).padStart(2, "0")}</span></div>`).join("")
  const last = `<div class="m"><p>NEWEST-MESSAGE ${words(150, "fresh")}</p><span>13:25</span></div><div class="m"><p>okay Andrea</p><span>13:34</span></div>`
  return `<!doctype html><html><head><style>html,body{margin:0;height:100%;overflow:hidden;font:14px sans-serif}#app{display:flex;height:100%}#list{width:300px;overflow:auto;margin:0}#pane{flex:1;overflow:auto}.m{margin:8px;padding:6px;background:#eee}</style></head>
<body><div id="app"><ul id="list">${chats}</ul><div id="pane">${msgs}${last}</div></div><script>const p=document.getElementById("pane");p.scrollTop=p.scrollHeight</script></body></html>`
}

test("a snapshot keeps the newest messages at the bottom of a chat, not only the list and older messages", { skip: !chromePath() && "no Chromium for tests" }, async () => {
  const b = await launch()
  try {
    await b.screenshot("/dev/null", { width: 1280, height: 900 })
    await b.navigate("data:text/html;charset=utf-8," + encodeURIComponent(page()))
    const snap = await b.wc.executeJavaScript(SNAPSHOT_SCRIPT)
    const text = typeof snap === "string" ? snap : JSON.stringify(snap)
    assert.match(text, /NEWEST-MESSAGE/, "the newest long message on screen is kept")
    assert.match(text, /okay Andrea/)
    assert.match(text, /fresh149/, "the whole on-screen message, to its end")
  } finally { b.close() }
})

test("snapshot full: true reads the whole page text, every loaded message, not only the part on screen", { skip: !chromePath() && "no Chromium for tests" }, async () => {
  const { PageTools } = await import("../packages/core/lib/browser/page-tools.js")
  const b = await launch()
  try {
    await b.navigate("data:text/html;charset=utf-8," + encodeURIComponent(page()))
    const wc = Object.assign(Object.create(b.wc), b.wc, { isLoading: () => false, getURL: () => "data:" })
    const tools = new PageTools({ wc: () => wc, isInternal: () => false })
    const all = await tools.readAll()
    assert.match(all, /Message 0 from Andrea/, "the oldest loaded message, far above the view")
    assert.match(all, /NEWEST-MESSAGE/); assert.match(all, /okay Andrea/); assert.match(all, /Chat 39/)
    assert.match(all, /^<page_text url="data:text\/html/)
  } finally { b.close() }
})
