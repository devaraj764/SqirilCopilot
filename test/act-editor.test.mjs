import test from "node:test"
import assert from "node:assert/strict"
import { launch, chromePath } from "./cdp.mjs"
import { actElement } from "../packages/core/lib/browser/act.js"
const skip = chromePath() ? false : "no Chromium"

test("typing into an editor: replaces what is there, goes through the page's own beforeinput like a keyboard, keeps new lines, can press Enter, and reads back", { skip }, async () => {
  const page = await launch(); try {
    // A framework-like editor: it keeps its text in a model and draws from it, ignoring any change it did not make itself; Enter "sends".
    await page.navigate("data:text/html," + encodeURIComponent(`<div id=ed contenteditable=true role=textbox aria-label="Message" style="min-height:30px">old</div>
<div id=plain contenteditable=plaintext-only aria-label="Note">keep?</div><div id=sent></div><div id=ro contenteditable=false aria-label="Read only">no</div><span id=inner>x</span>
<script>
var model='old', ed=document.getElementById('ed'), sent=document.getElementById('sent'); window.__beforeinput=0;
ed.addEventListener('beforeinput', function(e){ window.__beforeinput++; if(e.inputType==='insertText'||e.inputType==='insertFromPaste'){ e.preventDefault(); var sel=getSelection(); model = (sel.toString().length||sel.rangeCount&&ed.contains(sel.anchorNode)&&sel.toString()===ed.innerText) ? e.data||'' : model+(e.data||''); ed.textContent=model } else if(e.inputType==='deleteContentBackward'||e.inputType==='deleteContent'){ e.preventDefault(); model=''; ed.textContent='' } });
ed.addEventListener('keydown', function(e){ if(e.key==='Enter'&&!e.shiftKey){ e.preventDefault(); sent.textContent='sent:'+model; model=''; ed.textContent='' } });
</script>`))
    const a = await actElement(page.wc, { name: "Message" }, { kind: "type", text: "Hello there" })
    assert.equal(a.ok, true, JSON.stringify(a)); assert.equal(a.verified, true); assert.equal(await page.wc.executeJavaScript("document.getElementById('ed').textContent"), "Hello there", "the old text was replaced")
    assert.ok(await page.wc.executeJavaScript("window.__beforeinput") > 0, "the page's own handler saw the input")
    const b = await actElement(page.wc, { role: "textbox", name: "Message" }, { kind: "type", text: "On my way", submit: true })
    assert.equal(b.ok, true, JSON.stringify(b)); assert.equal(await page.wc.executeJavaScript("document.getElementById('sent').textContent"), "sent:On my way", "Enter was pressed in the editor")
    const c = await actElement(page.wc, { name: "Note" }, { kind: "type", text: "line one\nline two" })
    assert.equal(c.ok, true, JSON.stringify(c)); assert.match(await page.wc.executeJavaScript("document.getElementById('plain').innerText"), /line one\s+line two/)
    const d = await actElement(page.wc, { name: "Message" }, { kind: "type", text: "" }); assert.equal(d.ok, true, JSON.stringify(d)); assert.equal(await page.wc.executeJavaScript("document.getElementById('ed').textContent"), "", "empty text clears it")
    assert.equal((await actElement(page.wc, { name: "Read only" }, { kind: "type", text: "x" })).code === "OK", false, "a box that is not editable is not typed into")
  } finally { page.close() }
})
