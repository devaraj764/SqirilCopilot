// Speed: old page reads are cut in batches so the start of the chat stays identical between calls and the model API can reuse its cached
// work for it. Before, one more result was cut every step, so the middle of the chat changed on every call.
import test from "node:test"
import assert from "node:assert/strict"
const { trimOld } = await import("../packages/core/lib/agent/api-agent.js")

const page = (n) => `PAGE ${n} ` + "x".repeat(3000)
const chat = () => [{ role: "system", content: "sys" }, { role: "user", content: "goal" }]
const addStep = (m, n) => { m.push({ role: "assistant", content: "", tool_calls: [{ id: "c" + n }] }, { role: "tool", tool_call_id: "c" + n, content: page(n) }) }
const prefixOf = (m, upTo) => JSON.stringify(m.slice(0, upTo))

test("trimming happens in batches, keeps the newest results whole, and never touches the start more than needed", () => {
  const m = chat(); let changed = 0, steps = 0
  for (let n = 1; n <= 40; n++) {
    const before = JSON.stringify(m)
    addStep(m, n); trimOld(m); steps++
    // Everything that was there before this step (the cached start) must be identical, apart from the batch being cut now.
    if (!JSON.stringify(m).startsWith(before.slice(0, -1))) changed++
  }
  assert.ok(changed <= Math.ceil(steps / 4) + 1, `the start changed on ${changed} of ${steps} calls (batch of 4 allows about ${steps / 4})`)
  const tools = m.filter((x) => x.role === "tool")
  assert.ok(tools.slice(-4).every((t) => !t.content.includes("older result trimmed")), "the newest four stay whole")
  assert.ok(tools.filter((t) => t.content.includes("older result trimmed")).length >= 24, "old ones are cut down")
  assert.ok(tools.length - tools.filter((t) => t.content.includes("older result trimmed")).length <= 8, "never more than 8 whole results")
})

test("the one-at-a-time version would have changed the start on every call (what this fixes)", () => {
  const m = chat(); let changed = 0
  for (let n = 1; n <= 40; n++) {
    const before = JSON.stringify(m)
    addStep(m, n)
    const tools = m.map((x, i) => (x.role === "tool" ? i : -1)).filter((i) => i >= 0)
    for (const i of tools.slice(0, Math.max(0, tools.length - 4))) if (m[i].content.length > 1000 && !m[i].content.includes("trimmed")) m[i] = { ...m[i], content: m[i].content.slice(0, 300) + "…trimmed" }
    if (!JSON.stringify(m).startsWith(before.slice(0, -1))) changed++
  }
  assert.ok(changed > 30)
})

test("a short chat is left alone, and a trimmed result is not trimmed twice", () => {
  const m = chat(); for (let n = 1; n <= 6; n++) addStep(m, n)
  const snap = JSON.stringify(m); trimOld(m); assert.equal(JSON.stringify(m), snap)
  for (let n = 7; n <= 14; n++) { addStep(m, n); trimOld(m) }
  const once = JSON.stringify(m); trimOld(m); assert.equal(JSON.stringify(m), once)
  assert.equal(m[0].content, "sys"); assert.equal(m[1].content, "goal")
})
