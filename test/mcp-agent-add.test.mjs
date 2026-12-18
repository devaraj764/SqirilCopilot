// The Copilot can add an MCP server, but never alone: the exact command is shown and waits for a yes; keys never pass through it;
// a missing program is reported and not left behind; read-only tools can be switched on with one more yes.
import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
const mcp = await import("../packages/core/lib/sites/mcp-servers.js")
const { runTool, TOOLS } = await import("../packages/core/lib/agent/tools.js")

const FIXTURE = new URL("./fixtures/stdio-mcp.mjs", import.meta.url).pathname
const ask = (answers) => { const seen = []; const confirm = async (text, o) => { seen.push({ text, options: o?.options }); return answers.shift() }; confirm.seen = seen; return confirm }
const run = (name, input, confirm) => runTool(name, input, { page: { learnTool() {} }, confirm, emit() {} })

test("the tools exist", () => {
  const names = (TOOLS || []).map((t) => t.name)
  assert.ok(names.includes("add_mcp_server") && names.includes("list_mcp_servers"))
})

test("nothing is added until the user says yes, and the card shows the exact command", async () => {
  const c = ask(["Cancel"])
  const r = await run("add_mcp_server", { name: "fetch", command: "node", args: [FIXTURE] }, c)
  assert.match(r, /Nothing was added/)
  assert.match(c.seen[0].text, /run this program on your computer: node .*stdio-mcp\.mjs/)
  assert.deepEqual(c.seen[0].options, ["Add it", "Cancel"])
  assert.equal(mcp.list().length, 0)
})

test("approved: it is added, all tools start off, read-only ones can be turned on with one more yes", async () => {
  const c = ask(["Add it", "Turn them on"])
  const r = await run("add_mcp_server", { name: "prog", command: "node", args: [FIXTURE] }, c)
  assert.match(r, /Added "prog"/); assert.match(r, /Turned on 1 read-only/)
  const row = mcp.list().find((x) => x.id === "prog")
  assert.deepEqual(row.tools.filter((t) => t.enabled).map((t) => t.name), ["pid"], "only the read-only tool is on")
  assert.match(await run("list_mcp_servers", {}, c), /prog: node .*pid \(on\)/)
})

test("a shell, a bad address, an unattended run and a missing program are refused, and nothing is left behind", async () => {
  await assert.rejects(run("add_mcp_server", { name: "x", command: "bash", args: ["-c", "ls"] }, ask(["Add it"])), /not a shell/)
  await assert.rejects(run("add_mcp_server", { name: "x", url: "http://evil.example/mcp" }, ask(["Add it"])), /https/)
  assert.match(await runTool("add_mcp_server", { name: "x", command: "node" }, { page: { learnTool() {} }, emit() {} }), /nobody is here to approve/)
  const r = await run("add_mcp_server", { name: "ghost", command: "definitely-not-installed-xyz", args: [] }, ask(["Add it"]))
  assert.match(r, /Could not start it/); assert.match(r, /removed again/)
  assert.ok(!mcp.list().some((x) => x.id === "ghost"))
})

test("keys are never taken: env values from the model are kept as names for the user to fill in", async () => {
  const c = ask(["Add it", "Leave all off"])
  await run("add_mcp_server", { name: "keyed", command: "node", args: [FIXTURE], env: { API_KEY: "" } }, c)
  assert.match(c.seen[0].text, /needs API_KEY: you fill those in/)
  assert.deepEqual(mcp.list().find((x) => x.id === "keyed").envNames, ["API_KEY"])
})
test.after(async () => { await mcp.closeAll() })
