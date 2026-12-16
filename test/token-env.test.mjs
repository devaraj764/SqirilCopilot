import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// loadToken reads HOME at import time, so run it in a child with its own HOME.
import { spawnSync } from "node:child_process";
const run = (env) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-tok-"));
  const r = spawnSync(process.execPath, ["-e", 'import("./packages/core/server.js").then(m=>console.log(m.loadToken()))'], {
    env: { ...process.env, HOME: home, USERPROFILE: home, ...env }, encoding: "utf8",
  });
  return { out: r.stdout.trim(), file: path.join(home, ".sqiril-copilot", "token"), err: r.stderr };
};

test("a token given by the desktop app is used and no file is written", () => {
  const t = "a".repeat(48);
  const r = run({ SQIRIL_TOKEN: t });
  assert.equal(r.out, t);
  assert.equal(fs.existsSync(r.file), false);
});

test("a malformed given token is ignored and the file is used", () => {
  const r = run({ SQIRIL_TOKEN: "short" });
  assert.equal(r.out.length, 48);
  assert.equal(fs.readFileSync(r.file, "utf8"), r.out);
});

test("without it the file token is made, as before", () => {
  const r = run({ SQIRIL_TOKEN: "" });
  assert.equal(fs.readFileSync(r.file, "utf8"), r.out);
});
