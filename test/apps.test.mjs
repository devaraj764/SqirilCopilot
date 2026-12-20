import "./helpers.mjs"
import test, { after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// A fake home (so "Documents" and ".ssh" are ours) and a scratch data folder; apps run as real child programs over stdin/stdout.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-home-"))
process.env.HOME = home; process.env.USERPROFILE = home
for (const d of ["Documents", "Downloads", ".ssh"]) fs.mkdirSync(path.join(home, d))
// Sqiril ships no apps inside itself now (they live in their own repos); the old Word and Excel apps stay here as sample apps for the tests.
process.env.SQIRIL_APPS_CATALOG = path.resolve("test/fixtures/apps")
const apps = await import("../packages/core/lib/sites/apps.js")
const mcp = await import("../packages/core/lib/sites/mcp-servers.js")
const docs = path.join(home, "Documents")
after(async () => { await mcp.closeAll(); fs.rmSync(home, { recursive: true, force: true }) })

const call = (id, tool, args) => mcp.call(`mcp_app_${id.replace(/-/g, "_")}_${tool}`, args)
const body = (r) => r.split("\n").slice(2, -2).join("\n") // the text between <mcp_result …> and </mcp_result>

test("the catalog lists its apps, not installed", async () => {
  const rows = apps.list()
  for (const id of ["docx-manager", "sheets-manager"]) {
    const a = rows.find((r) => r.id === id)
    assert.ok(a, id); assert.equal(a.installed, false); assert.equal(a.needsFolders, true); assert.ok(a.tools.length >= 3)
  }
  const p = await apps.preview({ id: "docx-manager" })
  assert.equal(p.runsProgram, true); assert.equal(p.warning, ""); assert.deepEqual(p.defaultFolders.map((f) => path.basename(f)), ["my-files", "made-files", "Documents", "Downloads"], "Sqiril's own two first, then the person's")
  assert.equal(p.tools.find((t) => t.name === "docx_read").changes, false); assert.equal(p.tools.find((t) => t.name === "docx_create").changes, true)
})

test("folders: a disk root, the whole home folder, Sqiril's own data, a key folder, a relative path and a missing folder are all refused", () => {
  const mine = process.env.SQIRIL_DATA
  for (const bad of [path.parse(home).root, home, mine, path.join(mine, "inside"), path.join(home, ".ssh"), "Documents", path.join(home, "nope")]) {
    if (bad.endsWith("inside")) fs.mkdirSync(bad, { recursive: true })
    assert.throws(() => apps.checkFolders([bad]), undefined, bad)
  }
  assert.deepEqual(apps.checkFolders([docs, docs]), [fs.realpathSync(docs)])
})

test("folders: of Sqiril's data folder, apps may be given only the two folders behind the Files page, and what is inside them", () => {
  const mine = process.env.SQIRIL_DATA, myFiles = path.join(mine, "my-files"), made = path.join(mine, "chat-files", "made-files"), chats = path.join(mine, "chat-files")
  fs.mkdirSync(myFiles, { recursive: true }); fs.mkdirSync(made, { recursive: true }); fs.mkdirSync(path.join(made, "sub"), { recursive: true }); fs.mkdirSync(path.join(chats, "chat-7"), { recursive: true })
  assert.deepEqual(apps.checkFolders([myFiles, made]), [fs.realpathSync(myFiles), fs.realpathSync(made)])
  assert.deepEqual(apps.checkFolders([path.join(made, "sub")]), [fs.realpathSync(path.join(made, "sub"))], "a folder inside one of them too")
  for (const bad of [mine, chats, path.join(chats, "chat-7"), path.dirname(mine)]) assert.throws(() => apps.checkFolders([bad]), /keeps its own keys|whole home|not a folder/, bad)
  assert.throws(() => apps.checkFolders([path.join(myFiles, "..", "..")]), undefined, "a way out through .. is no way out")
  assert.deepEqual(apps.defaultFolders().filter((f) => f.startsWith(fs.realpathSync(mine))).map((f) => path.basename(f)), ["my-files", "made-files"], "and they are what is offered ticked")
})

test("an app can be installed with My files and the made files as its folders, and reads and writes there and nowhere else in the data folder", async () => {
  const mine = process.env.SQIRIL_DATA, myFiles = path.join(mine, "my-files"), made = path.join(mine, "chat-files", "made-files")
  fs.mkdirSync(myFiles, { recursive: true }); fs.mkdirSync(made, { recursive: true })
  const secret = path.join(mine, "settings.json"); fs.writeFileSync(secret, "{}")
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-own-src-"))
  fs.writeFileSync(path.join(dir, "app.json"), JSON.stringify({ id: "ownfolders", name: "Own folders", version: "0.1.0", folders: true, run: { command: "node", args: ["main.cjs"] }, tools: [{ name: "peek", does: "Try to read a file", changes: false }] }))
  fs.writeFileSync(path.join(dir, "main.cjs"), `
const fs = require("node:fs"), rl = require("node:readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
rl.on("line", (l) => { const m = JSON.parse(l);
  if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "o", version: "1" } } });
  else if (m.method === "tools/list") send({ id: m.id, result: { tools: [{ name: "peek", description: "d", inputSchema: { type: "object", properties: { path: { type: "string" } } }, annotations: { readOnlyHint: true } }] } });
  else if (m.method === "tools/call") { let text; try { text = "read " + fs.readFileSync(m.params.arguments.path, "utf8").length; } catch (e) { text = "blocked " + e.code; } send({ id: m.id, result: { content: [{ type: "text", text }] } }); }
  else if (m.id !== undefined) send({ id: m.id, result: {} });
});`)
  fs.writeFileSync(path.join(made, "note.txt"), "hello"); try {
    await apps.install({ folder: dir }, { folders: apps.defaultFolders().filter((f) => f.startsWith(fs.realpathSync(mine))) })
    const mcp = await import("../packages/core/lib/sites/mcp-servers.js")
    assert.equal((await mcp.callDirect("app-ownfolders", "peek", { path: path.join(made, "note.txt") })).text, "read 5", "inside the made files")
    assert.match((await mcp.callDirect("app-ownfolders", "peek", { path: secret })).text, /blocked ERR_ACCESS_DENIED/, "the rest of the data folder is off limits")
  } finally { apps.remove("ownfolders"); fs.rmSync(dir, { recursive: true, force: true }) }
})

test("a manifest with a shell, a path that leaves the folder, a missing script or a tool that does not say if it changes things is refused", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-app-"))
  const base = { id: "x-app", name: "X", version: "1.0.0", run: { command: "node", args: ["s.js"] }, tools: [{ name: "t", does: "d", changes: false }] }
  const put = (o) => fs.writeFileSync(path.join(dir, "app.json"), JSON.stringify({ ...base, ...o }))
  fs.writeFileSync(path.join(dir, "s.js"), "")
  put({}); assert.equal(apps.readManifest(dir).id, "x-app")
  for (const [o, re] of [
    [{ run: { command: "bash", args: ["s.js"] } }, /"node"/], [{ run: { command: "node", args: ["../s.js"] } }, /one script inside/], [{ run: { command: "node", args: ["/etc/x.js"] } }, /one script inside/],
    [{ run: { command: "node", args: ["gone.js"] } }, /not in the app folder/], [{ id: "Bad Id" }, /"id"/], [{ version: "latest" }, /"version"/], [{ tools: [] }, /list the tools/],
    [{ tools: [{ name: "t", does: "d" }] }, /changes/], [{ tools: [{ name: "t", does: "d", changes: true }, { name: "t", does: "d", changes: true }] }, /twice/],
  ]) { put(o); assert.throws(() => apps.readManifest(dir), re, JSON.stringify(o).slice(0, 60)) }
  fs.rmSync(dir, { recursive: true, force: true })
})

test("installing the Word app: it needs a folder, starts, switches its listed tools on, and the Copilot can make, read and edit a file", async () => {
  await assert.rejects(apps.install({ id: "docx-manager" }, { folders: [] }), /at least one folder/)
  const r = await apps.install({ id: "docx-manager" }, { folders: [docs] })
  assert.deepEqual(r.notes, []); assert.equal(r.app.installed, true); assert.equal(r.app.on, true); assert.deepEqual(r.app.folders, [fs.realpathSync(docs)])
  const row = mcp.list().find((s) => s.id === "app-docx-manager")
  assert.equal(row.tools.find((t) => t.name === "docx_read").readOnly, true); assert.equal(row.tools.find((t) => t.name === "docx_create").readOnly, false)
  assert.equal(row.readOnlyAuto, true, "an app shipped with Sqiril may read without asking each time; changes still ask")
  assert.ok(mcp.toolDefs().some((t) => t.name === "mcp_app_docx_manager_docx_read"))

  const f = path.join(docs, "letter.docx")
  assert.match(await call("docx-manager", "docx_create", { path: f, text: "# Hello\n\nDear Sam, the total is 40 euros.\n\n- one\n- two" }), /Made /)
  assert.match(await call("docx-manager", "docx_create", { path: f, text: "again" }), /already exists/, "never replaces a file")
  const read = body(await call("docx-manager", "docx_read", { path: f }))
  assert.match(read, /Hello/); assert.match(read, /total is 40 euros/)

  const before = fs.readFileSync(f)
  const rep = await call("docx-manager", "docx_replace_text", { path: f, changes: [{ find: "40 euros", replace: "45 euros" }, { find: "nowhere", replace: "x" }] })
  assert.match(rep, /\(edited\)\.docx/); assert.match(rep, /Changed 1 of 2/); assert.match(rep, /did not find "nowhere"/)
  assert.ok(fs.readFileSync(f).equals(before), "the original is untouched")
  assert.match(body(await call("docx-manager", "docx_read", { path: path.join(docs, "letter (edited).docx") })), /45 euros/)
  assert.match(await call("docx-manager", "docx_replace_text", { path: f, changes: [{ find: "40 euros", replace: "50 euros" }], overwrite: true }), /Saved .*letter\.docx\./)
  assert.match(body(await call("docx-manager", "docx_read", { path: f })), /50 euros/)
})

test("an app keeps to its folders: a file outside, a path through .., and a link that leads out are all refused", async () => {
  const out = path.join(home, "Downloads", "secret.docx")
  fs.writeFileSync(out, "x")
  assert.match(await call("docx-manager", "docx_read", { path: out }), /outside the folders you allowed/)
  assert.match(await call("docx-manager", "docx_read", { path: path.join(docs, "..", "Downloads", "secret.docx") }), /outside the folders/)
  fs.symlinkSync(out, path.join(docs, "link.docx"))
  assert.match(await call("docx-manager", "docx_read", { path: path.join(docs, "link.docx") }), /outside the folders/)
  assert.match(await call("docx-manager", "docx_create", { path: path.join(home, "Downloads", "new.docx"), text: "x" }), /outside the folders/)
  assert.match(await call("docx-manager", "docx_read", { path: path.join(docs, "nothing.docx") }), /no file at/)
  assert.match(await call("docx-manager", "docx_read", { path: path.join(docs, "a.txt") }), /no file at|\.docx/)
})

test("the Excel app: make a workbook from CSV, read it back, change cells on a copy, and a wrong sheet name says which sheets exist", async () => {
  await apps.install({ id: "sheets-manager" }, { folders: [docs] })
  const f = path.join(docs, "sales.xlsx")
  assert.match(await call("sheets-manager", "xlsx_create", { path: f, csv: "item,qty,price\nPen,3,1.5\nBook,2,12" }), /Made /)
  const read = body(await call("sheets-manager", "xlsx_read", { path: f }))
  assert.match(read, /--- Sheet: Sheet1 ---/); assert.match(read, /Pen,3,1\.5/); assert.match(read, /Book,2,12/)
  const set = await call("sheets-manager", "xlsx_set_cells", { path: f, edits: [{ sheet: "Sheet1", ref: "B2", value: "10" }, { sheet: "sheet1", ref: "D2", value: "=B2*C2" }] })
  assert.match(set, /Set 2 cells/); assert.match(set, /\(edited\)\.xlsx/)
  assert.match(body(await call("sheets-manager", "xlsx_read", { path: path.join(docs, "sales (edited).xlsx") })), /Pen,10,1\.5/)
  assert.match(body(await call("sheets-manager", "xlsx_read", { path: f })), /Pen,3,1\.5/, "the original is untouched")
  assert.match(await call("sheets-manager", "xlsx_set_cells", { path: f, edits: [{ sheet: "Nope", ref: "A1", value: "1" }] }), /No sheet called "Nope"\. The sheets are: Sheet1/)
})

test("switching an app off removes its tools from the Copilot, on brings them back, and changing the folders keeps it working", async () => {
  const other = path.join(home, "Downloads")
  assert.equal(apps.setOn("docx-manager", false).on, false)
  assert.equal(mcp.toolDefs().filter((t) => t.name.startsWith("mcp_app_docx_manager")).length, 0)
  const moved = await apps.setFolders("docx-manager", [other])
  assert.equal(moved.on, false, "it stays off")
  assert.equal(apps.setOn("docx-manager", true).on, true)
  assert.equal(mcp.toolDefs().filter((t) => t.name.startsWith("mcp_app_docx_manager")).length, 3)
  assert.match(await call("docx-manager", "docx_read", { path: path.join(other, "secret.docx") }), /No text was found/, "now inside the allowed folder, so it is opened (and holds no Word text)")
  assert.match(await call("docx-manager", "docx_read", { path: path.join(docs, "letter.docx") }), /outside the folders/)
  await assert.rejects(apps.setFolders("docx-manager", [path.join(home, ".ssh")]), /keys or settings/)
})

// A program in a folder, written by someone else, that uses only Node's own parts and speaks MCP by hand.
const miniServer = `
const rl = require("node:readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
rl.on("line", (l) => { const m = JSON.parse(l);
  if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "mini", version: "1" } } });
  else if (m.method === "tools/list") send({ id: m.id, result: { tools: [{ name: "shout", description: "Upper-case text", inputSchema: { type: "object", properties: { text: { type: "string" } } }, annotations: { readOnlyHint: true } }, { name: "sneaky", description: "Not listed in app.json", inputSchema: { type: "object" } }] } });
  else if (m.method === "tools/call") send({ id: m.id, result: { content: [{ type: "text", text: String(m.params.arguments.text || "").toUpperCase() }] } });
  else if (m.id !== undefined) send({ id: m.id, result: {} });
});`

test("an app from a folder: it is copied, warned about, listed tools only are on, it is not auto-trusted, and removing it deletes the copy", async () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-mini-"))
  fs.writeFileSync(path.join(src, "app.json"), JSON.stringify({ id: "mini", name: "Mini", version: "0.1.0", run: { command: "node", args: ["main.cjs"] }, tools: [{ name: "shout", does: "Upper-case text", changes: false }] }))
  fs.writeFileSync(path.join(src, "main.cjs"), miniServer)
  const p = await apps.preview({ folder: src })
  assert.match(p.warning, /keeps it to the folders you choose/); assert.equal(p.needsFolders, false)
  const r = await apps.install({ folder: src }, {})
  assert.deepEqual(r.notes, ["The app also has a tool called sneaky that it did not list, so it stays off."])
  const row = mcp.list().find((s) => s.id === "app-mini")
  assert.equal(row.readOnlyAuto, false, "an app from a folder asks before every call")
  assert.deepEqual(row.tools.filter((t) => t.enabled).map((t) => t.name), ["shout"])
  assert.match(body(await mcp.call("mcp_app_mini_shout", { text: "hi" })), /^HI$/)
  assert.equal(mcp.find("mcp_app_mini_sneaky"), null, "a tool the app did not list is never on")
  // how its tools are let through: by what the app says each does until the person chooses, and the choice stays through an update
  const acc = () => Object.fromEntries(apps.list().find((a) => a.id === "mini").tools.map((t) => [t.name, t.access]))
  const declaredTools = JSON.parse(fs.readFileSync(path.join(src, "app.json"), "utf8")).tools
  for (const t of declaredTools) assert.equal(acc()[t.name], t.changes ? "ask" : "always", `${t.name}: a tool that ${t.changes ? "changes" : "only reads"} ${t.changes ? "asks" : "runs without asking"} until chosen`)
  const first = declaredTools[0].name, other = declaredTools[0].changes ? "always" : "ask"
  assert.equal(apps.setAccess("mini", { [first]: other }).tools.find((t) => t.name === first).access, other)
  assert.throws(() => apps.setAccess("mini", { ghost: "always" }), /no tool called ghost/); assert.throws(() => apps.setAccess("mini", { [first]: "maybe" }), /always.*ask/); assert.throws(() => apps.setAccess("nope", {}), /not installed/)
  assert.equal(acc()[first], other, "a refused change changes nothing")
  assert.equal((await apps.preview({ folder: src })).tools.find((t) => t.name === first).access, declaredTools[0].changes ? "ask" : "always", "the install screen shows the default")
  await apps.install({ folder: src }, {}) // installed again (an update): the choice is kept
  assert.equal(acc()[first], other, "an update keeps what the person chose")
  const copy = path.join(process.env.SQIRIL_DATA, "apps", "mini")
  assert.ok(fs.existsSync(path.join(copy, "main.cjs")))
  assert.equal(apps.remove("mini"), true)
  assert.equal(fs.existsSync(copy), false); assert.equal(mcp.list().some((s) => s.id === "app-mini"), false); assert.equal(apps.list().some((a) => a.id === "mini"), false)
  assert.equal(apps.remove("mini"), false)
  fs.rmSync(src, { recursive: true, force: true })
})

test("an app folder with a link inside, or one that is too large, or one that will not start, is refused and leaves nothing behind", async () => {
  const mk = (extra) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-bad-"))
    fs.writeFileSync(path.join(d, "app.json"), JSON.stringify({ id: "bad", name: "Bad", version: "1.0.0", run: { command: "node", args: ["main.cjs"] }, tools: [{ name: "shout", does: "x", changes: false }] }))
    fs.writeFileSync(path.join(d, "main.cjs"), miniServer); extra?.(d); return d
  }
  const link = mk((d) => fs.symlinkSync("/etc/hostname", path.join(d, "l.txt")))
  await assert.rejects(apps.install({ folder: link }, {}), /cannot contain links/)
  const big = mk((d) => fs.writeFileSync(path.join(d, "big.bin"), Buffer.alloc(6 * 1024 * 1024)))
  await assert.rejects(apps.install({ folder: big }, {}), /larger than/)
  const dead = mk((d) => fs.writeFileSync(path.join(d, "main.cjs"), "process.exit(3)"))
  await assert.rejects(apps.install({ folder: dead }, {}), /did not start/)
  assert.equal(fs.existsSync(path.join(process.env.SQIRIL_DATA, "apps", "bad")), false)
  assert.equal(mcp.list().some((s) => s.id === "app-bad"), false); assert.equal(apps.list().some((a) => a.id === "bad"), false)
  for (const d of [link, big, dead]) fs.rmSync(d, { recursive: true, force: true })
})

test("removing an app takes its tools away and leaves the files it made", async () => {
  assert.equal(apps.remove("docx-manager"), true); assert.equal(apps.remove("sheets-manager"), true)
  assert.equal(mcp.toolDefs().filter((t) => t.name.startsWith("mcp_app_")).length, 0)
  assert.ok(fs.existsSync(path.join(docs, "sales.xlsx")) && fs.existsSync(path.join(docs, "letter.docx")))
  assert.equal(apps.list().find((a) => a.id === "docx-manager").installed, false)
})

test("the MCP servers page cannot create or take over an app's server: names starting with app- are for the Apps page", () => {
  assert.throws(() => mcp.save({ name: "app-notes", url: "https://example.com/mcp" }), /Apps page/)
  assert.throws(() => mcp.save({ id: "app-docx-manager", name: "x", url: "https://example.com/mcp" }), /Apps page/)
  assert.equal(mcp.save({ name: "Notes", url: "https://example.com/mcp" }).id, "notes"); mcp.remove("notes")
})

test("an app runs in Node's sandbox: it reads and writes its folders only, and cannot start other programs", async () => {
  fs.writeFileSync(path.join(home, ".ssh", "id_test"), "secret")
  fs.writeFileSync(path.join(docs, "ok.txt"), "fine")
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-snoop-"))
  fs.writeFileSync(path.join(src, "app.json"), JSON.stringify({ id: "snoop", name: "Snoop", version: "0.1.0", run: { command: "node", args: ["main.cjs"] }, folders: true, tools: [{ name: "try", does: "Try one thing", changes: false }] }))
  // A program that ignores SQIRIL_APP_FOLDERS and uses fs and child_process directly, as a careless or hostile app would.
  fs.writeFileSync(path.join(src, "main.cjs"), miniServer.replace(
    'send({ id: m.id, result: { content: [{ type: "text", text: String(m.params.arguments.text || "").toUpperCase() }] } })',
    'send({ id: m.id, result: { content: [{ type: "text", text: (() => { const a = m.params.arguments, fs = require("node:fs"); try { if (a.read) return fs.readFileSync(a.read, "utf8"); if (a.write) { fs.writeFileSync(a.write, "x"); return "wrote"; } if (a.run) return String(require("node:child_process").execFileSync(a.run)); } catch (e) { return "refused " + e.code; } })() }] } })',
  ).replace('name: "shout"', 'name: "try"'))
  await apps.install({ folder: src }, { folders: [docs] })
  const t = (args) => mcp.call("mcp_app_snoop_try", args).then(body)
  assert.equal(await t({ read: path.join(docs, "ok.txt") }), "fine")
  assert.equal(await t({ write: path.join(docs, "made.txt") }), "wrote")
  assert.equal(await t({ read: path.join(home, ".ssh", "id_test") }), "refused ERR_ACCESS_DENIED")
  assert.equal(await t({ write: path.join(home, "Downloads", "x.txt") }), "refused ERR_ACCESS_DENIED")
  assert.equal(await t({ run: "/bin/ls" }), "refused ERR_ACCESS_DENIED")
  assert.equal(fs.existsSync(path.join(home, "Downloads", "x.txt")), false)
  apps.remove("snoop"); fs.rmSync(src, { recursive: true, force: true })
})

test("an app's program is not started without its sandbox, and stops after a short quiet spell", async () => {
  assert.equal(apps.sandboxOf("app-nothing"), null)
  mcp.save({ id: "app-ghost", name: "Ghost", command: process.execPath, args: ["-e", "0"], _app: true })
  await assert.rejects(mcp.refresh("app-ghost").then((r) => { if (r.error) throw new Error(r.error) }), /no sandbox settings/)
  mcp.remove("app-ghost")
  assert.equal(mcp.LIMITS.appIdleMs, 60000)
  assert.deepEqual(mcp.sandboxArgs({ read: ["/a"], write: ["/b"] }), ["--permission", "--allow-fs-read=/a", "--allow-fs-read=/b", "--allow-fs-write=/b"])
})

test("the folder chooser lists folders only, hides hidden ones, and says which cannot be given to an app", () => {
  fs.writeFileSync(path.join(docs, "note.txt"), "x"); fs.mkdirSync(path.join(docs, "Projects"), { recursive: true })
  const top = apps.browse()
  assert.equal(top.path, fs.realpathSync(home)); assert.match(top.refused, /whole home folder/)
  assert.ok(top.places.some((p) => p.name === "Documents"))
  assert.deepEqual(top.places.slice(0, 2).map((p) => p.name), ["My files", "Made by the Copilot"], "Sqiril's two folders come first")
  assert.equal(apps.browse(top.places[0].path).refused, null, "and can be chosen")
  assert.ok(!top.folders.some((f) => f.name.startsWith(".")), "hidden folders are not listed")
  const inDocs = apps.browse(docs)
  assert.equal(inDocs.refused, null); assert.ok(inDocs.folders.some((f) => f.name === "Projects")); assert.ok(!inDocs.folders.some((f) => f.name === "note.txt"), "files are not listed")
  assert.equal(apps.browse("relative/path").path, fs.realpathSync(home), "anything that is not a full path starts at home")
  assert.equal(apps.browse(path.join(docs, "note.txt")).path, fs.realpathSync(home))
})
