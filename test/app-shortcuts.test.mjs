import "./helpers.mjs"
import test, { after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// A fake home and a small editor app with a screen and an icon, installed from a folder.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-short-"))
process.env.HOME = home; process.env.USERPROFILE = home; process.env.XDG_DATA_HOME = path.join(home, ".local", "share")
process.env.SQIRIL_APPS_CATALOG = path.resolve("test/fixtures/apps")
const apps = await import("../packages/core/lib/sites/apps.js")
const mcp = await import("../packages/core/lib/sites/mcp-servers.js")
const sc = await import("../packages/core/lib/sites/app-shortcuts.js")
const made = []
after(async () => { await mcp.closeAll(); fs.rmSync(home, { recursive: true, force: true }); for (const d of made) fs.rmSync(d, { recursive: true, force: true }) })

const MAIN = `const rl = require("node:readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
const tools = [{ name: "cell_get", description: "Read", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }];
rl.on("line", (l) => { const m = JSON.parse(l);
  if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "x", version: "1" } } });
  else if (m.method === "tools/list") send({ id: m.id, result: { tools } });
  else if (m.id !== undefined) send({ id: m.id, result: {} }); });`
async function makeApp(id, name, screen = true) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-short-src-")); made.push(src)
  fs.writeFileSync(path.join(src, "app.json"), JSON.stringify({ id, name, version: "0.1.0", icon: "icon.svg", run: { command: "node", args: ["main.cjs"] }, tools: [{ name: "cell_get", does: "Read", changes: false }], ...(screen ? { screen: { dir: "ui", entry: "index.html", opens: [".xlsx"] } } : {}) }))
  fs.writeFileSync(path.join(src, "main.cjs"), MAIN); fs.writeFileSync(path.join(src, "icon.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>')
  if (screen) { fs.mkdirSync(path.join(src, "ui")); fs.writeFileSync(path.join(src, "ui", "index.html"), "<!doctype html>x") }
  await apps.install({ folder: src }); apps.setOn(id, true)
}
const exe = path.join(home, "Sqiril Copilot", "sqiril copilot's \"app\"") // a name with a space, a quote and an apostrophe: the hard case for every quoting rule
fs.mkdirSync(path.dirname(exe), { recursive: true }); fs.writeFileSync(exe, "#!/bin/sh\n", { mode: 0o755 })

test("the Linux entry quotes the program, passes the app id, and cannot be broken out of by a name", () => {
  const t = sc.linuxEntry({ id: "sheets", name: "Sheets\nExec=evil", exe: "/opt/Sqiril Copilot/it's \"x\" $HOME %f", icon: "/i/sheets.svg" })
  const lines = t.split("\n")
  assert.equal(lines.filter((l) => l.startsWith("Exec=")).length, 1, "a newline in the name does not add a line")
  assert.equal(lines.find((l) => l.startsWith("Exec=")), 'Exec="/opt/Sqiril Copilot/it\'s \\"x\\" \\$HOME %%f" --app sheets')
  assert.match(t, /^Name=Sheets Exec=evil$/m); assert.match(t, /^Icon=\/i\/sheets\.svg$/m); assert.match(t, /^Terminal=false$/m)
})

test("the macOS bundle has a plist and a launcher that runs the program with the id, with every character of the path kept as it is", () => {
  const b = sc.macBundle({ id: "docs", name: "Docs & <Co>", exe: "/Applications/Sqiril Copilot.app/Contents/MacOS/it's" })
  assert.match(b["Contents/Info.plist"], /<key>CFBundleExecutable<\/key><string>launch<\/string>/); assert.match(b["Contents/Info.plist"], /Docs &amp; &lt;Co&gt;/)
  assert.match(b["Contents/Info.plist"], /app\.sqiril\.shortcut\.docs/)
  assert.equal(b["Contents/MacOS/launch"], "#!/bin/sh\nexec '/Applications/Sqiril Copilot.app/Contents/MacOS/it'\\''s' --app docs\n")
})

test("the Windows script takes every value from the environment, so no name or path is ever part of the script itself", () => {
  const s = sc.windowsScript()
  for (const v of ["SQ_EXE", "SQ_ARGS", "SQ_NAME", "SQ_ICON", "SQ_DESC"]) assert.match(s, new RegExp(`\\$env:${v}`))
  assert.doesNotMatch(s, /sqiril|sheets|\.exe/i); assert.match(s, /GetFolderPath\("Desktop"\)/); assert.match(s, /GetFolderPath\("Programs"\)/)
  assert.match(sc.windowsFindScript(), /SQ_DELETE/)
})

test("file names: the app's name and (Sqiril), with nothing a file system dislikes", () => {
  assert.equal(sc.shortcutName("Sheets"), "Sheets (Sqiril)")
  assert.equal(sc.shortcutName('a/b\\c:d*e?f"g<h>i|j'), "abcdefghij (Sqiril)")
  assert.equal(sc.shortcutName("..hidden"), "hidden (Sqiril)"); assert.equal(sc.shortcutName(""), "App (Sqiril)")
})

test("Linux: made in the menu and on the desktop, found again, replaced when made again, and taken away; nothing else is touched", async () => {
  await makeApp("sheets", "Sheets")
  fs.mkdirSync(path.join(home, "Desktop")); fs.writeFileSync(path.join(home, "Desktop", "mine.txt"), "x")
  const o = { platform: "linux", home, exe, trust: () => {} }
  const before = sc.state("sheets", o); assert.equal(before.available, true); assert.deepEqual(before.made, [])
  const r = sc.create("sheets", o)
  assert.deepEqual(r.made.map((p) => path.relative(home, p)), [path.join(".local", "share", "applications", "sqiril-app-sheets.desktop"), path.join("Desktop", "sqiril-app-sheets.desktop")])
  const text = fs.readFileSync(r.made[0], "utf8")
  assert.match(text, /^Name=Sheets$/m); assert.match(text, new RegExp("--app sheets$", "m"))
  assert.match(text, /^Icon=.*shortcut-icons[\\/]sheets\.svg$/m); assert.ok(fs.existsSync(text.match(/^Icon=(.*)$/m)[1]), "the icon file is there")
  assert.equal(fs.statSync(r.made[0]).mode & 0o111, 0o111, "it can be run")
  assert.deepEqual(sc.state("sheets", o).made, r.made)
  fs.writeFileSync(r.made[0], "old"); assert.match(fs.readFileSync(sc.create("sheets", o).made[0], "utf8"), /^\[Desktop Entry\]/, "made again: replaced")
  const gone = sc.remove("sheets", o); assert.equal(gone.removed.length, 2)
  assert.ok(!fs.existsSync(r.made[0]) && !fs.existsSync(r.made[1])); assert.ok(fs.existsSync(path.join(home, "Desktop", "mine.txt")), "the person's own files are left")
  assert.deepEqual(sc.state("sheets", o).made, []); assert.deepEqual(sc.remove("sheets", o).removed, [])
})

test("macOS: a bundle in Applications and on the desktop, run as the program with the id", async () => {
  const o = { platform: "darwin", home, exe }
  const r = sc.create("sheets", o)
  assert.deepEqual(r.made.map((p) => path.relative(home, p)), [path.join("Applications", "Sheets (Sqiril).app"), path.join("Desktop", "Sheets (Sqiril).app")])
  const launch = path.join(r.made[0], "Contents", "MacOS", "launch")
  assert.match(fs.readFileSync(launch, "utf8"), /--app sheets\n$/); assert.equal(fs.statSync(launch).mode & 0o111, 0o111)
  assert.equal(sc.state("sheets", o).made.length, 2); assert.equal(sc.remove("sheets", o).removed.length, 2); assert.equal(sc.state("sheets", o).made.length, 0)
})

test("Windows: PowerShell is given the program, the id and the name through the environment, and what it prints is what was made", async () => {
  const seen = []
  const run = (script, env) => { seen.push({ script, env }); return /SQ_DELETE/.test(script) && env.SQ_DELETE === "1" ? ["C:\\Users\\a\\Desktop\\Sheets (Sqiril).lnk"] : env.SQ_EXE ? ["C:\\Start\\Sheets (Sqiril).lnk", "C:\\Users\\a\\Desktop\\Sheets (Sqiril).lnk"] : [] }
  const o = { platform: "win32", home, exe, run }
  const r = sc.create("sheets", o)
  assert.equal(r.made.length, 2); const call = seen.find((s) => s.env.SQ_EXE)
  assert.equal(call.env.SQ_EXE, exe); assert.equal(call.env.SQ_ARGS, "--app sheets"); assert.equal(call.env.SQ_NAME, "Sheets (Sqiril)"); assert.equal(call.env.SQ_ICON, `${exe},0`)
  assert.deepEqual(sc.remove("sheets", o).removed, ["C:\\Users\\a\\Desktop\\Sheets (Sqiril).lnk"])
})

test("no shortcut when there is nothing to open, no desktop program, an unknown system, a bad id or an app that is not installed", async () => {
  await makeApp("pdf-notes", "Notes", false)
  assert.match(sc.state("pdf-notes", { platform: "linux", home, exe }).why, /no screen/)
  assert.throws(() => sc.create("pdf-notes", { platform: "linux", home, exe }), /no screen/)
  assert.match(sc.state("sheets", { platform: "linux", home, exe: "" }).why, /desktop app/)
  assert.match(sc.state("sheets", { platform: "freebsd", home, exe }).why, /not available on this system/)
  assert.throws(() => sc.state("../x", { platform: "linux", home, exe }), /not an app/)
  assert.throws(() => sc.state("ghost", { platform: "linux", home, exe }), /not installed/)
  assert.deepEqual(sc.remove("../x", { platform: "linux", home }).removed, [])
})
