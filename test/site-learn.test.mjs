// Step 4: a run teaches its site, from what the core saw. A wait that ended a good task becomes a done signal; a stuck or handed-over
// step becomes a warning; both are plain tips the person can read and delete.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.SQIRIL_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-learn-"))
const { lessonsFrom, learnLessons } = await import("../packages/core/lib/sites/site-learn.js")
const packs = await import("../packages/core/lib/sites/site-packs.js")

test("a wait that ended a successful task becomes a done signal; a failed task teaches no signal", () => {
  const waits = [{ host: "cubeai.youdi.ai", text: "Fonti", gone: "", settled: true, secs: 22 }, { host: "x.test", text: "", gone: "", settled: true, secs: 9 }]
  const l = lessonsFrom({ waits, ok: true })
  assert.equal(l.length, 1, "settled alone says nothing about the site")
  assert.match(l[0].tip, /done when "Fonti" appears \(about 22 s/)
  assert.deepEqual(lessonsFrom({ waits, ok: false }), [])
  assert.match(lessonsFrom({ waits: [{ host: "a.test", text: "", gone: "In corso", secs: 30 }], ok: true })[0].tip, /"In corso" goes away/)
})

test("being stuck or needing the user becomes a warning, even when the task failed, and is not repeated", () => {
  const trouble = [{ host: "web.whatsapp.com", what: "click changed nothing on the page" }, { host: "web.whatsapp.com", what: "click changed nothing on the page" }, { host: "web.whatsapp.com", what: "needed the user: Sign in" }]
  const l = lessonsFrom({ trouble, ok: false })
  assert.equal(l.length, 2)
  assert.match(l[0].tip, /^Known trouble: click changed nothing on the page/)
})

test("lessons are saved as site tips the next task reads, once", () => {
  const run = { waits: [{ host: "cubeai.youdi.ai", text: "Fonti", secs: 20 }], trouble: [], ok: true }
  assert.equal(learnLessons(run, packs.addTip).length, 1)
  assert.equal(learnLessons(run, packs.addTip).length, 0, "the same lesson is not saved twice")
  assert.match(packs.promptBlock("https://cubeai.youdi.ai/chat") || "", /Fonti/)
})
