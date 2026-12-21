import "./helpers.mjs"
import test, { after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// A fake home, a scratch data folder, and the Word fixture app (it really runs, in the sandbox).
const home = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-appfiles-"))
process.env.HOME = home; process.env.USERPROFILE = home
for (const d of ["Documents", "Downloads"]) fs.mkdirSync(path.join(home, d))
process.env.SQIRIL_APPS_CATALOG = path.resolve("test/fixtures/apps")
const apps = await import("../packages/core/lib/sites/apps.js")
const mcp = await import("../packages/core/lib/sites/mcp-servers.js")
const screens = await import("../packages/core/lib/sites/app-screens.js")
const docs = fs.realpathSync(path.join(home, "Documents")), down = fs.realpathSync(path.join(home, "Downloads"))
after(async () => { await mcp.closeAll(); fs.rmSync(home, { recursive: true, force: true }) })
const call = (id, tool, args) => mcp.call(`mcp_app_${id.replace(/-/g, "_")}_${tool}`, args)

test("a read-only folder: the app can still read there, its sandbox no longer lets it write, and the choice is kept and shown", async () => {
  const r = await apps.install({ id: "docx-manager" }, { folders: [docs, down], readonly: [down] })
  assert.deepEqual(r.app.folders, [docs, down]); assert.deepEqual(r.app.readonly, [down])
  const box = apps.sandboxOf("app-docx-manager")
  assert.ok(box.read.includes(down), "read-only is still read"); assert.ok(!box.write.includes(down), "but not written"); assert.ok(box.write.includes(docs))
  assert.match(await call("docx-manager", "docx_create", { path: path.join(docs, "a.docx"), text: "# A\n\nhello" }), /Made /)
  const refused = await call("docx-manager", "docx_create", { path: path.join(down, "b.docx"), text: "# B" })
  assert.doesNotMatch(refused, /Made /); assert.ok(!fs.existsSync(path.join(down, "b.docx")), "nothing was written into the read-only folder")
  fs.copyFileSync(path.join(docs, "a.docx"), path.join(down, "c.docx"))
  assert.match(await call("docx-manager", "docx_read", { path: path.join(down, "c.docx") }), /hello/, "reading there still works")
})

test("changing the folders changes what is read-only, and a read-only choice for a folder the app was not given is dropped", async () => {
  let a = await apps.setFolders("docx-manager", [docs, down], [docs, path.join(home, "Documents", "..", "Documents")])
  assert.deepEqual(a.readonly, [docs]); assert.ok(apps.sandboxOf("app-docx-manager").write.includes(down))
  a = await apps.setFolders("docx-manager", [docs], [down]) // down is no longer given
  assert.deepEqual(a.readonly, []); assert.ok(!a.folders.includes(down))
  a = await apps.setFolders("docx-manager", [docs, down], [down]); assert.deepEqual(a.readonly, [down])
  a = await apps.setFolders("docx-manager", [docs, down]); assert.deepEqual(a.readonly, [], "no choice given: everything may be changed again")
  await apps.setFolders("docx-manager", [docs, down], [down])
})

test("the file manager: the folders first, then what is in one; hidden files, links out and folders the app was not given are not shown", () => {
  fs.mkdirSync(path.join(docs, "Reports")); fs.writeFileSync(path.join(docs, "plan.docx"), "x"); fs.writeFileSync(path.join(docs, "notes.txt"), "abc"); fs.writeFileSync(path.join(docs, ".hidden.docx"), "x")
  fs.writeFileSync(path.join(home, "outside.docx"), "x"); fs.symlinkSync(path.join(home, "outside.docx"), path.join(docs, "link.docx"))
  const roots = apps.files("docx-manager")
  assert.deepEqual(roots.roots.map((r) => [r.name, r.readonly, r.exists]), [["Documents", false, true], ["Downloads", true, true]])
  const d = apps.files("docx-manager", docs)
  assert.equal(d.readonly, false); assert.equal(d.parent, ""); assert.equal(d.root, docs)
  assert.deepEqual(d.entries.map((e) => e.name), ["Reports", "a.docx", "notes.txt", "plan.docx"], "folders first, then by name; no hidden file, no link out")
  assert.equal(d.entries.find((e) => e.name === "plan.docx").opens, false, "the fixture app has no screen, so it opens nothing")
  assert.equal(d.entries.find((e) => e.name === "notes.txt").size, 3)
  const sub = apps.files("docx-manager", path.join(docs, "Reports")); assert.equal(sub.parent, docs)
  assert.equal(apps.files("docx-manager", down).readonly, true)
  for (const bad of [home, path.join(docs, ".."), "Documents", "", path.join(docs, "nope")].slice(0, 4)) if (bad) assert.throws(() => apps.files("docx-manager", bad), /not one this app was given|not a folder path|not there/, bad)
  assert.throws(() => apps.files("nobody", docs), /not installed/)
})

test("new folder and rename work in a folder the app may change, and are refused in a read-only one, for odd names and for the app's own folders", () => {
  assert.ok(apps.makeFolder("docx-manager", docs, "Letters").entries.some((e) => e.name === "Letters" && e.folder))
  assert.throws(() => apps.makeFolder("docx-manager", docs, "Letters"), /already there/)
  for (const bad of ["", "  ", "a/b", "..", ".x", "a\\b", "x".repeat(121)]) assert.throws(() => apps.makeFolder("docx-manager", docs, bad), /plain name/, JSON.stringify(bad))
  assert.throws(() => apps.makeFolder("docx-manager", down, "New"), /read-only/)
  assert.throws(() => apps.makeFolder("docx-manager", home, "New"), /not one this app was given/)
  const r = apps.renameIn("docx-manager", path.join(docs, "notes.txt"), "ideas.txt")
  assert.ok(r.entries.some((e) => e.name === "ideas.txt")); assert.ok(!r.entries.some((e) => e.name === "notes.txt")); assert.ok(fs.existsSync(path.join(docs, "ideas.txt")))
  assert.throws(() => apps.renameIn("docx-manager", path.join(docs, "ideas.txt"), "plan.docx"), /already there/)
  assert.throws(() => apps.renameIn("docx-manager", path.join(docs, "ideas.txt"), "../escape.txt"), /plain name/)
  assert.throws(() => apps.renameIn("docx-manager", path.join(down, "c.docx"), "d.docx"), /read-only/)
  assert.throws(() => apps.renameIn("docx-manager", docs, "Papers"), /one of the folders given|not one this app/, "a folder given to the app is changed under Folders")
  assert.throws(() => apps.renameIn("docx-manager", path.join(home, "outside.docx"), "x.docx"), /not one this app was given/)
  assert.throws(() => apps.renameIn("docx-manager", path.join(docs, "gone.txt"), "x.txt"), /not there any more/)
})

test("a file shown in the file manager can be named to the app's window as at:<path>, but only inside the app's folders and only for a kind it opens", () => {
  const screen = { id: "docx-manager", name: "Word", opens: [".docx"] }
  const f = path.join(docs, "plan.docx")
  assert.deepEqual(screens.fileFor(screen, `at:${f}`), { path: f, name: "plan.docx" })
  assert.throws(() => screens.fileFor(screen, `at:${path.join(home, "outside.docx")}`), /cannot reach/, "a file the app was not given")
  assert.throws(() => screens.fileFor(screen, `at:${path.join(docs, "link.docx")}`), /cannot reach/, "a link that leads out resolves to where it leads")
  assert.throws(() => screens.fileFor(screen, `at:${path.join(docs, "ideas.txt")}`), /does not open/)
  for (const bad of ["at:", "at:relative.docx", `at:${path.join(docs, "gone.docx")}`, `at:${docs}`, "at:/etc/hostname"]) assert.throws(() => screens.fileFor(screen, bad), undefined, bad)
})
