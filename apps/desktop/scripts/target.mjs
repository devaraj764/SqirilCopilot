// What an installer is being built FOR, from its Rust target triple (what `tauri build --target <triple>` takes). Normally that is the machine
// doing the build. It differs when an Intel Mac app is built on an Apple silicon runner (SQIRIL_TARGET=x86_64-apple-darwin): the Node runtime, the
// native libraries and the native host that go into the bundle must then be the Intel ones, not the ones that match the machine.
const TARGETS = {
  "x86_64-apple-darwin": { os: "darwin", cpu: "x64", node: "darwin-x64", ext: "tar.gz" },
  "aarch64-apple-darwin": { os: "darwin", cpu: "arm64", node: "darwin-arm64", ext: "tar.gz" },
  "x86_64-pc-windows-msvc": { os: "win32", cpu: "x64", node: "win-x64", ext: "zip" },
  "aarch64-pc-windows-msvc": { os: "win32", cpu: "arm64", node: "win-arm64", ext: "zip" },
  "x86_64-unknown-linux-gnu": { os: "linux", cpu: "x64", node: "linux-x64", ext: "tar.xz" },
  "aarch64-unknown-linux-gnu": { os: "linux", cpu: "arm64", node: "linux-arm64", ext: "tar.xz" },
};

export function targetInfo(triple) {
  const t = TARGETS[triple];
  if (!t) throw new Error(`Unknown build target "${triple}". Known: ${Object.keys(TARGETS).join(", ")}.`);
  return { triple, ...t, exe: t.os === "win32" ? ".exe" : "" };
}
