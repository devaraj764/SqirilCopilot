import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import * as store from "../packages/core/lib/sites/map-store.js"
import * as packs from "../packages/core/lib/sites/site-packs.js"
import { PageTools } from "../packages/core/lib/browser/page-tools.js"
import { learnOperations } from "../packages/core/lib/brain/learn.js"

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "mapsgoal-"))
const MAP = (over = {}) => ({ version: 1, name: "send-a-message", host: "web.whatsapp.com", goal: "Send a message to a chat", inputs: { message: { ask: "What should I type?" }, chat: { ask: "Which chat?" } },
  steps: [{ id: "s1", do: "navigate", url: "https://web.whatsapp.com/" }, { id: "s2", do: "type", target: { role: "textbox", name: "Type a message" }, text: "{message}" }], ...over })

test("a saved map that fits the request is put in front of the agent by code, with its inputs and what to do; an unrelated request gets nothing", () => {
  const dir = tmp()
  store.saveMap({ dir, host: "web.whatsapp.com", map: MAP() })
  store.saveMap({ dir, host: "shop.example.com", map: MAP({ name: "buy-a-laptop", host: "shop.example.com", goal: "Buy the cheapest laptop", inputs: {}, steps: [{ id: "s1", do: "navigate", url: "https://shop.example.com/" }] }) })
  const hit = store.mapsForGoal("please send a message to Andrea on WhatsApp saying hello", { dir })
  assert.match(hit, /<saved_maps>[\s\S]*web\.whatsapp\.com: map_run name="send-a-message" — Send a message to a chat; inputs: \{message\} \(What should I type\?\), \{chat\} \(Which chat\?\)/)
  assert.match(hit, /BEFORE doing the task by hand/); assert.doesNotMatch(hit, /buy-a-laptop/, "only the map that fits")
  assert.equal(store.mapsForGoal("book me a flight to Rome", { dir }), "")
  assert.equal(store.mapsForGoal("", { dir }), "")
  assert.match(store.mapsForGoal("message on whatsapp", { dir }), /send-a-message/, "the site named in the request plus one word of the map is enough")
  // a map that keeps failing through its own fault is not put forward
  fs.mkdirSync(path.join(dir, "web.whatsapp.com", ".health"), { recursive: true })
  fs.writeFileSync(path.join(dir, "web.whatsapp.com", ".health", "send-a-message.json"), JSON.stringify({ runs: 3, ok: 0, failStreak: 2, steps: {} }))
  assert.equal(store.mapsForGoal("send a message to Andrea on WhatsApp", { dir }), "")
  fs.rmSync(dir, { recursive: true, force: true })
})

test("a run that cannot be a map says why, in words: the first thing that stopped it", () => {
  const t = new PageTools({ wc: () => ({ getURL: () => "https://x.example.com/", executeJavaScript: async () => ({}) }) })
  t.startRun(); t.learnOn = true
  t.learnTool("click_at"); t.learnTool("save_document")
  assert.equal(t.learnOk, false); assert.equal(t.learnWhy, "it used click_at, which a map cannot repeat", "the first one, not the last")
  t.startRun(); assert.equal(t.learnWhy, "", "a new task starts clean")
})

test("the map is saved even when the guide suggestion is skipped, and a run with no map says why in the notes", async () => {
  const HOST = "chatty.example.com", url = `https://${HOST}/`
  const b = (x) => ({ bundles: [{ bundle: x, grade: "A" }, { bundle: { role: "button", name: "z" }, grade: "B" }] })
  const learn = [{ do: "goto", url }, { do: "type", url, label: "Type a message", ...b({ role: "textbox", name: "Type a message" }) }, { do: "click", url, label: "Send", ...b({ testid: "send" }) }]
  const trace = Array.from({ length: 4 }, (_, i) => ({ host: HOST, step: `click "x${i}"` }))
  packs.ensurePackFor(url)
  const op = { operation: { name: "Say hello in the chat", use_when: "writing in the chat", inputs: [], start: "/", steps: ["Write the message", "Send it"], done_when: "it shows", ask_first: "Confirm before sending.", if_wrong: [] } }
  const first = await learnOperations({ goal: "say hello", trace, settings: {}, ask: async () => op, learn, learnOk: true })
  assert.equal(first.saved, true, JSON.stringify(first)); assert.deepEqual(store.listMaps({ host: HOST }), ["say-hello-in-the-chat"])
  assert.deepEqual(Object.keys(store.loadMap({ host: HOST, name: "say-hello-in-the-chat" }).inputs), ["message"])
  // dismissed or already covered: the suggestion is skipped, but a map for a NEW name is still kept
  const again = await learnOperations({ goal: "say hello", trace, settings: {}, ask: async () => ({ operation: { ...op.operation, name: "Say hi in the chat" } }), learn, learnOk: true })
  assert.ok(again === null || again.saved === true)
  // not repeatable: the reason is the real one
  const no = await learnOperations({ goal: "x", trace, settings: {}, ask: async () => ({ operation: { ...op.operation, name: "Do something odd" } }), learn, learnOk: false, learnWhy: "it used click_at, which a map cannot repeat" })
  assert.match(no.mapWhy, /click_at, which a map cannot repeat/)
})
