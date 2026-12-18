import "./helpers.mjs"
import test, { after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// Someone installed the Word app when Sqiril still shipped it. After the update Sqiril no longer has it: its tools must be switched off at
// start, so the Copilot never calls a program that is not there, and the Apps page must say that File tools replaced it.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-home-"))
process.env.HOME = home; process.env.USERPROFILE = home
const docs = path.join(home, "Documents"); fs.mkdirSync(docs)
const empty = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-catalog-"))
process.env.SQIRIL_APPS_CATALOG = path.resolve("test/fixtures/apps")
const before = await import("../packages/core/lib/sites/apps.js")
const mcp = await import("../packages/core/lib/sites/mcp-servers.js")
after(async () => { await mcp.closeAll(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(empty, { recursive: true, force: true }) })

test("Sqiril itself ships no apps now: the catalog folder holds only the list of apps from other repos", () => {
  const shipped = fs.readdirSync("packages/core/apps", { withFileTypes: true })
  assert.deepEqual(shipped.filter((d) => d.isDirectory()).map((d) => d.name), [])
  const list = JSON.parse(fs.readFileSync("packages/core/apps/external.json", "utf8")).apps
  const ft = list.find((a) => a.id === "file-tools")
  assert.ok(ft, "File tools is on the list"); assert.match(ft.url, /^https:\/\/github\.com\/devaraj764\/sqiril-file-tools\/releases\/download\//); assert.match(ft.sha256, /^[0-9a-f]{64}$/)
})

test("an app Sqiril no longer ships: its tools are switched off at start and the Apps page says what replaced it", async () => {
  await before.install({ id: "docx-manager" }, { folders: [docs] })
  assert.ok(mcp.toolDefs().some((t) => t.name.startsWith("mcp_app_docx_manager_")))
  await mcp.closeAll()
  process.env.SQIRIL_APPS_CATALOG = empty // the update: the app is not in Sqiril any more
  const updated = await import("../packages/core/lib/sites/apps.js?after-update")
  updated.retireGone()
  assert.equal(mcp.toolDefs().filter((t) => t.name.startsWith("mcp_app_docx_manager_")).length, 0)
  const row = updated.list().find((a) => a.id === "docx-manager")
  assert.equal(row.installed, true); assert.equal(row.on, false); assert.match(row.error, /now part of File tools/)
  assert.equal(updated.remove("docx-manager"), true)
  assert.equal(updated.list().some((a) => a.id === "docx-manager"), false)
})
