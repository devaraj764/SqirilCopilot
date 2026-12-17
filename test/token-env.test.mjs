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
    env: { ...process.env, HOME: home, USERPROFILE: home, SQIRIL_NO_KEYCHAIN: "1", ...env }, encoding: "utf8",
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

// The credential store: a fake `secret-tool` first on PATH stands in for the real one, so the real keychain is never touched.
import { readStoredToken } from "../packages/core/lib/base/credential-store.js";
const STORED = "k".repeat(48);
const fakeTool = (body) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-bin-")); const f = path.join(d, "secret-tool"); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return d; };
const withTool = (body, env = {}) => run({ SQIRIL_NO_KEYCHAIN: "", SQIRIL_TOKEN: "", PATH: `${fakeTool(body)}:${process.env.PATH}`, ...env });

test("a core started on its own uses the token the app keeps in the credential store, and writes no file", { skip: process.platform !== "linux" }, () => {
  const r = withTool(`[ "$1 $2 $3 $4 $5" = "lookup service dev.sqiril.copilot username core-token" ] && echo ${STORED}`);
  assert.equal(r.out, STORED);
  assert.equal(fs.existsSync(r.file), false);
});

test("the given token still wins over the credential store", { skip: process.platform !== "linux" }, () => {
  const given = "g".repeat(48);
  assert.equal(withTool(`echo ${STORED}`, { SQIRIL_TOKEN: given }).out, given);
});

test("no entry, a failing tool or a malformed value falls back to the file token", { skip: process.platform !== "linux" }, () => {
  for (const body of ["exit 1", "echo short", "echo 'not a token!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!'"]) {
    const r = withTool(body);
    assert.equal(r.out.length, 48); assert.notEqual(r.out, STORED);
    assert.equal(fs.readFileSync(r.file, "utf8"), r.out);
  }
});

test("readStoredToken is silent and empty off Linux, with the switch off, or when the tool is missing", () => {
  const ok = () => ({ status: 0, stdout: STORED + "\n" });
  assert.equal(readStoredToken({ platform: "linux", run: ok, fresh: true }), STORED);
  assert.equal(readStoredToken({ platform: "darwin", run: ok, fresh: true }), "");
  assert.equal(readStoredToken({ platform: "win32", run: ok, fresh: true }), "");
  assert.equal(readStoredToken({ platform: "linux", run: ok, env: { SQIRIL_NO_KEYCHAIN: "1" }, fresh: true }), "");
  assert.equal(readStoredToken({ platform: "linux", run: () => { throw new Error("ENOENT"); }, fresh: true }), "");
  assert.equal(readStoredToken({ platform: "linux", run: () => ({ status: 1, stdout: STORED }), fresh: true }), "");
});
