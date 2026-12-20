import "./helpers.mjs"
import test, { after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"

const feed = await import("../packages/core/lib/sites/feed.js")
const rules = await import("../packages/core/lib/safety/platform-rules.js")
const { app } = await import("../packages/core/lib/base/app-shim.js")

// The "site": serves whatever feed.json says right now.
let body = "{}", status = 200, extra = {}
const srv = http.createServer((req, res) => { if (req.url === "/feed.json") { res.writeHead(status, { "content-type": "application/json", ...extra }).end(body) } else res.writeHead(404).end() })
await new Promise((r) => srv.listen(0, "127.0.0.1", r))
process.env.SQIRIL_CLOUD_API = `http://127.0.0.1:${srv.address().port}/`
after(() => { srv.closeAllConnections?.(); srv.close() })
const set = (o, s = 200, h = {}) => { body = typeof o === "string" ? o : JSON.stringify(o); status = s; extra = h }
const cache = () => path.join(app.getPath("userData"), "feed.json")

test("with no feed from the site, the copy Sqiril ships is used: the social-network heads-ups and the example requests", () => {
  assert.ok(feed.get().headsUp.length >= 4)
  assert.equal(rules.ruleForUrl("https://www.linkedin.com/feed/")?.name, "LinkedIn")
  assert.equal(rules.ruleForUrl("https://old.reddit.com/r/x")?.name, "Reddit")
  assert.equal(rules.ruleForUrl("https://example.com/"), null)
  assert.ok(feed.get().tryAsking.length >= 3)
})

test("clean: bad entries are left out, text is cut, links must be https, hosts must be plain domain names", () => {
  const f = feed.clean({
    notices: [
      { id: "ok-1", text: "  Hello   world ", level: "warn", url: "https://sqiril.example/a" },
      { id: "Bad Id", text: "x" }, { id: "no-text" }, { id: "ok-1", text: "twice" },
      { id: "js", text: "link", url: "javascript:alert(1)" }, null, 5,
    ],
    headsUp: [
      { hosts: ["Example.com", "bad host", "x"], name: "Ex", note: "n", url: "http://insecure.example" },
      { hosts: [], name: "none", note: "n" }, { hosts: ["a.com"], name: "", note: "n" },
    ],
    tryAsking: ["one", "", "  two  ", "x".repeat(300)],
    withdrawn: [{ kind: "app", id: "file-tools", version: "0.1.0", note: "bad" }, { kind: "evil", id: "a", version: "1.0.0" }, { kind: "app", id: "../x", version: "1.0.0" }, { kind: "app", id: "a", version: "latest" }],
  })
  assert.deepEqual(f.notices.map((n) => [n.id, n.text, n.level, n.url]), [["ok-1", "Hello world", "warn", "https://sqiril.example/a"], ["js", "link", "info", ""]])
  assert.deepEqual(f.headsUp, [{ hosts: ["example.com"], name: "Ex", note: "n", url: "" }])
  assert.equal(f.tryAsking.length, 3); assert.equal(f.tryAsking[1], "two"); assert.ok(f.tryAsking[2].length <= 120)
  assert.deepEqual(f.withdrawn, [{ kind: "app", id: "file-tools", version: "0.1.0", note: "bad" }])
  assert.deepEqual(feed.clean(null), { notices: [], headsUp: [], tryAsking: [], withdrawn: [] }, "nothing at all is an empty feed")
  assert.equal(feed.clean({ notices: Array.from({ length: 50 }, (_, i) => ({ id: `n${i}`, text: "t" })) }).notices.length, feed.LIMITS.notices)
})

test("a feed from the site is taken in, saved on disk, and drives the heads-ups; notices respect Sqiril versions and end dates", async () => {
  set({ version: 1, notices: [
    { id: "now", text: "Shown" }, { id: "past", text: "Over", until: "2020-01-01" }, { id: "future", text: "Later", until: "2999-01-01" },
    { id: "new", text: "Needs new", minSqiril: "99.0.0" }, { id: "old", text: "Old only", maxSqiril: "0.0.1" },
  ], headsUp: [{ hosts: ["example.org"], name: "Example", note: "Mind the rules.", url: "https://example.org/rules" }], tryAsking: ["Do X"] })
  assert.equal(await feed.refresh(), true)
  assert.deepEqual(feed.notices().map((n) => n.id), ["now", "future"])
  assert.equal(rules.ruleForUrl("https://sub.example.org/p")?.note, "Mind the rules.")
  assert.equal(rules.ruleForUrl("https://www.linkedin.com/"), null, "the site's list replaces the shipped one")
  assert.deepEqual(feed.get().tryAsking, ["Do X"])
  assert.ok(fs.existsSync(cache()), "the last good feed is kept on disk")
})

test("a broken, oversized, newer-format or unreachable feed changes nothing", async () => {
  const before = JSON.stringify(feed.get())
  for (const [what, setup] of [
    ["not json", () => set("<html>")], ["an error page", () => set({ version: 1 }, 500)],
    ["a newer format", () => set({ version: 2, headsUp: [] })], ["an array", () => set("[]")],
    ["too large", () => set({ version: 1, notices: [], pad: "x".repeat(feed.LIMITS.bytes + 10) })],
    ["too large by its header", () => set({ version: 1 }, 200, { "content-length": String(feed.LIMITS.bytes + 5) })],
  ]) { setup(); assert.equal(await feed.refresh(), false, what); assert.equal(JSON.stringify(feed.get()), before, what) }
  srv.closeAllConnections?.()
  const was = process.env.SQIRIL_CLOUD_API
  process.env.SQIRIL_CLOUD_API = "http://127.0.0.1:9/"
  assert.equal(await feed.refresh(), false, "unreachable")
  process.env.SQIRIL_CLOUD_API = was
  assert.equal(JSON.stringify(feed.get()), before)
})

test("at start the copy on disk is used before the site answers, and a damaged copy is ignored", () => {
  const good = fs.readFileSync(cache(), "utf8")
  fs.writeFileSync(cache(), "{ not json")
  const kept = JSON.stringify(feed.get())
  assert.equal(feed.loadCache(), false); assert.equal(JSON.stringify(feed.get()), kept)
  fs.writeFileSync(cache(), good)
  assert.equal(feed.loadCache(), true)
  assert.deepEqual(feed.get().tryAsking, ["Do X"])
})

test("listeners hear each new feed, and one that throws does not stop the others or the feed", async () => {
  const seen = []
  const off1 = feed.onChange(() => { throw new Error("boom") }), off2 = feed.onChange((f) => seen.push(f.tryAsking[0]))
  set({ version: 1, tryAsking: ["Do Y"], withdrawn: [{ kind: "app", id: "file-tools", version: "0.1.0", note: "Unsafe." }] })
  assert.equal(await feed.refresh(), true)
  assert.deepEqual(seen, ["Do Y"]); assert.equal(feed.get().withdrawn[0].note, "Unsafe.")
  off1(); off2()
})
