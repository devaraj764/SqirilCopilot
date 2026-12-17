import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { actElement, actScript, normalizeAction, KINDS } from "../packages/core/lib/browser/act.js"
import { normalize, resolveScript } from "../packages/core/lib/browser/resolve.js"

const chrome = [process.env.SQIRIL_TEST_CHROME, path.join(os.homedir(), ".cache/ms-playwright/chromium-1200/chrome-linux64/chrome")].find((p) => p && fs.existsSync(p))

test("an action is made safe: a known kind, text for type, an option for select, bounded length", () => {
  assert.deepEqual(KINDS, ["click", "type", "select", "check", "hover", "focus", "scroll", "box"])
  assert.throws(() => normalizeAction({ kind: "drag" }), /must be one of/)
  assert.throws(() => normalizeAction({ kind: "type" }), /needs text/)
  assert.throws(() => normalizeAction({ kind: "select", option: "" }), /needs option/)
  assert.equal(normalizeAction({ kind: "type", text: "x".repeat(9000) }).text.length, 5000)
  assert.deepEqual(normalizeAction({ kind: "click", text: "ignored" }), { kind: "click" })
  assert.doesNotThrow(() => new Function(`return ${actScript(normalizeAction({ kind: "type", text: 'a"; alert(1); //' }))}`), "the text travels as data")
})

test("actElement acts only when resolve says OK, and otherwise returns resolve's answer with acted:false", async () => {
  const seen = []
  const wc = (answers) => ({ executeJavaScript: async (src) => { seen.push(src); return answers.shift() } })
  const blocked = await actElement(wc([{ ok: false, code: "AMBIGUOUS", count: 2, candidates: [] }]), { role: "button", name: "Save" }, { kind: "click" })
  assert.equal(blocked.code, "AMBIGUOUS"); assert.equal(blocked.acted, false); assert.equal(seen.length, 1, "no second script was sent, so nothing was done")
  assert.match(seen[0], /"keep":true/, "the element is held for the next step")
  seen.length = 0
  const done = await actElement(wc([{ ok: true, code: "OK", via: "testid", grade: "A" }, { ok: true, code: "OK", acted: true, changed: true }]), { testid: "go" }, { kind: "click" })
  assert.equal(done.acted, true); assert.equal(done.via, "testid"); assert.equal(done.grade, "A"); assert.equal(seen.length, 2)
  assert.equal((await actElement(wc([null]), { id: "x" }, { kind: "click" })).acted, false)
  await assert.rejects(actElement(wc([]), {}, { kind: "click" }), /at least one of/)
})

const PAGE = `<!doctype html><title>Fixture</title><body>
<main>
 <button id="go" onclick="history.pushState({},'','#/next');document.title='Next';document.getElementById('log').textContent='clicked'">Go</button>
 <button id="nop">Nothing happens</button>
 <p id="log">idle</p>
 <label>Name <input id="name"></label>
 <label>Bio <textarea id="bio"></textarea></label>
 <label>Shout <input id="shout" oninput="this.value=this.value.toUpperCase()"></label>
 <label>Country <select id="country"><option value="de">Germany</option><option value="in">India</option><option value="xx" disabled>Nowhere</option></select></label>
 <label>Pass <input type="password" id="pw"></label>
 <div contenteditable="true" role="textbox" aria-label="Rich"></div>
 <button id="gone">Replaced</button>
 <button disabled>Off</button>
 <div style="position:relative;width:100px;height:30px"><button id="under" style="width:100px;height:30px">Under</button><div style="position:absolute;left:0;top:0;right:0;bottom:0"></div></div>
 <input type="checkbox" id="chk" aria-label="Agree">
</main>`

// each case: [bundle, action, expected code, extra checks]; one case replaces the element between the two steps
const CASES = [
  [{ id: "go" }, { kind: "click" }, "OK"],
  [{ id: "name" }, { kind: "type", text: "Ada Lovelace" }, "OK"],
  [{ id: "bio" }, { kind: "type", text: "line one\nline two" }, "OK"],
  [{ id: "shout" }, { kind: "type", text: "quiet" }, "MISMATCH"],
  [{ id: "country" }, { kind: "select", option: "India" }, "OK"],
  [{ id: "country" }, { kind: "select", option: "Atlantis" }, "NO_MATCH"],
  [{ id: "country" }, { kind: "select", option: "Nowhere" }, "DISABLED"],
  [{ id: "pw" }, { kind: "type", text: "hunter2" }, "SECRET"],
  [{ role: "textbox", name: "Rich" }, { kind: "type", text: "x" }, "OK"],
  [{ id: "chk" }, { kind: "type", text: "x" }, "UNSUPPORTED"],
  [{ id: "name" }, { kind: "select", option: "x" }, "UNSUPPORTED"],
  [{ role: "button", name: "Off" }, { kind: "click" }, "DISABLED"],
  [{ id: "under" }, { kind: "click" }, "COVERED"],
  [{ id: "nope" }, { kind: "click" }, "NO_MATCH"],
  [{ id: "gone" }, { kind: "click" }, "STALE", { replaceBetween: "gone" }],
]

test("in a real browser each verb acts on what was resolved, reports what changed, and refuses what it must", { skip: !chrome && "no Chromium found" }, () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "act-"))
  const steps = CASES.map(([b, a, , x], i) => `{ const r1 = await (${resolveScript(normalize(b), { keep: true })});
    ${x?.replaceBetween ? `var n = document.getElementById('${x.replaceBetween}'); n.replaceWith(n.cloneNode(true));` : ""}
    res.push(r1.ok ? Object.assign({ via: r1.via }, await (${actScript(a)})) : Object.assign({}, r1, { acted: false })); }`).join("\n")
  const run = `(async function(){ const res=[]; ${steps}
    res.push({ log: document.getElementById('log').textContent, name: document.getElementById('name').value, bio: document.getElementById('bio').value, pw: document.getElementById('pw').value, country: document.getElementById('country').value, url: location.hash });
    document.getElementById('o').textContent = JSON.stringify(res); })()`
  fs.writeFileSync(path.join(d, "p.html"), PAGE + `</main><pre id="o"></pre><script>${run}</script></body>`.replace("</main>", ""))
  try {
    const r = spawnSync(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", `--user-data-dir=${path.join(d, "pr")}`, "--virtual-time-budget=20000", "--dump-dom", `file://${path.join(d, "p.html")}`], { encoding: "utf8", timeout: 60000 })
    const m = /<pre id="o">([\s\S]*?)<\/pre>/.exec(r.stdout || ""); assert.ok(m, "the scripts ran: " + String(r.stderr).slice(0, 300) + String(r.stdout).slice(-300))
    const res = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&#39;/g, "'"))
    CASES.forEach(([b, a, code], i) => {
      const got = res[i], at = `${JSON.stringify(b)} ${a.kind} -> ${JSON.stringify(got)}`
      assert.equal(got.code, code, at); assert.equal(got.ok, code === "OK", at)
    })
    const [click, name, bio, shout, country] = res
    assert.equal(click.acted, true); assert.equal(click.changed, true); assert.match(click.after.url, /#\/next$/); assert.equal(click.after.title, "Next")
    assert.equal(name.typed, 12); assert.equal(name.verified, true)
    assert.equal(shout.acted, true); assert.equal(shout.verified, false, "a page that rewrites the value is reported, not trusted")
    assert.equal(country.chose, "India")
    for (const i of [5, 6]) assert.equal(res[i].acted, false)
    assert.deepEqual(res[5].options.slice(0, 2), ["Germany", "India"], "a missing option lists what exists")
    for (const i of [7, 9, 10, 11, 12, 13, 14]) assert.equal(res[i].acted, false, `case ${i} must not act`)
    assert.equal(res[8].acted, true); assert.equal(res[8].verified, true, "an editor is typed into and read back")
    assert.equal(res[12].coveredBy.tag, "div")
    const end = res[CASES.length]
    assert.equal(end.log, "clicked"); assert.equal(end.name, "Ada Lovelace"); assert.equal(end.bio, "line one\nline two"); assert.equal(end.pw, "", "a password field was never typed into")
    assert.equal(end.country, "in"); assert.equal(end.url, "#/next")
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})
