import "./helpers.mjs"
import test, { after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// The real core over HTTP: a screen's files need no sign-in cookie (a sandboxed frame has none) but only the random link works, and only for the screen folder.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-home-"))
process.env.HOME = home; process.env.USERPROFILE = home
process.env.SQIRIL_APPS_CATALOG = path.resolve("test/fixtures/apps")
const { start } = await import("../packages/core/server.js")
const apps = await import("../packages/core/lib/sites/apps.js")
const mcp = await import("../packages/core/lib/sites/mcp-servers.js")
const screens = await import("../packages/core/lib/sites/app-screens.js")
const port = 18900 + Math.floor(Math.random() * 200)
const s = await start({ port, log: () => {} })
const src = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-editor-"))
after(async () => { s.close(); await mcp.closeAll(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(src, { recursive: true, force: true }) })

fs.mkdirSync(path.join(src, "ui"))
fs.writeFileSync(path.join(src, "app.json"), JSON.stringify({ id: "web1", name: "Web", version: "0.1.0", run: { command: "node", args: ["main.cjs"] }, tools: [{ name: "t", does: "d", changes: false }], screen: { opens: [".txt"] } }))
fs.writeFileSync(path.join(src, "main.cjs"), `
const rl = require("node:readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
rl.on("line", (l) => { const m = JSON.parse(l);
  if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "w", version: "1" } } });
  else if (m.method === "tools/list") send({ id: m.id, result: { tools: [{ name: "t", description: "d", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] } });
  else if (m.method === "tools/call") send({ id: m.id, result: { content: [{ type: "text", text: "ok" }] } });
  else if (m.id !== undefined) send({ id: m.id, result: {} });
});`)
fs.writeFileSync(path.join(src, "ui", "index.html"), "<!doctype html><title>Web</title>")
await apps.install({ folder: src }, {}); apps.setOn("web1", true)
const get = (p, init) => fetch(`http://127.0.0.1:${port}${p}`, { redirect: "manual", ...init })

test("the link works with no cookie and no token, and comes with the sandbox", async () => {
  const { url } = screens.open("web1")
  const r = await get(url)
  assert.equal(r.status, 200); assert.match(await r.text(), /<title>Web<\/title>/)
  assert.match(r.headers.get("content-security-policy"), /sandbox allow-scripts/); assert.equal(r.headers.get("x-content-type-options"), "nosniff")
  assert.equal(r.headers.get("x-frame-options"), null, "the window frames it; frame-ancestors 'self' decides who")
})

test("a wrong key, a path out of the folder, other kinds of file and other routes are not served", async () => {
  const { url } = screens.open("web1"), key = /\/app-screen\/([a-f0-9]{48})\//.exec(url)[1]
  for (const bad of [`/app-screen/${"0".repeat(48)}/index.html`, `/app-screen/${key}/..%2fapp.json`, `/app-screen/${key}/%2e%2e/main.cjs`, `/app-screen/${key}/../app.json`, `/app-screen/${key}/`, `/app-screen/${key}`, `/app-screen/short/index.html`, `/app-screen/${key.toUpperCase()}/index.html`]) {
    assert.equal((await get(bad)).status, 404, bad)
  }
  assert.equal((await get("/")).status, 401, "the control panel itself still needs the sign-in")
  assert.equal((await get(url, { method: "POST" })).status === 200, false, "only GET")
})
