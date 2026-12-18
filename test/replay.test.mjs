// The replay set (scripts/replay.mjs) is part of the suite: a change that breaks a recorded flow, or makes one much slower, fails here.
import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"

test("every replay case still ends the way it did, with no regression against the baseline", () => {
  const r = spawnSync(process.execPath, ["scripts/replay.mjs"], { encoding: "utf8", timeout: 120000 })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /Replay: 7\/7 cases passed/)
})
