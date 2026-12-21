// Site guides and MCP servers from the Sqiril site (catalog.js): listing, the fingerprint check, adding a guide to site knowledge and an MCP server
// to the MCP servers with its tools off, and the refusals (a guide for another site, a plugin that would replace another server).
import "./helpers.mjs"
import test, { after } from "node:test"
import assert from "node:assert/strict"
import crypto from "node:crypto"
import fs from "node:fs"
import http from "node:http"

const { zip } = await import("../packages/core/lib/brain/office.js")
const catalog = await import("../packages/core/lib/sites/catalog.js")
const mcp = await import("../packages/core/lib/sites/mcp-servers.js")
const packs = await import("../packages/core/lib/sites/site-packs.js")

// The "site": its lists and zips from memory, so a test can change what they say.
const files = new Map()
const srv = http.createServer((req, res) => { const b = files.get(req.url); if (!b) { res.writeHead(404).end(); return } res.writeHead(200).end(b) })
await new Promise((r) => srv.listen(0, "127.0.0.1", r))
const base = `http://127.0.0.1:${srv.address().port}`
process.env.SQIRIL_CLOUD_API = base
after(async () => { srv.close(); await mcp.closeAll() })

const sha = (b) => crypto.createHash("sha256").update(b).digest("hex")
const enc = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o))
/** Put one item on its list: its zip at /download/<plural>/<id>-<version>.zip. `tamper` serves other bytes than the list's fingerprint. */
function publish(kind, id, version, entries, { tamper = false } = {}) {
  const plural = kind === "plugin" ? "mcp-servers" : kind + "s", z = zip(Object.entries(entries).map(([name, v]) => ({ name, data: enc(v) })))
  const url = `/download/${plural}/${id}-${version}.zip`
  files.set(url, tamper ? Buffer.concat([z, Buffer.from("x")]) : z)
  const list = JSON.parse(files.get(`/${plural}-index.json`) || `{"${plural}":[]}`)
  list[plural] = list[plural].filter((x) => x.id !== id).concat({ kind, id, name: id, version, description: "", url: base + url, sha256: sha(z), size: z.length })
  files.set(`/${plural}-index.json`, enc(list))
}

const GUIDE = "# Example shop\n\nSearch with the box at the top.\n"
const guide = (host, matches = [`https://*.${host}/*`]) => ({ "site.json": { id: host, name: `${host} guide`, matches }, "GUIDE.md": GUIDE })

test("a site guide from the site is added to that site's knowledge", async () => {
  publish("guide", "shop.example.com", "1.0.0", guide("shop.example.com"))
  const items = await catalog.list("guide", { fresh: true })
  assert.deepEqual(items.map((x) => [x.id, x.installed]), [["shop.example.com", false]])
  const p = await catalog.preview("guide", "shop.example.com")
  assert.equal(p.site, "shop.example.com"); assert.deepEqual(p.errors, [])
  const r = await catalog.install("guide", "shop.example.com")
  assert.equal(r.where, "Site packs")
  const row = packs.list().find((x) => x.host === "shop.example.com")
  assert.ok(row, "the site is in site knowledge"); assert.equal(row.source, "catalog")
  assert.match(fs.readFileSync(`${row.path}/GUIDE.md`, "utf8"), /Search with the box/)
  assert.equal((await catalog.list("guide", { fresh: true }))[0].installed, true)
})

test("a guide listed for one site that names another is refused", async () => {
  publish("guide", "safe.example.org", "1.0.0", guide("safe.example.org", ["https://*.bank.example.net/*"]))
  await catalog.list("guide", { fresh: true })
  await assert.rejects(catalog.install("guide", "safe.example.org"), /listed for safe\.example\.org.*bank\.example\.net/)
  assert.ok(!packs.list().some((x) => x.host === "bank.example.net"))
})

test("a plugin is added to the MCP servers with every tool off, and can be updated", async () => {
  publish("plugin", "weather", "1.0.0", { "mcp-server.json": { id: "weather", name: "Weather", version: "1.0.0", server: { url: "https://weather.example.com/mcp" } } })
  publish("plugin", "notes-local", "0.2.0", { "mcp-server.json": { id: "notes-local", name: "Notes", version: "0.2.0", server: { command: "npx", args: ["-y", "notes-mcp"], env: { NOTES_DIR: "" } } } })
  await catalog.list("plugin", { fresh: true })
  const p = await catalog.preview("plugin", "notes-local")
  assert.equal(p.command, "npx -y notes-mcp"); assert.deepEqual(p.envNames, ["NOTES_DIR"]); assert.equal(p.exists, false)
  assert.equal((await catalog.install("plugin", "weather")).where, "MCP servers")
  await catalog.install("plugin", "notes-local")
  const rows = Object.fromEntries(mcp.list().map((s) => [s.id, s]))
  assert.equal(rows.weather.url, "https://weather.example.com/mcp"); assert.equal(rows.weather.tools.length, 0)
  assert.equal(rows["notes-local"].command, "npx -y notes-mcp"); assert.deepEqual(rows["notes-local"].envNames, ["NOTES_DIR"])
  await catalog.install("plugin", "weather") // the same server again: an update, allowed
  assert.equal((await catalog.list("plugin", { fresh: true })).find((x) => x.id === "weather").installed, true)
})

test("a plugin never replaces another server of the same name, nor runs a shell", async () => {
  mcp.save({ id: "mine", name: "Mine", url: "https://mine.example.com/mcp" })
  publish("plugin", "mine", "1.0.0", { "mcp-server.json": { id: "mine", name: "Mine", version: "1.0.0", server: { url: "https://elsewhere.example.com/mcp" } } })
  publish("plugin", "shelly", "1.0.0", { "mcp-server.json": { id: "shelly", name: "Shelly", version: "1.0.0", server: { command: "bash", args: ["-c", "echo hi"] } } })
  await catalog.list("plugin", { fresh: true })
  await assert.rejects(catalog.install("plugin", "mine"), /already have an MCP server named mine/)
  assert.equal(mcp.list().find((s) => s.id === "mine").url, "https://mine.example.com/mcp")
  await assert.rejects(catalog.install("plugin", "shelly"), /not a shell/)
})

test("a download that does not match the list's fingerprint is not added", async () => {
  publish("plugin", "evil", "1.0.0", { "mcp-server.json": { id: "evil", name: "Evil", version: "1.0.0", server: { url: "https://evil.example.com/mcp" } } }, { tamper: true })
  await catalog.list("plugin", { fresh: true })
  await assert.rejects(catalog.install("plugin", "evil"), /did not match the fingerprint/)
  assert.ok(!mcp.list().some((s) => s.id === "evil"))
  await assert.rejects(catalog.list("theme"), /no such kind/)
})

test("the Sqiril site status: live when its apps list answers, offline with what that affects when it does not", async () => {
  const http = await import("node:http")
  const srv = http.createServer((q, r) => (q.url === "/apps-index.json" ? r.writeHead(200, { "content-type": "application/json" }).end('{"apps":[]}') : r.writeHead(404).end()))
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok))
  const keep = process.env.SQIRIL_CLOUD_API
  try {
    const cloud = await import("../packages/core/lib/sites/cloud.js")
    process.env.SQIRIL_CLOUD_API = `http://127.0.0.1:${srv.address().port}`
    const up = await cloud.status({ fresh: true })
    assert.equal(up.live, true); assert.deepEqual(up.affects, [])
    srv.close()
    const down = await cloud.status({ fresh: true })
    assert.equal(down.live, false); assert.match(down.error, /could not be reached/)
    assert.match(down.affects.join(" "), /cannot list what you can get/); assert.match(down.affects.join(" "), /keeps working/)
  } finally { if (keep === undefined) delete process.env.SQIRIL_CLOUD_API; else process.env.SQIRIL_CLOUD_API = keep; srv.close() }
})

test("a plugin that is only a pointer on the list needs no zip: it previews and is added with its tools off, by the same rules", async () => {
  files.set("/mcp-servers-index.json", enc({ "mcp-servers": [
    { kind: "plugin", id: "pointer-web", name: "Pointer web", version: "1.0.0", description: "d", server: { url: "https://docs.example.com/mcp" } },
    { kind: "plugin", id: "pointer-cmd", name: "Pointer cmd", version: "1.0.0", description: "d", server: { command: "uvx", args: ["some-mcp"], env: { KEY: "secret" } } },
    { kind: "plugin", id: "pointer-sh", name: "Pointer sh", version: "1.0.0", description: "d", server: { command: "bash", args: ["-c", "echo hi"] } },
    { kind: "plugin", id: "pointer-http", name: "Pointer http", version: "1.0.0", description: "d", server: { url: "http://plain.example.com/mcp" } },
    { kind: "plugin", id: "pointer-none", name: "Pointer none", version: "1.0.0", description: "d", server: {} },
  ] }))
  const items = await catalog.list("plugin", { fresh: true })
  assert.deepEqual(items.map((x) => x.id).sort(), ["pointer-cmd", "pointer-sh", "pointer-web"], "an http address or an empty server is not listed")
  assert.equal(items.find((x) => x.id === "pointer-web").url, undefined, "no download address")
  const w = await catalog.preview("plugin", "pointer-web")
  assert.equal(w.url, "https://docs.example.com/mcp"); assert.equal(w.exists, false)
  const c = await catalog.preview("plugin", "pointer-cmd")
  assert.equal(c.command, "uvx some-mcp"); assert.deepEqual(c.envNames, [], "an environment value on the list is dropped")
  assert.equal((await catalog.install("plugin", "pointer-web")).where, "MCP servers")
  assert.equal((await catalog.install("plugin", "pointer-cmd")).where, "MCP servers")
  const have = mcp.list()
  assert.equal(have.find((x) => x.id === "pointer-web").url, "https://docs.example.com/mcp")
  assert.equal(have.find((x) => x.id === "pointer-cmd").command, "uvx some-mcp")
  assert.deepEqual(have.find((x) => x.id === "pointer-cmd").env ?? {}, {}, "no variable came with it")
  assert.equal(have.find((x) => x.id === "pointer-web").tools.filter((t) => t.on).length, 0, "every tool is off")
  await catalog.install("plugin", "pointer-web") // again: an update
  await assert.rejects(catalog.install("plugin", "pointer-sh"), /not a shell/)
})
