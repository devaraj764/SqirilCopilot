import test from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { launch, chromePath } from "./cdp.mjs"
import { actElement } from "../packages/core/lib/browser/act.js"
import { resolveElement } from "../packages/core/lib/browser/resolve.js"
import { validateMap } from "../packages/core/lib/sites/site-map.js"
import { runMap } from "../packages/core/lib/sites/map-runner.js"
const skip = chromePath() ? false : "no Chromium"

const FAR = `<!doctype html><title>far</title><body style="margin:0"><button style="width:100%;height:100%;position:fixed;inset:0" onclick="parent.postMessage('far-clicked','*')">Far</button>`
const PAGE = (far) => `<!doctype html><title>Exec</title><body style="margin:0"><main style="padding:10px">
<label><input type=checkbox id=cb> Remember me</label>
<label><input type=radio name=r id=r1> One</label> <label><input type=radio name=r id=r2> Two</label>
<div role=switch aria-checked=false tabindex=0 id=sw aria-label="Dark mode" style="width:60px;height:20px;border:1px solid">sw</div>
<div id=menu style="width:200px;height:30px" aria-label="Tooltip host">hover me</div><div id=tip style="display:none">Tip shown</div>
<div role=combobox aria-expanded=false aria-haspopup=listbox id=combo tabindex=0 aria-label="Colour">Pick one</div>
<ul id=list role=listbox style="display:none"><li role=option>Red</li><li role=option>Green</li><li role=option aria-disabled=true>Blue</li></ul>
<div id=scroller aria-label="Long list" style="height:80px;overflow:auto"><div style="height:600px">tall</div><div id=endmark>end</div></div>
<input id=keys aria-label="Keys field">
<canvas id=cv aria-label="Board" width=300 height=100 style="border:1px solid"></canvas>
<iframe id=ff src="${far}" width=200 height=100 aria-label="Far frame"></iframe>
</main><script>
window.__log=[];
cb.onchange=()=>__log.push('cb:'+cb.checked);
sw.onclick=()=>{sw.setAttribute('aria-checked', sw.getAttribute('aria-checked')==='true'?'false':'true');__log.push('sw')};
menu.onmouseenter=()=>{tip.style.display='block'};
combo.onclick=()=>{ const open=combo.getAttribute('aria-expanded')==='true'; combo.setAttribute('aria-expanded', open?'false':'true'); list.style.display=open?'none':'block' };
list.onclick=(e)=>{ if(e.target.getAttribute('aria-disabled')==='true')return; combo.textContent=e.target.textContent; combo.setAttribute('aria-expanded','false'); list.style.display='none'; __log.push('picked:'+e.target.textContent) };
cv.addEventListener('mousedown',(e)=>{ const b=cv.getBoundingClientRect(); __log.push('canvas:'+Math.round((e.clientX-b.left)/b.width*100)+','+Math.round((e.clientY-b.top)/b.height*100)+':'+e.isTrusted) });
keys.addEventListener('keydown',(e)=>__log.push('key:'+e.key));
addEventListener('message',(e)=>__log.push(String(e.data)));
</script>`

test("every kind of step has an executor: check, hover, focus, scroll, custom dropdown, press, and a click by position", { skip }, async (t) => {
  const far = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(FAR) }); await new Promise((x) => far.listen(0, "127.0.0.1", x))
  const main = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(PAGE(`http://127.0.0.1:${far.address().port}/`)) }); await new Promise((x) => main.listen(0, "127.0.0.1", x))
  const page = await launch(); t.after(() => { page.close(); main.close(); far.close() })
  const go = async () => { await page.navigate(`http://127.0.0.1:${main.address().port}/`); await new Promise((x) => setTimeout(x, 300)) }
  await go()
  const log = () => page.wc.executeJavaScript("window.__log.slice()")

  await t.test("check: a checkbox, a switch built from a role, and a state already right is not clicked", async () => {
    let r = await actElement(page.wc, { name: "Remember me" }, { kind: "check", on: true }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.checked, true); assert.equal(r.verified, true)
    r = await actElement(page.wc, { name: "Remember me" }, { kind: "check", on: true }); assert.equal(r.already, true); assert.equal(r.acted, false); assert.deepEqual((await log()).filter((x) => x.startsWith("cb")), ["cb:true"], "no second click")
    r = await actElement(page.wc, { name: "Remember me" }, { kind: "check", on: false }); assert.equal(r.checked, false)
    r = await actElement(page.wc, { role: "switch", name: "Dark mode" }, { kind: "check", on: true }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.checked, true)
    r = await actElement(page.wc, { id: "r1" }, { kind: "check", on: true }); assert.equal(r.ok, true); r = await actElement(page.wc, { id: "r1" }, { kind: "check", on: false }); assert.equal(r.code, "UNSUPPORTED", "a radio button cannot be cleared")
    r = await actElement(page.wc, { id: "keys" }, { kind: "check", on: true }); assert.equal(r.code, "UNSUPPORTED")
  })

  await t.test("hover shows what waits for the pointer; focus puts the cursor in; scroll moves a list that scrolls by itself", async () => {
    let r = await actElement(page.wc, { name: "Tooltip host" }, { kind: "hover" }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(await page.wc.executeJavaScript("getComputedStyle(tip).display"), "block")
    r = await actElement(page.wc, { name: "Keys field" }, { kind: "focus" }); assert.equal(r.ok, true); assert.equal(await page.wc.executeJavaScript("document.activeElement.id"), "keys")
    r = await actElement(page.wc, { name: "Long list" }, { kind: "scroll", to: "bottom" }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.moved, true); assert.ok(await page.wc.executeJavaScript("scroller.scrollTop") > 100)
    r = await actElement(page.wc, { name: "Long list" }, { kind: "scroll", to: "top" }); assert.equal(await page.wc.executeJavaScript("scroller.scrollTop"), 0)
    r = await actElement(page.wc, { id: "cb" }, { kind: "scroll", to: "down" }); assert.equal(r.code, "UNSUPPORTED", "a checkbox does not scroll by itself")
  })

  await t.test("select works on a dropdown made of other elements: it opens, picks by text, refuses a disabled or a missing option", async () => {
    let r = await actElement(page.wc, { name: "Colour" }, { kind: "select", option: "Green" }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.chose, "Green"); assert.equal(r.verified, true)
    assert.equal(await page.wc.executeJavaScript("combo.textContent"), "Green")
    r = await actElement(page.wc, { name: "Colour" }, { kind: "select", option: "Blue" }); assert.equal(r.code, "DISABLED", JSON.stringify(r))
    await page.wc.executeJavaScript("if (combo.getAttribute('aria-expanded')==='true') combo.click()")
    r = await actElement(page.wc, { name: "Colour" }, { kind: "select", option: "Purple" }); assert.equal(r.code, "NO_MATCH"); assert.ok(r.options.includes("Red"), "it says what the options are")
  })

  await t.test("a canvas and a frame from another site are found as elements, with a box in the top page's view", async () => {
    const c = await actElement(page.wc, { role: "canvas", name: "Board" }, { kind: "box" }); assert.equal(c.ok, true, JSON.stringify(c)); assert.ok(c.box.w > 250 && c.box.h > 90)
    const f = await actElement(page.wc, { role: "frame", name: "Far frame" }, { kind: "box" }); assert.equal(f.ok, true, JSON.stringify(f)); assert.ok(f.box.w >= 190)
  })

  await t.test("a saved map uses all of them: check, hover, scroll, press, and real clicks by position into a canvas and a frame from another site", async () => {
    await go()
    const map = { version: 1, name: "all", steps: [
      { id: "remember", do: "check", target: { name: "Remember me" } },
      { id: "dark", do: "check", target: { role: "switch", name: "Dark mode" } },
      { id: "tip", do: "hover", target: { name: "Tooltip host" }, expect: { text_contains: "Tip shown" } },
      { id: "colour", do: "select", target: { name: "Colour" }, option: "Red" },
      { id: "down", do: "scroll", target: { name: "Long list" }, to: "bottom" },
      { id: "keys", do: "press", target: { name: "Keys field" }, keys: "a Escape" },
      { id: "board", do: "point", target: { role: "canvas", name: "Board" }, at: { x: 0.25, y: 0.75 }, risk: "changes" },
      { id: "far", do: "point", target: { role: "frame", name: "Far frame" }, risk: "changes" },
    ] }
    assert.equal(validateMap(map).ok, true, JSON.stringify(validateMap(map).errors))
    const asked = []
    const run = await runMap(map, { wc: page.wc, env: { confirm: async (q) => { asked.push(q.step); return true } } })
    assert.equal(run.status, "done", JSON.stringify(run).slice(0, 600))
    assert.deepEqual(asked, ["board", "far"], "a click by position cannot know what it hits, so it always asks first (here the step said so)")
    const l = await log()
    for (const want of ["cb:true", "sw", "picked:Red", "key:a", "key:Escape", "far-clicked"]) assert.ok(l.includes(want), `${want} in ${JSON.stringify(l)}`)
    const board = l.find((x) => x.startsWith("canvas:")); assert.match(board, /^canvas:(2[3-7]),(7[3-7]):true$/, "a real (trusted) click, a quarter across and three quarters down")
  })

  await t.test("press with no element sends real keys to whatever has focus; a point step with no risk written down asks anyway", async () => {
    await go(); await page.wc.executeJavaScript("keys.focus()")
    const m1 = { version: 1, name: "p", steps: [{ id: "k", do: "press", keys: "Enter" }] }
    assert.equal((await runMap(m1, { wc: page.wc, env: {} })).status, "done"); assert.ok((await log()).includes("key:Enter"))
    const m2 = { version: 1, name: "q", steps: [{ id: "c", do: "point", target: { role: "canvas", name: "Board" } }] }
    const r = await runMap(m2, { wc: page.wc, env: {} }); assert.equal(r.status, "needs_user", JSON.stringify(r).slice(0, 300)); assert.match(r.reason, /position cannot know/)
    assert.ok(!(await log()).some((x) => x.startsWith("canvas:")), "nothing was clicked")
  })

  await t.test("the schema refuses what it cannot run", async () => {
    const bad = (s) => validateMap({ version: 1, name: "x", steps: [s] })
    assert.equal(bad({ id: "a", do: "press" }).ok, false); assert.equal(bad({ id: "a", do: "press", keys: "Ctrl+A; rm" }).ok, false)
    assert.equal(bad({ id: "a", do: "point", target: { id: "x" }, at: { x: 2, y: 0 } }).ok, false); assert.equal(bad({ id: "a", do: "scroll", target: { id: "x" }, to: "sideways" }).ok, false)
    assert.equal(bad({ id: "a", do: "check" }).ok, false, "check needs a target"); assert.equal(bad({ id: "a", do: "hover", who: "ai", goal: "find the menu" }).ok, true)
    assert.equal(bad({ id: "a", do: "point", who: "ai", goal: "x" }).ok, false, "a position click is never left to the AI")
  })
})

test("the guide compiles tick, hover, scroll and press lines into steps that run, and a line with a key never becomes a click", async () => {
  const { mapFromOperation } = await import("../packages/core/lib/sites/map-from-guide.js")
  const { describeStep } = await import("../packages/core/lib/sites/map-store.js").catch(() => ({}))
  const r = mapFromOperation({ host: "x.com", operation: { name: "Set prefs", inputs: [], start: "/settings", steps: ['Tick "Remember me"', 'Turn off "Dark mode"', 'Hover over "Menu"', 'Scroll to the bottom of "Long list"', "Press Escape", 'Press Enter in "Search"', 'Press "Save"', 'Check the box "Terms"', "Press Ctrl+A"] } })
  assert.equal(r.ok, true, r.why)
  const s = r.map.steps.slice(1) // the first is the start address
  assert.deepEqual(s.map((x) => x.do), ["check", "check", "hover", "scroll", "press", "press", "click", "check", "press"])
  assert.equal(s[0].on, true); assert.equal(s[1].on, false); assert.equal(s[3].to, "bottom"); assert.equal(s[4].keys, "Escape"); assert.equal(s[4].target, undefined)
  assert.deepEqual([s[5].keys, s[5].target.name], ["Enter", "Search"]); assert.equal(s[6].target.name, "Save", 'a quoted name is still a click'); assert.equal(s[8].keys, "Ctrl+A")
  assert.equal(mapFromOperation({ host: "x.com", operation: { name: "Only keys", inputs: [], steps: ["Press Escape"] } }).ok, false, "nothing in it to click or type")
})
