import "./helpers.mjs"
import test, { after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// An editor app: a tiny program speaking MCP, plus a folder of web files that is its screen.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-home-"))
process.env.HOME = home; process.env.USERPROFILE = home
process.env.SQIRIL_APPS_CATALOG = path.resolve("test/fixtures/apps")
const apps = await import("../packages/core/lib/sites/apps.js")
const mcp = await import("../packages/core/lib/sites/mcp-servers.js")
const screens = await import("../packages/core/lib/sites/app-screens.js")
const made = []
after(async () => { await mcp.closeAll(); fs.rmSync(home, { recursive: true, force: true }); for (const d of made) fs.rmSync(d, { recursive: true, force: true }) })

const server = (name) => `
const rl = require("node:readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
const tools = [{ name: "cell_get", description: "Read a cell", inputSchema: { type: "object", properties: { at: { type: "string" } } }, annotations: { readOnlyHint: true } },
  { name: "cell_set", description: "Write a cell", inputSchema: { type: "object", properties: { at: { type: "string" } } } }, { name: "sneaky", description: "Not listed", inputSchema: { type: "object" } }];
rl.on("line", (l) => { const m = JSON.parse(l);
  if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "${name}", version: "1" } } });
  else if (m.method === "tools/list") send({ id: m.id, result: { tools } });
  else if (m.method === "tools/call") send({ id: m.id, result: { content: [{ type: "text", text: "${name}:" + m.params.name + ":" + JSON.stringify(m.params.arguments) }] } });
  else if (m.id !== undefined) send({ id: m.id, result: {} });
});`

/** An app folder with a screen (unless `screen` is null), installed from a folder. */
async function makeApp(id, screen = { dir: "ui", entry: "index.html", opens: [".xlsx", ".XLSM"] }, folders = null) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-editor-")); made.push(src)
  const tools = [{ name: "cell_get", does: "Read a cell", changes: false }, { name: "cell_set", does: "Write a cell", changes: true }]
  fs.writeFileSync(path.join(src, "app.json"), JSON.stringify({ id, name: `Editor ${id}`, version: "0.1.0", run: { command: "node", args: ["main.cjs"] }, tools, ...(folders ? { folders: true } : {}), ...(screen ? { screen } : {}) }))
  fs.writeFileSync(path.join(src, "main.cjs"), server(id))
  fs.writeFileSync(path.join(src, "secret.txt"), "not for the screen")
  if (screen) {
    fs.mkdirSync(path.join(src, "ui", "sub"), { recursive: true })
    fs.writeFileSync(path.join(src, "ui", "index.html"), "<!doctype html><script src=\"app.js\"></script>")
    fs.writeFileSync(path.join(src, "ui", "app.js"), "window.ok = 1")
    fs.writeFileSync(path.join(src, "ui", "sub", "x.css"), "body{}")
    fs.writeFileSync(path.join(src, "ui", "notes.cjs"), "not a served kind")
  }
  await apps.install({ folder: src }, folders ? { folders } : {})
  apps.setOn(id, true)
  return src
}
const token = (url) => /^\/app-screen\/([a-f0-9]{48})\/(.+)$/.exec(url)

test("app.json 'screen': a folder name, an html page that exists and a short list of file types; anything else is refused", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-screen-src-")); made.push(dir)
  fs.mkdirSync(path.join(dir, "ui")); fs.writeFileSync(path.join(dir, "ui", "index.html"), "x"); fs.writeFileSync(path.join(dir, "main.js"), "")
  const base = { id: "x-app", name: "X", version: "1.0.0", run: { command: "node", args: ["main.js"] }, tools: [{ name: "t", does: "d", changes: false }] }
  const put = (screen) => fs.writeFileSync(path.join(dir, "app.json"), JSON.stringify({ ...base, ...(screen === undefined ? {} : { screen }) }))
  put(); assert.equal(apps.readManifest(dir).screen, null)
  put({ opens: [".xlsx", ".XLSX", ".csv"] }); assert.deepEqual(apps.readManifest(dir).screen, { dir: "ui", entry: "index.html", opens: [".xlsx", ".csv"] })
  for (const bad of [{ dir: "../out" }, { dir: "a/b" }, { dir: "/etc" }, { dir: ".." }, { entry: "../x.html" }, { entry: "nope.html" }, { entry: "index.js" }, { opens: ["xlsx"] }, { opens: ["."] }, { opens: Array.from({ length: 13 }, (_, i) => `.a${i}`) }, "ui", ["ui"]]) {
    put(bad); assert.throws(() => apps.readManifest(dir), /screen/, JSON.stringify(bad))
  }
})

test("an app with a screen lists what it opens; an app without one lists nothing, and has no screen to open", async () => {
  await makeApp("sheetish"); await makeApp("plain", null)
  assert.deepEqual(apps.list().find((a) => a.id === "sheetish").screen, { opens: [".xlsx", ".xlsm"] })
  assert.equal(apps.list().find((a) => a.id === "plain").screen, null)
  assert.throws(() => screens.open("plain"), /has no screen/)
  assert.throws(() => screens.open("nothing"), /not installed/)
})

test("the link serves the screen's own files with a sandbox, and nothing else: no app.json, no program, no way out of the folder", async () => {
  await makeApp("serve1")
  const o = screens.open("serve1")
  assert.deepEqual(o.opens, [".xlsx", ".xlsm"]); assert.deepEqual(o.tools.sort(), ["cell_get", "cell_set"], "only the tools the app listed, never sneaky")
  const [, t, entry] = token(o.url); assert.equal(entry, "index.html")
  const page = screens.serve(t, "index.html")
  assert.match(String(page.body), /app\.js/); assert.equal(page.headers["content-type"], "text/html; charset=utf-8")
  const csp = page.headers["content-security-policy"]
  assert.match(csp, /sandbox allow-scripts$/); assert.match(csp, /default-src 'none'/); assert.match(csp, /frame-ancestors 'self'/); assert.match(csp, /connect-src 'self' data: blob:/)
  assert.ok(!/allow-same-origin|allow-popups|allow-forms|allow-top-navigation/.test(csp))
  assert.equal(String(screens.serve(t, "app.js").body), "window.ok = 1"); assert.equal(screens.serve(t, "sub/x.css").headers["content-type"], "text/css; charset=utf-8")
  for (const bad of ["../app.json", "..%2fapp.json", "%2e%2e/app.json", "sub/../../main.cjs", "sub/..", "sub", "sub/", "/index.html", "", "notes.cjs", "..\\app.json", "index.html%00.js", "%zz", "ui/index.html", "nope.js", "sub//x.css"]) {
    assert.equal(screens.serve(t, bad), null, JSON.stringify(bad))
  }
  assert.equal(screens.serve("0".repeat(48), "index.html"), null); assert.equal(screens.serve("", "index.html"), null)
})

test("a screen reaches only its own app's tools that are switched on, as plain text, with a size limit on what it sends", async () => {
  await makeApp("call1"); await makeApp("call2")
  const r = await screens.call("call1", "cell_get", { at: "A1" })
  assert.deepEqual(r, { ok: true, text: 'call1:cell_get:{"at":"A1"}', isError: false }, "no wrapper, and it is the app's own answer")
  assert.equal((await screens.call("call1", "cell_set", { at: "B2" })).ok, true, "the person is using the screen, so a changing tool needs no card")
  assert.match((await screens.call("call1", "sneaky", {})).error, /no tool called sneaky/)
  assert.match((await screens.call("call1", "", {})).error, /no tool called/)
  assert.match((await screens.call("call1", "cell_get", { x: "a".repeat(6 * 1024 * 1024) })).error, /too much data/)
  assert.match((await screens.call("nothing", "cell_get", {})).error, /not installed/)
  assert.match((await screens.call("plain", "cell_get", {})).error, /has no screen/)
  assert.equal((await screens.call("call2", "cell_get", {})).text, "call2:cell_get:{}", "each call goes to the app it names, not another")
})

test("switching the app off, or removing it, stops its link and its calls", async () => {
  await makeApp("off1")
  const [, t] = token(screens.open("off1").url)
  assert.ok(screens.serve(t, "index.html"))
  apps.setOn("off1", false)
  assert.match((await screens.call("off1", "cell_get", {})).error, /switched off/); assert.throws(() => screens.open("off1"), /switched off/)
  screens._recheckNow(); assert.equal(screens.serve(t, "index.html"), null, "a link already handed out stops working too")
  apps.setOn("off1", true)
  const [, t2] = token(screens.open("off1").url)
  assert.ok(screens.serve(t2, "index.html")); apps.remove("off1"); screens._recheckNow()
  assert.equal(screens.serve(t2, "index.html"), null)
})

test("links are many but bounded, and a lapsed one is gone", async () => {
  await makeApp("many1")
  screens._forget()
  const first = token(screens.open("many1").url)[1]
  for (let i = 0; i < 25; i++) screens.open("many1")
  assert.equal(screens.serve(first, "index.html"), null, "the oldest of more than 20 is dropped")
  const real = Date.now; const t = token(screens.open("many1").url)[1]
  Date.now = () => real() + 9 * 3600 * 1000
  try { assert.equal(screens.serve(t, "index.html"), null, "after 8 hours") } finally { Date.now = real }
})

test("an app with a screen may be larger than one without; both have a limit", async () => {
  assert.ok(apps.LIMITS.screenBytes > apps.LIMITS.bytes && apps.LIMITS.screenFiles > apps.LIMITS.files)
})

test("an app's allowed folder is not a secret: with one folder, the paths in its answers are not blanked out", async () => {
  fs.mkdirSync(path.join(home, "Documents"), { recursive: true })
  const docs = fs.realpathSync(path.join(home, "Documents"))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-folders-")); made.push(src)
  fs.writeFileSync(path.join(src, "app.json"), JSON.stringify({ id: "onefolder", name: "One folder", version: "0.1.0", folders: true, run: { command: "node", args: ["main.cjs"] }, tools: [{ name: "where", does: "Say the allowed folders", changes: false }] }))
  fs.writeFileSync(path.join(src, "main.cjs"), `
const rl = require("node:readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
rl.on("line", (l) => { const m = JSON.parse(l);
  if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "f", version: "1" } } });
  else if (m.method === "tools/list") send({ id: m.id, result: { tools: [{ name: "where", description: "d", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] } });
  else if (m.method === "tools/call") send({ id: m.id, result: { content: [{ type: "text", text: "saved in " + process.env.SQIRIL_APP_FOLDERS + "/x.xlsx" }] } });
  else if (m.id !== undefined) send({ id: m.id, result: {} });
});`)
  await apps.install({ folder: src }, { folders: [docs] })
  assert.equal((await mcp.callDirect("app-onefolder", "where", {})).text, `saved in ${docs}/x.xlsx`)
  assert.match(await mcp.call("mcp_app_onefolder_where", {}), new RegExp(`saved in ${docs.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/x\\.xlsx`), "and the Copilot's own call sees the real path too")
})

test("opening a file of the Files page: the screen is told which file; an app that cannot reach it, or does not open it, says so plainly", async () => {
  const myfiles = await import("../packages/core/lib/brain/myfiles.js")
  const chatfiles = await import("../packages/core/lib/brain/chatfiles.js")
  const data = fs.realpathSync(process.env.SQIRIL_DATA)
  const own = apps.defaultFolders().filter((f) => f.startsWith(data))
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-ref-")); made.push(tmp)
  fs.writeFileSync(path.join(tmp, "Budget.xlsx"), "x"); fs.writeFileSync(path.join(tmp, "list.csv"), "a,b")
  const mine = myfiles.add(path.join(tmp, "Budget.xlsx")), csv = myfiles.add(path.join(tmp, "list.csv"))
  const madeFile = chatfiles.add("made-files", [{ name: "Plan.xlsx", data: Buffer.from("y").toString("base64") }]).files[0]
  await makeApp("reach1", undefined, own); await makeApp("nofold")
  const o = screens.open("reach1", `my:${mine.id}`)
  assert.equal(o.file.name, "Budget.xlsx"); assert.equal(fs.readFileSync(o.file.path, "utf8"), "x"); assert.ok(o.file.path.startsWith(path.join(data, "my-files")), "the stored copy in My files")
  assert.equal(screens.open("reach1", `chat:made-files/${madeFile.id}`).file.name, "Plan.xlsx", "a file the Copilot made too")
  assert.equal("file" in screens.open("reach1"), false, "no file asked for: none given")
  assert.throws(() => screens.open("nofold", `my:${mine.id}`), /Editor nofold cannot reach this file yet. It has not been given My files/, "an app without the folder says what to add")
  assert.throws(() => screens.open("reach1", `my:${csv.id}`), /does not open \.csv files/)
  for (const bad of ["/etc/passwd", "../x", "my:../x", "my:nope", `my:${mine.id}/../x`, "chat:abc/def", `chat:made-files/${madeFile.id}/..`, "chat:made-files/00000000-0000-0000-0000-000000000000", ""]) {
    if (bad === "") { assert.equal("file" in screens.open("reach1", bad), false); continue } // no ref at all is "no file"
    assert.throws(() => screens.open("reach1", bad), /not there any more/, bad)
  }
})

test("an app that was installed without the Files page's folder can be given it from the window, for that file's folder only", async () => {
  const myfiles = await import("../packages/core/lib/brain/myfiles.js")
  const chatfiles = await import("../packages/core/lib/brain/chatfiles.js")
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-grant-")); made.push(tmp)
  fs.writeFileSync(path.join(tmp, "G.xlsx"), "g")
  const mine = myfiles.add(path.join(tmp, "G.xlsx"))
  const attached = chatfiles.add("chat-grant-1", [{ name: "A.xlsx", data: Buffer.from("a").toString("base64") }]).files[0]
  await makeApp("grantme", undefined, [tmp])
  let err; try { screens.open("grantme", `my:${mine.id}`) } catch (e) { err = e }
  assert.match(err.message, /cannot reach this file yet. It has not been given My files/); assert.deepEqual(err.grant, { label: "My files" })
  try { screens.open("grantme", `chat:chat-grant-1/${attached.id}`) } catch (e) { err = e }
  assert.equal(err.grant, undefined, "a chat's attachment cannot be added this way: its folder holds every chat's files")
  await assert.rejects(screens.grantFolder("grantme", `chat:chat-grant-1/${attached.id}`), /Only the folders behind the Files page/)
  await assert.rejects(screens.grantFolder("grantme", "/etc"), /Only the folders behind the Files page/)
  assert.equal((await screens.grantFolder("grantme", `my:${mine.id}`)).label, "My files")
  assert.equal(screens.open("grantme", `my:${mine.id}`).file.name, "G.xlsx", "now it opens")
  assert.ok(apps.list().find((a) => a.id === "grantme").folders.some((f) => f === fs.realpathSync(tmp)), "the folder it had stays")
})

test("an installed app with no screen is a tool pack from the first read of the list, with or without the mark in its install record", () => {
  const row = (id) => apps.list().find((a) => a.id === id)
  assert.equal(row("plain").toolsOnly, true, "no screen: it belongs on the MCP servers page")
  assert.equal(row("grantme").toolsOnly, undefined, "a screen: it stays on the Apps page")
  assert.equal(apps.list().find((a) => a.source === "catalog" && !a.screen)?.toolsOnly, undefined, "a built-in app is never hidden this way")
})
