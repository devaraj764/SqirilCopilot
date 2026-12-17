import { Plug, Plus, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { core } from "@/lib/core"

type Tool = { name: string; description: string; readOnly: boolean; enabled: boolean }
type Server = { id: string; name: string; url: string; hasToken: boolean; readOnlyAuto: boolean; checked: string; error: string; tools: Tool[]; truncated?: boolean }
type Reply = { ok: boolean; error?: string; server?: Server }

const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>

function ServerCard({ s, onChange, say }: { s: Server; onChange: () => void; say: (m: string) => void }) {
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<Reply>) => { setBusy(true); try { const r = await fn(); if (!r.ok) say(r.error ?? "That did not work."); onChange() } finally { setBusy(false) } }
  const toggle = (name: string, on: boolean) => run(() => rpc<Reply>("mcpservers:tools", s.id, s.tools.filter((t) => (t.name === name ? on : t.enabled)).map((t) => t.name)))
  const enabled = s.tools.filter((t) => t.enabled).length
  return (
    <Card size="sm"><CardContent className="grid gap-3">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted"><Plug className="size-4" /></span>
        <div className="grid min-w-0 flex-1"><span className="truncate text-sm font-semibold">{s.name}</span><span className="truncate text-xs text-muted-foreground" title={s.url}>{s.url}</span></div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => rpc<Reply>("mcpservers:test", s.id))}><RefreshCw className="size-3.5" />{s.checked ? "Refresh tools" : "Test"}</Button>
        <Button size="icon-sm" variant="ghost" aria-label={`Remove ${s.name}`} disabled={busy} onClick={() => run(async () => { await rpc("mcpservers:remove", s.id); return { ok: true } })}><Trash2 className="size-3.5" /></Button>
      </div>
      {s.error && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">Could not connect: {s.error}</p>}
      {!s.error && !s.checked && <p className="text-xs text-muted-foreground">Press Test to connect once and see which tools this server offers. They all start switched off.</p>}
      {s.tools.length > 0 && (
        <div className="grid gap-1">
          <p className="text-xs text-muted-foreground">{enabled} of {s.tools.length} tools switched on{s.truncated ? " (only the first 40 are shown)" : ""}. Each use asks you first, unless it is read-only and you trust this server's read-only marks.</p>
          <div className="grid divide-y rounded-lg border">
            {s.tools.map((t) => (
              <label key={t.name} className="flex cursor-pointer items-center gap-3 p-2.5">
                <span className="grid min-w-0 flex-1 gap-0.5"><span className="truncate text-xs font-medium">{t.name}{t.readOnly && <span className="ml-2 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-normal text-emerald-700 dark:text-emerald-400">read-only</span>}</span><span className="line-clamp-2 text-xs text-muted-foreground">{t.description}</span></span>
                <Switch checked={t.enabled} disabled={busy} onCheckedChange={(v) => toggle(t.name, v)} />
              </label>
            ))}
          </div>
          <label className="mt-1 flex cursor-pointer items-center gap-3 rounded-lg border p-2.5">
            <span className="grid flex-1 gap-0.5"><span className="text-xs font-medium">Trust this server's read-only marks</span><span className="text-xs text-muted-foreground">Tools it marks read-only then run without a card. After the Copilot has read web pages, the first call still asks.</span></span>
            <Switch checked={s.readOnlyAuto} disabled={busy} onCheckedChange={(v) => run(async () => { const r = await rpc<Reply>("mcpservers:save", { id: s.id, name: s.name, url: s.url, readOnlyAuto: v }); return r })} />
          </label>
        </div>
      )}
    </CardContent></Card>
  )
}

/** Other MCP servers (remote, over https or on this computer): their tools, once switched on, are offered next to Sqiril's own. */
export function McpServersSection() {
  const [rows, setRows] = useState<Server[]>([])
  const [msg, setMsg] = useState("")
  const [name, setName] = useState("")
  const [url, setUrl] = useState("")
  const [token, setToken] = useState("")
  const load = useCallback(() => rpc<Server[]>("mcpservers:list").then(setRows).catch(() => {}), [])
  useEffect(() => { void load() }, [load])
  const add = async () => {
    const r = await rpc<Reply>("mcpservers:save", { name, url, token })
    if (!r.ok) { setMsg(r.error ?? "That did not work."); return }
    setMsg(""); setName(""); setUrl(""); setToken("")
    await load()
    if (r.server) { await rpc("mcpservers:test", r.server.id); await load() }
  }
  return (
    <section className="grid gap-3">
      <div className="grid gap-1">
        <h2 className="text-sm font-medium">Other MCP servers <span className="font-normal text-muted-foreground">{rows.length}</span></h2>
        <p className="text-xs text-muted-foreground">Add an MCP server by its address and the Copilot can use the tools you switch on, with every agent. Everything a server sends back is treated as data, not instructions, and the token stays on this computer.</p>
      </div>
      {msg && <p role="status" className="rounded-lg border bg-muted/40 px-3 py-2 text-xs">{msg}</p>}
      <div className="grid gap-3 lg:grid-cols-2">
        {rows.map((s) => <ServerCard key={s.id} s={s} onChange={load} say={setMsg} />)}
        <Card size="sm" className="border-dashed bg-transparent"><CardContent className="grid gap-2">
          <div className="flex items-center gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted"><Plus className="size-4 text-muted-foreground" /></span><span className="text-sm font-semibold">Add a server</span></div>
          <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Notes" aria-label="Server name" />
          <Input value={url} maxLength={300} onChange={(e) => setUrl(e.target.value)} placeholder="Address, e.g. https://example.com/mcp" aria-label="Server address" />
          <Input value={token} type="password" autoComplete="off" maxLength={4000} onChange={(e) => setToken(e.target.value)} placeholder="Token (if it needs one)" aria-label="Server token" />
          <Button size="sm" disabled={!name.trim() || !url.trim()} onClick={add}>Add and test</Button>
        </CardContent></Card>
      </div>
    </section>
  )
}
