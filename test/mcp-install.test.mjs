import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// A fake home, so the installer writes to a scratch folder and never to the real agent configs.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-home-"))
process.env.HOME = home; process.env.USERPROFILE = home
const skill = await import("../packages/core/lib/agent/skill.js")
const C = { url: "http://127.0.0.1:41999/mcp", token: "abc123def456" }

test("Codex: the server goes into config.toml once, replaces an older entry, and keeps the rest of the file", async () => {
  const f = path.join(home, ".codex", "config.toml"); fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, 'model = "x"\n\n[mcp_servers.sqiril]\nurl = "http://old"\n\n[mcp_servers.other]\nurl = "http://keep"\n')
  await skill.installMcp("codex", C)
  const t = fs.readFileSync(f, "utf8")
  assert.equal((t.match(/\[mcp_servers\.sqiril\]/g) || []).length, 1)
  assert.match(t, /model = "x"/); assert.match(t, /\[mcp_servers\.other\][\s\S]*http:\/\/keep/); assert.doesNotMatch(t, /http:\/\/old/)
  assert.match(t, /url = "http:\/\/127\.0\.0\.1:41999\/mcp"/); assert.match(t, /Bearer abc123def456/)
  assert.equal(fs.statSync(f).mode & 0o077, 0, "the file holds the secret: owner only")
  assert.ok(fs.existsSync(path.join(home, ".codex", "skills", "sqiril-browser", "SKILL.md")), "and the testing skill is added")
  assert.equal((await skill.mcpStatus()).codex.mcp, true)
  await skill.removeMcp("codex")
  assert.doesNotMatch(fs.readFileSync(f, "utf8"), /mcp_servers\.sqiril/); assert.match(fs.readFileSync(f, "utf8"), /http:\/\/keep/)
  assert.equal((await skill.mcpStatus()).codex.mcp, false)
})

test("OpenCode: the server goes into opencode.json beside what is there, and an unreadable file is refused, not overwritten", async () => {
  const f = path.join(home, ".config", "opencode", "opencode.json"); fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, JSON.stringify({ theme: "dark", mcp: { other: { type: "remote", url: "http://keep" } } }))
  await skill.installMcp("opencode", C)
  const j = JSON.parse(fs.readFileSync(f, "utf8"))
  assert.equal(j.theme, "dark"); assert.equal(j.mcp.other.url, "http://keep"); assert.equal(j.mcp.sqiril.url, C.url); assert.equal(j.mcp.sqiril.headers.Authorization, "Bearer abc123def456")
  assert.equal(fs.statSync(f).mode & 0o077, 0, "an existing opencode.json that now holds the secret is owner only too")
  await skill.removeMcp("opencode")
  assert.equal(JSON.parse(fs.readFileSync(f, "utf8")).mcp.sqiril, undefined)
  const bad = '{ // comments are not JSON\n "theme": "dark" }'; fs.writeFileSync(f, bad)
  await assert.rejects(skill.installMcp("opencode", C), /Could not read your opencode\.json/)
  assert.equal(fs.readFileSync(f, "utf8"), bad, "a file it cannot parse is left exactly as it was")
})

test("Claude Code: the agent's own command is used, user scope, and a failure is reported with its message", async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-fakebin-")), log = path.join(bin, "calls.txt")
  fs.writeFileSync(path.join(bin, "claude"), `#!/bin/sh\necho "$@" >> "${log}"\n[ -f "${bin}/fail" ] && { echo "claude: not signed in" >&2; exit 1; }\nexit 0\n`, { mode: 0o755 })
  const old = process.env.PATH; process.env.PATH = `${bin}:${old}`
  try {
    await skill.installMcp("claude-code", C)
    const calls = fs.readFileSync(log, "utf8").trim().split("\n")
    assert.match(calls[0], /^mcp remove --scope user sqiril$/); assert.match(calls[1], /^mcp add --scope user --transport http sqiril http:\/\/127\.0\.0\.1:41999\/mcp --header Authorization: Bearer abc123def456$/)
    fs.writeFileSync(path.join(bin, "fail"), "")
    await assert.rejects(skill.installMcp("claude-code", C), /not signed in/)
  } finally { process.env.PATH = old; fs.rmSync(bin, { recursive: true, force: true }) }
})

test("an agent it does not know is refused", async () => { await assert.rejects(skill.installMcp("gemini", C), /Unknown agent/) })
process.on("exit", () => { try { fs.rmSync(home, { recursive: true, force: true }) } catch { /* temp */ } })
