import test from "node:test"
import assert from "node:assert/strict"
import { typedNote } from "../packages/core/lib/browser/type-check.js"

const REPORT = "Hi team,\n\nFixed\n- Invoice count: 50\n- Paid: 48\n\nStill open\n1. Preavviso n. 313/2026\n2. Incassato total"

test("a field that holds what was typed says nothing, whatever the spacing", () => {
  assert.equal(typedNote("hello world", "hello world"), "")
  assert.equal(typedNote("a\nb\n\nc", "a b c"), "", "line breaks and runs of spaces are not a difference")
  assert.equal(typedNote("x", null), "", "a field that cannot be read back is not blamed")
  assert.equal(typedNote("  ", ""), "")
})

test("a chat app that turns '- ' and '1. ' into a list and drops the markers is told that is normal, so nothing is retyped", () => {
  const shown = "Hi team, Fixed Invoice count: 50 Paid: 48 Still open Preavviso n. 313/2026 Incassato total"
  const note = typedNote(REPORT, shown)
  assert.match(note, /turned the lines that start with "- " or "1\. " into a list/)
  assert.match(note, /That is normal.*send it as it is/)
  assert.doesNotMatch(note, /check it/)
})

test("an empty field says nothing went in, with what to do", () => {
  assert.match(typedNote("hello", ""), /empty: nothing was typed.*Click it and try again/)
})

test("a field cut at a length limit says how much is in, and not to retype the same text", () => {
  const text = "x".repeat(300) + " end", now = "x".repeat(120)
  const note = typedNote(text, now)
  assert.match(note, /only the first 120 of 304 characters are in the field/); assert.match(note, /length limit/); assert.match(note, /Do not clear and retype the same text/)
})

test("any other difference says WHERE it starts, what was typed and what is there, instead of the start of the field", () => {
  const typed = "Send the total of 74.844,40 euro to Andrea today", now = "Send the total of 74.844,04 euro to Andrea today"
  const note = typedNote(typed, now)
  assert.match(note, /from character 26/); assert.match(note, /typed "…[^"]*74\.844,40[^"]*" but it has "…[^"]*74\.844,04/)
  assert.match(note, /retype only if something is missing/)
  assert.ok(!note.includes("Send the total of 74.844,40 euro to Andrea today\"")) // a short excerpt, not the whole message
})
