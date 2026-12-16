import test from "node:test";
import assert from "node:assert/strict";
import { verdict, compare, MAX_PROTOCOL } from "../packages/core/lib/base/ext-version.js";

test("compare orders dotted versions", () => {
  assert.ok(compare("0.1.0", "0.0.9") > 0);
  assert.ok(compare("0.0.1", "0.1.0") < 0);
  assert.equal(compare("1.0", "1.0.0"), 0);
});
test("same version is ok", () => assert.equal(verdict({ version: "0.1.0", protocol: MAX_PROTOCOL }, "0.1.0").state, "ok"));
test("older loaded extension: update", () => assert.equal(verdict({ version: "0.0.1" }, "0.1.0").state, "update"));
test("an extension that cannot answer ext.info must be reloaded", () => assert.equal(verdict(null, "0.1.0").state, "incompatible"));
test("an extension ahead of the app: update the app", () => assert.equal(verdict({ version: "9.0.0", protocol: MAX_PROTOCOL + 1 }, "0.1.0").state, "newer"));
test("unknown bundled version never nags", () => assert.equal(verdict({ version: "0.0.1" }, "").state, "ok"));
