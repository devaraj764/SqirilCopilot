import { Check, Copy } from "lucide-react"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import type { ConnectInfo } from "@/env"
import type { Provider } from "@/env"
import { cn } from "@/lib/utils"

// Commands use each tool's own documented syntax (checked against its --help).
const SNIPPETS = (url: string, token: string) => [
  { name: "Claude Code", cmd: `claude mcp add --transport http sqiril ${url} --header "Authorization: Bearer ${token}"` },
  { name: "Codex", cmd: `export SQIRIL_MCP_TOKEN=${token}\ncodex mcp add sqiril --url ${url} --bearer-token-env-var SQIRIL_MCP_TOKEN` },
  { name: "Antigravity", cmd: `agy mcp add --header "Authorization: Bearer ${token}" sqiril ${url}` },
  { name: "Gemini CLI", cmd: `gemini mcp add --transport http --header "Authorization: Bearer ${token}" sqiril ${url}` },
  { name: "OpenCode (add to opencode.json)", cmd: JSON.stringify({ mcp: { sqiril: { type: "remote", url, headers: { Authorization: `Bearer ${token}` }, enabled: true } } }, null, 2) },
  { name: "Grok Build", cmd: `agent mcp add --transport http sqiril ${url} -H "Authorization: Bearer ${token}"` },
  { name: "Any other MCP agent", cmd: JSON.stringify({ mcpServers: { sqiril: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2) },
]

function CopyBlock({ name, cmd, token }: { name: string; cmd: string; token: string }) {
  const [done, setDone] = useState(false)
  const shown = cmd.split(token).join("••••••••") // never display the secret; Copy gives the real thing
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">{name}</span>
        <Button variant="ghost" size="sm" onClick={() => { navigator.clipboard.writeText(cmd); setDone(true); setTimeout(() => setDone(false), 1500) }}>
          {done ? <Check /> : <Copy />}{done ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre className="rounded-lg bg-muted p-2.5 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">{shown}</pre>
    </div>
  )
}

const SKILL_TARGETS: { id: Provider; name: string }[] = [
  { id: "claude-code", name: "Claude Code" },
  { id: "codex", name: "Codex" },
  { id: "antigravity", name: "Antigravity" },
  { id: "opencode", name: "OpenCode" },
]

// One click: register the Sqiril MCP server with the chosen agent and add the testing skill.
function InstallCard({ provider, selected, version, installed, onChange }: { provider: Provider; selected: boolean; version: string | null | undefined; installed: boolean; onChange: () => void }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const name = SKILL_TARGETS.find((t) => t.id === provider)?.name ?? provider
  useEffect(() => setMsg(null), [provider])
  const install = async () => {
    setBusy(true); setMsg(null)
    const r = await window.sqiril.mcpInstall(provider)
    setBusy(false)
    onChange()
    setMsg(r.ok ? { ok: true, text: `${installed ? "Updated." : "Done."} ${name} can now use the sqiril browser tools. Restart ${name} if it is already running. Skill saved to ${r.path}` } : { ok: false, text: r.error ?? "Could not install" })
  }
  const disable = async () => {
    setBusy(true); setMsg(null)
    const r = await window.sqiril.mcpRemove(provider)
    setBusy(false); onChange()
    setMsg(r.ok ? { ok: true, text: `Disabled. ${name} can no longer use the browser.` } : { ok: false, text: r.error ?? "Could not disable" })
  }
  return (
    <div className="grid gap-2 rounded-xl border p-3">
      <span className="flex items-center gap-2 text-sm font-medium">{name}
        {selected && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-normal text-primary">Your Sqiril Copilot agent</span>}
        <span className="text-xs font-normal text-muted-foreground">{version === undefined ? "" : version ? `Found ${version}` : "Not found on this computer"}</span>
        {installed && <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-normal text-emerald-500">Installed</span>}
      </span>
      <p className="text-xs text-muted-foreground">
        Lets {name} open pages, click, type, read, take screenshots and run UI tests, for example to test your web product. It adds Sqiril to {name}'s MCP servers and installs the testing skill (<code>sqiril-browser/SKILL.md</code>). {name} then starts Sqiril by itself when it needs a browser, hidden and in a separate <code>dev</code> profile, so your own browsing is never used; ask it to show the window to watch. It closes again when {name} quits.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={install} className={installed ? "bg-amber-500 text-white hover:bg-amber-500/85 dark:bg-amber-500 dark:text-white" : undefined}>{busy ? "Working…" : installed ? `Upgrade for ${name}` : `Install for ${name}`}</Button>
        {installed && <Button variant="outline" size="sm" disabled={busy} onClick={disable}>Disable</Button>}
        <Button variant="ghost" size="sm" onClick={async () => { await navigator.clipboard.writeText(await window.sqiril.skillText()); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
          {copied ? <Check /> : <Copy />}{copied ? "Copied" : "Copy skill text"}
        </Button>
      </div>
      {msg && <p className={cn("text-xs break-all", msg.ok ? "text-muted-foreground" : "text-destructive")}>{msg.text}</p>}
    </div>
  )
}

export function ConnectAgents({ provider }: { provider: Provider }) {
  const [info, setInfo] = useState<ConnectInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const [manual, setManual] = useState(false)

  const [found, setFound] = useState<Record<Provider, string | null> | null>(null)
  useEffect(() => { window.sqiril.detectAgents().then(setFound).catch(() => {}) }, [])
  const [status, setStatus] = useState<Record<Provider, { mcp: boolean; skill: boolean }> | null>(null)
  const loadStatus = () => window.sqiril.mcpStatus().then(setStatus).catch(() => {})
  useEffect(() => { loadStatus() }, [])
  const refresh = () => { window.sqiril.getConnect().then(setInfo) }
  useEffect(() => { refresh() }, [])
  if (!info) return null

  const toggle = async (on: boolean) => {
    setBusy(true); setErr("")
    try { setInfo(await window.sqiril.setConnect(on)) } catch (e) { setErr(String((e as Error).message ?? e)) }
    setBusy(false)
  }

  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">Install the Sqiril Copilot tools into any coding agent you use. Restart the agent afterwards if it is already running.</p>
      {[...(provider === "api" ? [] : [provider]), ...SKILL_TARGETS.map((t) => t.id).filter((id) => id !== provider)].map((id) => <InstallCard key={id} provider={id} selected={id === provider} version={found ? found[id] : undefined} installed={!!status?.[id]?.mcp} onChange={loadStatus} />)}
      <button type="button" className="text-left text-xs text-muted-foreground underline" onClick={() => { setManual((v) => !v); refresh() }}>{manual ? "Hide manual setup" : "Manual setup (other MCP agents)"}</button>
      {manual && (
        <div className="grid gap-3">
          <p className="text-xs text-muted-foreground">Or connect any other MCP agent by hand. The connection is off until you turn it on here:</p>
          <label className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3", info.enabled ? "border-primary bg-primary/5" : "hover:bg-muted")}>
            <input type="checkbox" className="mt-1 accent-[var(--primary)]" checked={info.enabled} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
            <span className="grid gap-0.5">
              <span className="text-sm font-medium">Keep the agent connection on</span>
              <span className="text-xs text-muted-foreground">Works with any agent that supports MCP. Only programs on this computer can connect, and only with the secret below. Turning it off stops every installed agent from reaching the browser.</span>
            </span>
          </label>
          {err && <p className="text-xs text-destructive">{err}</p>}
          {info.enabled && (
            <div className="grid gap-3">
              <p className="text-xs text-muted-foreground">Treat the secret like a password: anyone who has it can browse as you on this computer while this is on. Purchases, sending, posting and deleting still need your approval.</p>
              {SNIPPETS(info.url, info.token).map((s) => <CopyBlock key={s.name} {...s} token={info.token} />)}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
