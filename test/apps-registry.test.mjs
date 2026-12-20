import "./helpers.mjs"
import test, { after, before } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import crypto from "node:crypto"
import { execFileSync } from "node:child_process"

const home = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-home-"))
process.env.HOME = home; process.env.USERPROFILE = home
const docs = path.join(home, "Documents"); fs.mkdirSync(docs)
const out = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-appsout-"))
const FIXTURES = path.resolve("test/fixtures/apps") // sample apps: Sqiril ships none inside itself now
process.env.SQIRIL_APPS_CATALOG = FIXTURES
execFileSync(process.execPath, ["scripts/build-apps.mjs", out], { stdio: "pipe", env: { ...process.env, SQIRIL_APPS_CATALOG: FIXTURES } })

const apps = await import("../packages/core/lib/sites/apps.js")
const mcp = await import("../packages/core/lib/sites/mcp-servers.js")
const registry = await import("../packages/core/lib/sites/apps-registry.js")
const icon = await import("../packages/core/lib/sites/apps-icon.js")
const { zip } = await import("../packages/core/lib/brain/office.js")

// The "site": serves index.json and the zips from memory, so a test can change what it says.
const files = new Map()
const load = () => { files.clear(); for (const f of ["index.json", "docx-manager/docx-manager-1.0.0.zip", "sheets-manager/sheets-manager-1.0.0.zip"]) files.set("/apps/" + (f === "index.json" ? "apps-index.json" : f), fs.readFileSync(path.join(out, f))) }
let hits = 0
const srv = http.createServer((req, res) => { hits++; if (req.url.startsWith("/latest/download/")) { res.writeHead(302, { location: "/apps/" + req.url.slice("/latest/download/".length) }).end(); return } const b = files.get(req.url); if (!b) { res.writeHead(404).end(); return } res.writeHead(200, { "content-type": "application/octet-stream" }).end(b) })
await new Promise((r) => srv.listen(0, "127.0.0.1", r))
const base = `http://127.0.0.1:${srv.address().port}/apps/`
process.env.SQIRIL_CLOUD_API = base
const index = () => JSON.parse(files.get("/apps/apps-index.json"))
const setIndex = (apps) => files.set("/apps/apps-index.json", Buffer.from(JSON.stringify({ apps })))
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex")
const leftovers = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("sqiril-app-")).length
const call = (id, tool, args) => mcp.call(`mcp_app_${id.replace(/-/g, "_")}_${tool}`, args)
const body = (r) => r.split("\n").slice(2, -2).join("\n")
before(load)
after(async () => { srv.closeAllConnections?.(); srv.close(); await mcp.closeAll(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true }) })

test("the list shows both apps with icon, author, licence and a fingerprint, and nothing is installed", async () => {
  const rows = await apps.registryList()
  assert.deepEqual(rows.map((r) => r.id).sort(), ["docx-manager", "sheets-manager"])
  for (const r of rows) {
    assert.match(r.icon, /^data:image\/svg\+xml;base64,/); assert.equal(r.author, "Sqiril"); assert.equal(r.license, "MIT"); assert.match(r.sha256, /^[0-9a-f]{64}$/)
    assert.equal(r.installed, false); assert.equal(r.tooOld, false); assert.ok(r.size > 10000 && r.size < 400000, "a small, self-contained zip")
  }
})

test("the preview downloads and checks the app, shows its details and a warning, installs nothing and leaves no temp folder", async () => {
  const before = leftovers()
  const p = await apps.preview({ registry: "docx-manager" })
  assert.equal(p.name, "Word documents"); assert.equal(p.author, "Sqiril"); assert.equal(p.license, "MIT"); assert.match(p.icon, /^data:image\/svg/); assert.match(p.about, /Word file/)
  assert.match(p.warning, /fingerprint/); assert.match(p.warning, /keeps it to the folders you choose/)
  assert.equal(apps.list().find((a) => a.id === "docx-manager").installed, false)
  assert.equal(leftovers(), before)
})

test("installing from the list: the downloaded program runs from its own folder with nothing else installed, and is not auto-trusted", async () => {
  const before = leftovers()
  const r = await apps.install({ registry: "docx-manager" }, { folders: [docs] })
  assert.deepEqual(r.notes, []); assert.equal(r.app.source, "registry"); assert.equal(r.app.on, true)
  const copy = path.join(process.env.SQIRIL_DATA, "apps", "docx-manager")
  assert.deepEqual(fs.readdirSync(copy).sort(), ["app.json", "icon.svg", "server.mjs"], "one bundled file: no node_modules")
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.SQIRIL_DATA, "apps.json"), "utf8"))["docx-manager"].sha256, index().apps.find((a) => a.id === "docx-manager").sha256)
  assert.equal(mcp.list().find((s) => s.id === "app-docx-manager").readOnlyAuto, false)
  const f = path.join(docs, "hello.docx")
  assert.match(await call("docx-manager", "docx_create", { path: f, text: "# Hi\n\nFrom the list." }), /Made /)
  assert.match(body(await call("docx-manager", "docx_read", { path: f })), /From the list\./)
  fs.writeFileSync(path.join(home, "x.docx"), "x")
  assert.match(await call("docx-manager", "docx_read", { path: path.join(home, "x.docx") }), /outside the folders/)
  assert.equal(leftovers(), before)
})

test("a file that is not what the list fingerprinted is refused and nothing is installed or left behind", async () => {
  const before = leftovers(), z = files.get("/apps/sheets-manager/sheets-manager-1.0.0.zip")
  files.set("/apps/sheets-manager/sheets-manager-1.0.0.zip", Buffer.concat([z.subarray(0, z.length - 30), Buffer.from("tampered tampered tampered")]))
  await assert.rejects(apps.install({ registry: "sheets-manager" }, { folders: [docs] }), /did not match the fingerprint/)
  assert.equal(apps.list().find((a) => a.id === "sheets-manager").installed, false); assert.equal(fs.existsSync(path.join(process.env.SQIRIL_DATA, "apps", "sheets-manager")), false)
  assert.equal(leftovers(), before); load()
})

// A zip the list vouches for (the fingerprint matches) can still be hostile: the file names and the manifest are checked too.
const TEMPLATE = JSON.parse(fs.readFileSync(path.join(out, "index.json"), "utf8")).apps.find((a) => a.id === "docx-manager")
const entryFor = (id, buf, extra = {}) => ({ ...TEMPLATE, id, url: `${id}.zip`, sha256: sha(buf), size: buf.length, ...extra })
const goodApp = JSON.parse(fs.readFileSync("test/fixtures/apps/docx-manager/app.json", "utf8"))
const appJson = (o = {}) => Buffer.from(JSON.stringify({ ...goodApp, run: { command: "node", args: ["server.mjs"] }, ...o }))
const publish = async (id, entries, extra) => { const z = zip(entries); files.set(`/apps/${id}.zip`, z); setIndex([entryFor(id, z, extra)]); await registry.list(); return z }

test("a zip with a file name that leaves the folder, a missing app.json, or a different id or version is refused", async () => {
  const before = leftovers()
  await registry.list()
  await publish("evil-app", [{ name: "app.json", data: appJson({ id: "evil-app" }) }, { name: "server.mjs", data: "" }, { name: "../escape.txt", data: "x" }])
  await assert.rejects(apps.install({ registry: "evil-app" }, { folders: [docs] }), /file name that is not allowed/)
  await publish("evil-app", [{ name: "app.json", data: appJson({ id: "evil-app" }) }, { name: "a\\b.txt", data: "x" }, { name: "server.mjs", data: "" }])
  await assert.rejects(apps.install({ registry: "evil-app" }, { folders: [docs] }), /not allowed/)
  await publish("evil-app", [{ name: "server.mjs", data: "" }])
  await assert.rejects(apps.install({ registry: "evil-app" }, { folders: [docs] }), /no app\.json/)
  await publish("evil-app", [{ name: "app.json", data: appJson({ id: "other-app" }) }, { name: "server.mjs", data: "" }, { name: "icon.svg", data: fs.readFileSync("test/fixtures/apps/docx-manager/icon.svg") }])
  await assert.rejects(apps.install({ registry: "evil-app" }, { folders: [docs] }), /says it is other-app/)
  await publish("evil-app", [{ name: "app.json", data: appJson({ id: "evil-app", version: "9.9.9" }) }, { name: "server.mjs", data: "" }, { name: "icon.svg", data: fs.readFileSync("test/fixtures/apps/docx-manager/icon.svg") }], { version: "1.0.0" })
  await assert.rejects(apps.install({ registry: "evil-app" }, { folders: [docs] }), /says it is evil-app 9\.9\.9/)
  assert.equal(fs.existsSync(path.join(os.tmpdir(), "escape.txt")), false); assert.equal(leftovers(), before)
})

test("an app that needs a newer Sqiril is refused with a plain sentence", async () => {
  const z = zip([{ name: "app.json", data: appJson({ id: "future-app", minSqirilVersion: "99.0.0" }) }, { name: "server.mjs", data: "" }, { name: "icon.svg", data: fs.readFileSync("test/fixtures/apps/docx-manager/icon.svg") }])
  files.set("/apps/future-app.zip", z); setIndex([entryFor("future-app", z, { minSqirilVersion: "99.0.0" })])
  assert.equal((await apps.registryList())[0].tooOld, true)
  await assert.rejects(apps.install({ registry: "future-app" }, { folders: [docs] }), /needs Sqiril 99\.0\.0 or newer/)
})

test("list entries that point to another site, have a bad fingerprint, are too large or are repeated are left out; icons are checked again", async () => {
  const good = index
  load()
  const e = (o) => ({ ...good().apps[0], ...o })
  setIndex([e({ id: "ok-app", url: "ok-app.zip" }), e({ id: "far-app", url: "http://127.0.0.2:9/x.zip" }), e({ id: "badsha-app", sha256: "abc" }), e({ id: "huge-app", size: 99 * 1024 * 1024 }), e({ id: "ok-app", url: "dup.zip" }), e({ id: "Bad Id" }),
    e({ id: "evilicon-app", icon: "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString("base64") }), e({ id: "web-app", homepage: "javascript:alert(1)" })])
  const rows = await registry.list()
  assert.deepEqual(rows.map((r) => r.id), ["ok-app", "evilicon-app", "web-app"])
  assert.equal(rows.find((r) => r.id === "evilicon-app").icon, "", "a script in the icon: the app is listed without an icon"); assert.equal(rows.find((r) => r.id === "web-app").homepage, "")
  load()
})

test("icons: a plain SVG or PNG passes; scripts, links, embedded images, a fake PNG and a big file are refused", () => {
  assert.match(icon.iconData(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>'), "svg"), /^data:image\/svg\+xml/)
  for (const bad of ['<svg><script>1</script></svg>', '<svg onload="x()"></svg>', '<svg><a href="https://x"><path/></a></svg>', '<svg><image href="data:x"/></svg>', '<svg><foreignObject/></svg>', "<html></html>"]) assert.throws(() => icon.iconData(Buffer.from(bad), "svg"), /plain SVG/, bad)
  assert.throws(() => icon.iconData(Buffer.from("not a png"), "png"), /real PNG/)
  assert.throws(() => icon.iconData(Buffer.alloc(70 * 1024, 32), "svg"), /under 64 KB/)
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(20)]); assert.match(icon.iconData(png, "png"), /^data:image\/png/)
})

test("an update: a newer version on the list is offered, and installing it replaces the old one and keeps the folders", async () => {
  load()
  const base1 = await apps.registryList()
  assert.equal(base1.find((a) => a.id === "docx-manager").updateAvailable, false)
  const files2 = [{ name: "app.json", data: appJson({ version: "1.0.1" }) }, { name: "server.mjs", data: fs.readFileSync(path.join(process.env.SQIRIL_DATA, "apps", "docx-manager", "server.mjs")) }, { name: "icon.svg", data: fs.readFileSync("test/fixtures/apps/docx-manager/icon.svg") }]
  const z = zip(files2); files.set("/apps/docx-manager/docx-manager-1.0.1.zip", z)
  setIndex([entryFor("docx-manager", z, { version: "1.0.1", url: "docx-manager/docx-manager-1.0.1.zip" })])
  const row = (await apps.registryList())[0]
  assert.equal(row.installedVersion, "1.0.0"); assert.equal(row.updateAvailable, true)
  const r = await apps.install({ registry: "docx-manager" }, { folders: [docs] })
  assert.equal(r.app.installedVersion, "1.0.1"); assert.deepEqual(r.app.folders, [fs.realpathSync(docs)])
  assert.equal((await apps.registryList())[0].updateAvailable, false)
  assert.match(body(await call("docx-manager", "docx_read", { path: path.join(docs, "hello.docx") })), /From the list\./)
})

test("an app from the list cannot be replaced by a folder app of the same id, and removing it deletes the copy", async () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-mini-"))
  fs.writeFileSync(path.join(src, "app.json"), JSON.stringify({ ...goodApp, run: { command: "node", args: ["m.cjs"] } })); fs.writeFileSync(path.join(src, "m.cjs", ), ""); fs.copyFileSync("test/fixtures/apps/docx-manager/icon.svg", path.join(src, "icon.svg"))
  await assert.rejects(apps.install({ folder: src }, { folders: [docs] }), /already installed from another source/)
  assert.equal(apps.remove("docx-manager"), true)
  assert.equal(fs.existsSync(path.join(process.env.SQIRIL_DATA, "apps", "docx-manager")), false); assert.ok(fs.existsSync(path.join(docs, "hello.docx")), "files it made stay")
  fs.rmSync(src, { recursive: true, force: true })
})

test("the list address: https or this computer only; an unreachable site gives a plain sentence", async () => {
  const keep = process.env.SQIRIL_CLOUD_API
  for (const bad of ["http://example.com/apps", "ftp://x/y", "not a url", "https://user:pw@example.com/x"]) { process.env.SQIRIL_CLOUD_API = bad; assert.throws(() => registry.indexUrl(), /https|web address/) }
  process.env.SQIRIL_CLOUD_API = "http://127.0.0.1:1/apps"
  await assert.rejects(registry.list(), /Could not reach the apps list/)
  process.env.SQIRIL_CLOUD_API = keep
})

test("a list that sits behind redirects, as a GitHub release does, works: the list, and its zips resolved against the list's own address", async () => {
  const keep = process.env.SQIRIL_CLOUD_API
  load()
  process.env.SQIRIL_CLOUD_API = `http://127.0.0.1:${srv.address().port}/latest/download`
  const rows = await registry.list()
  assert.deepEqual(rows.map((r) => r.id).sort(), ["docx-manager", "sheets-manager"])
  assert.match(rows[0].url, /\/latest\/download\/(docx|sheets)-manager\//, "the zip is found next to the list, not at the redirect's target")
  const r = await apps.install({ registry: "sheets-manager" }, { folders: [docs] })
  assert.equal(r.app.source, "registry"); assert.equal(r.app.on, true)
  assert.equal(apps.remove("sheets-manager"), true)
  process.env.SQIRIL_CLOUD_API = `http://127.0.0.1:${srv.address().port}/latest/nothing`
  await assert.rejects(registry.list(), /The apps list is not published yet\./)
  process.env.SQIRIL_CLOUD_API = keep
})

test("the list says which apps are tool packs and which are Coming soon; a bad Coming soon entry is left out", async () => {
  const apps0 = index().apps
  const packed = apps0.map((a, i) => (i === 0 ? { ...a, toolsOnly: true } : { ...a, toolsOnly: "yes" }))
  files.set("/apps/apps-index.json", Buffer.from(JSON.stringify({
    apps: packed,
    soon: [
      { id: "sheets", name: "Sheets", description: "Edit spreadsheets", author: "Sqiril", homepage: "https://github.com/devaraj764/sqiril-sheets", icon: `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#1e8e5a"/></svg>').toString("base64")}` },
      { id: "docs", name: "Docs", homepage: "javascript:alert(1)", icon: "https://evil.example/x.svg" },        // not https: no link; an icon that is not a data address: none
      { id: "Bad Id!", name: "Nope" }, { id: "sheets", name: "Twice" }, null, 7,
    ],
  })))
  const rows = await apps.registryList()
  assert.equal(rows.find((r) => r.id === packed[0].id).toolsOnly, true)
  assert.equal(rows.find((r) => r.id === packed[1].id).toolsOnly, undefined, "only a real true counts")
  const soon = await apps.registrySoon()
  assert.deepEqual(soon.map((s) => s.id), ["sheets", "docs"])
  assert.equal(soon[0].homepage, "https://github.com/devaraj764/sqiril-sheets")
  assert.equal(soon[1].homepage, "", "a link that is not https is dropped")
  assert.equal(soon[1].name, "Docs")
  assert.match(soon[0].icon, /^data:image\/svg\+xml/, "a real icon comes through"); assert.equal(soon[1].icon, "", "anything else is dropped")
  // A list from an older site has no "soon" at all.
  setIndex(apps0)
  await apps.registryList()
  assert.deepEqual(await apps.registrySoon(), [])
})

test("a version the site withdrew is switched off with the reason shown, cannot be switched back on, and is never removed", async () => {
  const id = index().apps[0].id, version = index().apps[0].version
  await apps.registryList()
  const r = await apps.install({ registry: id }, { folders: [docs] })
  assert.equal(r.app.on, true, "installed and on")
  assert.deepEqual(apps.enforceWithdrawn([{ kind: "app", id: "something-else", version, note: "not this one" }, { kind: "app", id, version: "9.9.9", note: "another version" }]), [], "only the installed version counts")
  assert.equal(apps.list().find((a) => a.id === id).on, true)

  assert.deepEqual(apps.enforceWithdrawn([{ kind: "app", id, version, note: "It could read files outside its folders." }]), [id])
  const row = apps.list().find((a) => a.id === id)
  assert.equal(row.on, false); assert.equal(row.installed, true, "still installed: nothing is removed")
  assert.equal(row.withdrawn, "It could read files outside its folders.")
  assert.throws(() => apps.setOn(id, true), /withdrawn/)
  assert.deepEqual(apps.enforceWithdrawn([{ kind: "app", id, version, note: "It could read files outside its folders." }]), [], "already off: nothing more to do")

  apps.enforceWithdrawn([])                               // the site no longer lists it: the note goes, it does not switch itself back on
  const after = apps.list().find((a) => a.id === id)
  assert.equal(after.withdrawn, ""); assert.equal(after.on, false)
  assert.equal(apps.setOn(id, true).on, true, "the person can switch it on again")
  await apps.remove(id)
})

test("the list is read from the site every time: a change shows at once, an unreachable site is an error and not an old list, and asks made at the same moment share one read", async () => {
  load()
  assert.equal((await registry.list()).length, 2)
  setIndex([])
  assert.equal((await registry.list()).length, 0, "the site changed: the next read shows it, with no waiting for a cache")
  load()
  const start = hits
  const [a, b, c] = await Promise.all([registry.list(), registry.soon(), apps.registryAll()])
  assert.equal(hits - start, 1, "three asks at the same moment: one request to the site")
  assert.equal(a.length, 2); assert.deepEqual(b, []); assert.equal(c.apps.length, 2); assert.deepEqual(c.soon, [])
  await registry.list(); await registry.list()
  assert.equal(hits - start, 3, "one after another: one request each")
  const keep = process.env.SQIRIL_CLOUD_API
  process.env.SQIRIL_CLOUD_API = "http://127.0.0.1:1/apps"
  await assert.rejects(registry.list(), /Could not reach the apps list/, "no copy from before is handed out")
  process.env.SQIRIL_CLOUD_API = keep; load()
})

test("the list says which kinds of file an app opens; only real extensions are kept", async () => {
  const apps0 = index().apps
  files.set("/apps/apps-index.json", Buffer.from(JSON.stringify({
    apps: apps0.map((a, i) => (i === 0 ? { ...a, opens: [".XLSX", ".xlsm", "xlsx", ".bad name", ".xlsx", 7, "../x"] } : { ...a, opens: "all" })),
    soon: [{ id: "docs", name: "Docs", opens: [".docx", "nope"] }, { id: "pdf", name: "PDF" }],
  })))
  const rows = await apps.registryList()
  assert.deepEqual(rows.find((r) => r.id === apps0[0].id).opens, [".xlsx", ".xlsm"])
  assert.equal(rows.find((r) => r.id === apps0[1].id).opens, undefined, "opens that is not a list is ignored")
  const soon = await apps.registrySoon()
  assert.deepEqual(soon.map((s) => [s.id, s.opens]), [["docs", [".docx"]], ["pdf", undefined]])
})
