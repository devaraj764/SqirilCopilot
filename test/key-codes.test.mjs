import test from "node:test"
import assert from "node:assert/strict"
import { keyInfo } from "../packages/core/lib/browser/chrome-wc.js"

// Windows virtual-key codes that move the caret or edit text: PageUp 33, PageDown 34, End 35, Home 36, Left 37, Up 38, Right 39, Down 40, Insert 45, Delete 46.
const ACTION_KEYS = new Set([33, 34, 35, 36, 37, 38, 39, 40, 45, 46])

test("typing a symbol never sends the virtual-key code of a navigation or editing key", () => {
  for (const ch of `!"#$%&'()*+,-./:;<=>?@[\\]^_\`{|}~ `) {
    const k = keyInfo(ch)
    assert.ok(!ACTION_KEYS.has(k.vk), `${JSON.stringify(ch)} must not be sent as virtual key ${k.vk}`)
    assert.equal(k.text, ch, "and its text is the character itself")
  }
})

test("a symbol shares the key code of the US-keyboard key that makes it", () => {
  assert.equal(keyInfo(".").vk, 190); assert.equal(keyInfo(">").vk, 190); assert.equal(keyInfo(".").code, "Period")
  assert.equal(keyInfo("(").vk, 57); assert.equal(keyInfo("(").code, "Digit9")
  assert.equal(keyInfo("!").vk, 49)
  assert.equal(keyInfo("-").vk, 189); assert.equal(keyInfo("'").vk, 222)
})

test("letters, digits and named keys are unchanged", () => {
  assert.equal(keyInfo("a").vk, 65); assert.equal(keyInfo("a").code, "KeyA"); assert.equal(keyInfo("T").vk, 84)
  assert.equal(keyInfo("7").vk, 55); assert.equal(keyInfo("7").code, "Digit7")
  assert.equal(keyInfo("Enter").key, "Enter"); assert.equal(keyInfo("\t").key, "Tab")
})
