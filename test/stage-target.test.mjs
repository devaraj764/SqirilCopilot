import test from "node:test"
import assert from "node:assert/strict"
import { targetInfo } from "../apps/desktop/scripts/target.mjs"

test("each target the app ships for maps to its own Node download, native-library filter and archive kind", () => {
  const want = {
    "x86_64-apple-darwin": ["darwin", "x64", "darwin-x64", "tar.gz", ""],
    "aarch64-apple-darwin": ["darwin", "arm64", "darwin-arm64", "tar.gz", ""],
    "x86_64-pc-windows-msvc": ["win32", "x64", "win-x64", "zip", ".exe"],
    "x86_64-unknown-linux-gnu": ["linux", "x64", "linux-x64", "tar.xz", ""],
  }
  for (const [triple, [os, cpu, node, ext, exe]] of Object.entries(want)) {
    const t = targetInfo(triple)
    assert.deepEqual([t.os, t.cpu, t.node, t.ext, t.exe], [os, cpu, node, ext, exe], triple)
    assert.equal(t.triple, triple)
  }
})

test("an Intel Mac target is not mistaken for the Apple silicon one, which is the mix-up a cross build must avoid", () => {
  assert.notEqual(targetInfo("x86_64-apple-darwin").node, targetInfo("aarch64-apple-darwin").node)
  assert.notEqual(targetInfo("x86_64-apple-darwin").cpu, targetInfo("aarch64-apple-darwin").cpu)
})

test("a target nobody asked for is refused with the list of known ones, not guessed", () => {
  assert.throws(() => targetInfo("x86_64-unknown-freebsd"), /Unknown build target "x86_64-unknown-freebsd"\. Known: .*x86_64-apple-darwin/)
  assert.throws(() => targetInfo(""), /Unknown build target/)
})
