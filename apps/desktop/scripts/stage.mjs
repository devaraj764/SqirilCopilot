// Prepares what the desktop app bundles (run by `npm run app:stage`, which `npm run app:build` and the release workflow do before `tauri build`):
//   src-tauri/stage/     the same layout as the repository: packages/cli, packages/core, apps/panel/dist, apps/extension and a production-only node_modules
//   src-tauri/binaries/  the Node.js 24 runtime for the target (this machine, unless SQIRIL_TARGET names another Rust target, e.g. x86_64-apple-darwin on an Apple silicon runner), named the way Tauri wants a sidecar (sqiril-node-<target triple>; not plain "node", which would be installed as /usr/bin/node and collide with the system's nodejs package)
// Needs the UI built first (npm run build) and runs on the machine that builds the installer.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { targetInfo } from "./target.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const T = path.join(ROOT, "apps", "desktop", "src-tauri");
const NODE_VERSION = process.env.SQIRIL_NODE_VERSION || "24.14.0";
// What the installer is for: this machine, or the target SQIRIL_TARGET names (the bundle then gets that target's Node, native libraries and host).
const hostTriple = execFileSync("rustc", ["-vV"]).toString().match(/host: (\S+)/)[1];
const requested = process.env.SQIRIL_TARGET || "";
const T_INFO = targetInfo(requested || hostTriple);
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32", ...opts });

// 1. the app files
execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });
const stage = path.join(T, "stage");
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
for (const p of ["packages/cli", "packages/core", "apps/extension", "package.json", "package-lock.json"]) {
  fs.mkdirSync(path.dirname(path.join(stage, p)), { recursive: true });
  fs.cpSync(path.join(ROOT, p), path.join(stage, p), { recursive: true });
}
fs.mkdirSync(path.join(stage, "apps", "panel"), { recursive: true });
fs.cpSync(path.join(ROOT, "apps", "panel", "dist"), path.join(stage, "apps", "panel", "dist"), { recursive: true });
// npm keeps only the native libraries that match the machine it runs on; --os/--cpu make it keep the target's instead
run("npm", ["ci", "--omit=dev", "--ignore-scripts", ...(requested ? [`--os=${T_INFO.os}`, `--cpu=${T_INFO.cpu}`] : [])], { cwd: stage });
// On Linux npm installs the musl (Alpine) build of a native module beside the glibc one. It cannot run here, and linuxdeploy, which builds the
// AppImage, stops with "Failed to run ldd" on it. Leave every "-musl" package out of the bundle.
if (T_INFO.os === "linux") {
  const nm = path.join(stage, "node_modules");
  const dirs = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []);
  for (const name of dirs(nm)) {
    if (name.startsWith("@")) for (const sub of dirs(path.join(nm, name))) { if (/-musl$/.test(sub)) { fs.rmSync(path.join(nm, name, sub), { recursive: true, force: true }); console.log(`Left out ${name}/${sub} (musl)`); } }
    else if (/-musl$/.test(name)) { fs.rmSync(path.join(nm, name), { recursive: true, force: true }); console.log(`Left out ${name} (musl)`); }
  }
}

// 2. The native-messaging host (Rust), as a second sidecar. The app copies it to ~/.sqiril-copilot/bin and registers it with Chrome.
const triple = T_INFO.triple;
const win = T_INFO.os === "win32";
run("cargo", ["build", "--release", ...(requested ? ["--target", triple] : []), "--manifest-path", path.join(ROOT, "apps", "desktop", "host", "Cargo.toml")]);
const hostOut = path.join(T, "binaries", `sqiril-host-${triple}${win ? ".exe" : ""}`);
fs.mkdirSync(path.dirname(hostOut), { recursive: true });
fs.copyFileSync(path.join(ROOT, "apps", "desktop", "host", "target", ...(requested ? [triple] : []), "release", `sqiril-host${win ? ".exe" : ""}`), hostOut);
console.log(`Native host ready: ${hostOut}`);

// 3. Node.js, as the sidecar
const out = path.join(T, "binaries", `sqiril-node-${triple}${win ? ".exe" : ""}`);
if (fs.existsSync(out)) { console.log(`Node sidecar already there: ${out}`); process.exit(0); }
fs.mkdirSync(path.dirname(out), { recursive: true });
const base = `node-v${NODE_VERSION}-${T_INFO.node}`;
const ext = T_INFO.ext;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-node-"));
const archive = path.join(tmp, `${base}.${ext}`);
const res = await fetch(`https://nodejs.org/dist/v${NODE_VERSION}/${base}.${ext}`);
if (!res.ok) throw new Error(`Could not download Node ${NODE_VERSION}: ${res.status}`);
fs.writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
// tar reads .zip too on Windows 10+ (bsdtar)
run("tar", ["-xf", archive, "-C", tmp]);
fs.copyFileSync(path.join(tmp, base, win ? "node.exe" : path.join("bin", "node")), out);
fs.chmodSync(out, 0o755);
// The Node build from nodejs.org carries debugging symbols that Sqiril never uses: about 17 MB of its size (117 MB -> 100 MB; the download
// shrinks by about 4 MB). Linux only: a Mac's binary is signed and stripping would break the signature, and a Windows .exe has none.
// If `strip` is missing the runtime is simply kept as downloaded.
if (triple.includes("linux")) {
  try { execFileSync("strip", ["--strip-unneeded", out], { stdio: "ignore" }); console.log("Stripped the Linux Node runtime."); }
  catch { console.log("`strip` is not available: the Node runtime is kept as downloaded."); }
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`Node ${NODE_VERSION} ready: ${out}`);
