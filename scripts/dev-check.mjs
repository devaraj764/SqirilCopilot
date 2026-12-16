// `npm run app:dev` starts with this: stop a Sqiril Copilot that is already running (the installed app, its core, or an earlier
// dev run), because the same app id and port 17871 would make the new copy hand over and exit. Only processes whose command is
// the Sqiril app, or the Sqiril core script, are stopped. Never the shell or npm that started this.
import { execFileSync } from "node:child_process"
import net from "node:net"

const PORT = 17871
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const inUse = () => new Promise((res) => { const s = net.connect({ port: PORT, host: "127.0.0.1" }); s.once("connect", () => { s.destroy(); res(true) }); s.once("error", () => res(false)) })

// the shell: a binary named sqiril-copilot (installed, or target/debug of an earlier dev run); the core: node running sqiril-copilot.js
const SHELL = /^(?:\S*\/)?sqiril-copilot(?:\s|$)/
const CORE = /^(?:\S*\/)?(?:sqiril-node|node)\s.*packages\/cli\/bin\/sqiril-copilot\.js/

function running() {
  if (process.platform === "win32") return []
  const mine = new Set([process.pid, process.ppid])
  const out = execFileSync("ps", ["-eo", "pid=,args="], { encoding: "utf8", maxBuffer: 16 << 20 })
  return out.split("\n").map((l) => l.trim().match(/^(\d+)\s+(.*)$/)).filter(Boolean)
    .map(([, pid, args]) => ({ pid: Number(pid), args }))
    .filter((p) => !mine.has(p.pid) && (SHELL.test(p.args) || CORE.test(p.args)))
}

const found = running()
if (process.platform === "win32" && (await inUse())) {
  console.error(`\nSqiril Copilot is already running on port ${PORT}. Quit it from the tray icon, then run again.\n`)
  process.exit(1)
}
if (found.length) {
  console.log(`Stopping the Sqiril Copilot that is already running (${found.map((p) => p.pid).join(", ")}) ...`)
  for (const p of found) { try { process.kill(p.pid, "SIGTERM") } catch { /* already gone */ } }
  for (let i = 0; i < 20 && (running().length || await inUse()); i++) await wait(250)
  for (const p of running()) { try { process.kill(p.pid, "SIGKILL") } catch { /* already gone */ } }
}
if (await inUse()) {
  console.error(`\nPort ${PORT} is still taken by something that is not Sqiril Copilot. Free it, then run again.\n`)
  process.exit(1)
}
