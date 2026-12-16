import test from "node:test"
import assert from "node:assert/strict"
import { chromeCommands, openChrome } from "../packages/core/lib/base/service.js"

test("every platform has a browser to start; an address is passed only when asked for (Chrome 156 ignores chrome:// ones)", () => {
  for (const p of ["linux", "darwin", "win32"]) {
    const list = chromeCommands(p)
    assert.ok(list.length > 0)
    for (const [, args] of list) assert.ok(!args.some((a) => a.startsWith("chrome://")), p)
    for (const [, args] of chromeCommands(p, "https://example.com")) assert.ok(args.includes("https://example.com"), p)
  }
})

test("a browser that is not installed is skipped, the next one is used", async () => {
  const r = await openChrome([["sqiril-no-such-browser", ["x"]], [process.execPath, ["-e", "0"]]])
  assert.deepEqual(r, { ok: true, browser: process.execPath })
})

test("no browser at all gives ok:false instead of throwing", async () => {
  assert.deepEqual(await openChrome([["sqiril-no-such-browser", ["x"]]]), { ok: false })
})

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { lastUsedProfile } from "../packages/core/lib/base/service.js"

test("the profile Chrome used last is named, so the profile picker does not swallow the address", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-chrome-"))
  fs.mkdirSync(path.join(home, ".config", "google-chrome"), { recursive: true })
  fs.writeFileSync(path.join(home, ".config", "google-chrome", "Local State"), JSON.stringify({ profile: { last_used: "Profile 3" } }))
  assert.equal(lastUsedProfile("linux", "chrome", {}, home), "Profile 3")
  const [, args] = chromeCommands("linux", "", {}, home)[0]
  assert.deepEqual(args, ["--profile-directory=Profile 3"])
  // no Local State, or a strange value: just the address
  assert.equal(lastUsedProfile("linux", "chromium", {}, home), "")
  fs.writeFileSync(path.join(home, ".config", "google-chrome", "Local State"), JSON.stringify({ profile: { last_used: "x; rm -rf /" } }))
  assert.equal(lastUsedProfile("linux", "chrome", {}, home), "")
  fs.rmSync(home, { recursive: true, force: true })
})
