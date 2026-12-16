import test from "node:test";
import assert from "node:assert/strict";
import "./helpers.mjs";

const tools = await import("../packages/core/lib/agent/tools.js");

// A tool call that has to get past the pause gate (an unknown tool name fails right after it, which is all the test needs).
const call = () => tools.runTool("no_such_tool", {}, {}).then(() => "ran", () => "ran");

test("a paused run holds the next tool call until it is resumed", async () => {
  tools.clearNotes();
  tools.setPaused(true);
  let done = false;
  const p = call().then((r) => { done = true; return r; });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(done, false, "the call must wait while paused");
  tools.setPaused(false);
  assert.equal(await p, "ran");
});

test("Stop releases a paused call, and the call is refused", async () => {
  tools.clearNotes();
  tools.setPaused(true);
  const p = tools.runTool("no_such_tool", {}, {}).then(() => "ran", (e) => e.message);
  await new Promise((r) => setTimeout(r, 30));
  tools.stopTools();
  assert.match(await p, /pressed Stop/);
  assert.equal(tools.isPaused(), false);
  tools.resumeTools();
});

test("starting a new run clears a leftover pause", () => {
  tools.setPaused(true);
  tools.clearNotes();
  assert.equal(tools.isPaused(), false);
});
