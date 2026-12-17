import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { helpersSource } from "../packages/core/lib/browser/dom-helpers.js"
import { elementsScript, normalize } from "../packages/core/lib/browser/elements.js"
import { scoutScript } from "../packages/core/lib/browser/scout.js"

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../packages/core/lib/browser")
const chrome = [process.env.SQIRIL_TEST_CHROME, path.join(os.homedir(), ".cache/ms-playwright/chromium-1200/chrome-linux64/chrome")].find((p) => p && fs.existsSync(p))

test("the rule for which fields are secret lives in one file only", () => {
  const holders = fs.readdirSync(dir).filter((f) => f.endsWith(".js") && /const SECRET = /.test(fs.readFileSync(path.join(dir, f), "utf8")))
  assert.deepEqual(holders, ["dom-helpers.js"], "a second copy of the rule would let two tools disagree about what is secret")
})

test("the shared helpers are plain text that is valid on its own and does not change the page", () => {
  assert.doesNotThrow(() => new Function(`return ${helpersSource}`))
  assert.ok(!/\.click\(|\.submit\(|\.dispatchEvent\(|fetch\(|XMLHttpRequest|\.value\s*=(?!=)|\.innerHTML\s*=|\.checked\s*=|\.focus\(/.test(helpersSource))
  for (const src of [elementsScript(normalize({ selector: "input" })), scoutScript()]) assert.ok(src.includes(helpersSource), "each page script carries the same helpers")
})

const FIELDS = [
  ['<input id="a" type="password" value="pw-secret-1">', "pw-secret-1"],
  ['<input id="b" name="card-number" value="4111-secret-2">', "4111-secret-2"],
  ['<input id="c" autocomplete="cc-exp" value="12-secret-3">', "12-secret-3"],
  ['<input id="d" name="cvv" value="999-secret-4">', "999-secret-4"],
  ['<input id="e" name="security code" value="777-secret-5">', "777-secret-5"],
  ['<input id="g" name="card_number" value="5500-secret-6">', "5500-secret-6"],
  ['<input id="h" name="security_code" value="123-secret-7">', "123-secret-7"],
  ['<input id="f" name="email" value="visible-ok">', null],
]

test("in a real browser both tools refuse exactly the same secret fields", { skip: !chrome && "no Chromium found" }, async () => {
  const body = FIELDS.map((f) => f[0]).join("")
  const run = async (script) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "domh-"))
    const html = `<!doctype html><body><form>${body}<button>Go</button></form><pre id="o"></pre><script>Promise.resolve((${script})).then(r=>{document.getElementById('o').textContent=JSON.stringify(r)})</script></body>`
    fs.writeFileSync(path.join(d, "p.html"), html)
    try {
      const r = spawnSync(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", `--user-data-dir=${path.join(d, "pr")}`, "--virtual-time-budget=3000", "--dump-dom", `file://${path.join(d, "p.html")}`], { encoding: "utf8", timeout: 30000 })
      const m = /<pre id="o">([\s\S]*?)<\/pre>/.exec(r.stdout || ""); assert.ok(m, "the script ran")
      return m[1].replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    } finally { fs.rmSync(d, { recursive: true, force: true }) }
  }
  const viaElements = await run(elementsScript(normalize({ selector: "input", fields: ["value"] })))
  const viaScout = await run(scoutScript())
  for (const [, secret] of FIELDS) if (secret) {
    assert.ok(!viaElements.includes(secret), `read_elements must not read ${secret}`)
    assert.ok(!viaScout.includes(secret), `page_map must not read ${secret}`)
  }
  assert.ok(viaElements.includes("visible-ok"), "an ordinary field is still read")
  const scout = JSON.parse(viaScout)
  const hidden = scout.forms[0].fields.filter((f) => f.hidden).length
  assert.equal(hidden, 7, "page_map marks all seven secret fields as hidden, and the email field is not")
})
