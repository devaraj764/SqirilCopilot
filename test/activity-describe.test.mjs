import test from "node:test"
import assert from "node:assert/strict"
import { describe } from "../packages/core/lib/base/activity.js"

test("a click by name logs the name, not an element number", () => {
  assert.equal(describe("click", { name: "Send", id: 6 }), '"Send"')
  assert.equal(describe("click", { id: 6 }), "element 6")
})

test("typing logs the field it went into", () => {
  assert.equal(describe("type", { text: "hello", field: "Search", submit: true }), 'hello into "Search" + Enter')
  assert.equal(describe("type", { text: "hello" }), "hello")
})
