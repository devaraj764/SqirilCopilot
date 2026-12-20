import test from "node:test"
import assert from "node:assert/strict"
import { older } from "../packages/core/lib/base/versions.js"

test("the three numbers decide first", () => {
  assert.equal(older("0.1.0", "0.2.0"), true); assert.equal(older("0.2.0", "0.1.0"), false)
  assert.equal(older("1.9.9", "2.0.0"), true); assert.equal(older("0.1.9", "0.1.10"), true, "numbers, not text")
  assert.equal(older("1.0.0", "1.0.0"), false)
})

test("two pre-releases of one version compare by their tags: beta.3 is older than beta.4, and beta.10 is newer than beta.9", () => {
  assert.equal(older("0.1.0-beta.3", "0.1.0-beta.4"), true); assert.equal(older("0.1.0-beta.4", "0.1.0-beta.3"), false)
  assert.equal(older("0.1.0-beta.9", "0.1.0-beta.10"), true); assert.equal(older("0.1.0-beta.10", "0.1.0-beta.9"), false)
  assert.equal(older("0.1.0-alpha.9", "0.1.0-beta.1"), true, "words in order"); assert.equal(older("0.1.0-beta", "0.1.0-beta.1"), true, "a shorter tag is older")
  assert.equal(older("0.1.0-1", "0.1.0-beta"), true, "a number is older than a word"); assert.equal(older("0.1.0-beta.3", "0.1.0-beta.3"), false)
})

test("a pre-release against a plain version is left as it has always been: the tag is ignored, so a beta meets a minimum of its version", () => {
  assert.equal(older("0.1.0-beta.3", "0.1.0"), false, "File tools asks for 0.1.0 and runs on a beta")
  assert.equal(older("0.1.0", "0.1.0-beta.4"), false); assert.equal(older("0.1.0-beta.3", "0.2.0"), true); assert.equal(older("0.0.9", "0.1.0-beta.4"), true)
  assert.equal(older("0.1.0-beta.3+build5", "0.1.0-beta.4+build1"), true, "build text is ignored")
})

test("the apps page's gate: an app that asks for beta.4 is too new for beta.3, and one that asks for 0.1.0 is not", () => {
  const sqiril = "0.1.0-beta.3"
  assert.equal(older(sqiril, "0.1.0-beta.4"), true); assert.equal(older(sqiril, "0.1.0"), false); assert.equal(older(sqiril, "0.1.0-beta.3"), false)
})
