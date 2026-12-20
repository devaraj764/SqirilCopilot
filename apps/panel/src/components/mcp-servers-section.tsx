import { Blocks, CircleCheck, Download, FolderOpen, Loader2, Plug, Plus, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { PageShell } from "@/components/page-shell"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { CatalogSection } from "@/components/catalog-section"
import { FolderChooser } from "@/components/folder-chooser"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { ToolPermissions } from "@/components/tool-permissions"
import { core } from "@/lib/core"

type Tool = { name: string; description: string; readOnly: boolean; enabled: boolean; access?: "always" | "ask" | "" }
type Server = { id: string; name: string; kind: "remote" | "local"; url: string; command: string; envNames: string[]; hasToken: boolean; signedIn: boolean; needsSignIn: boolean; hasClientId: boolean; readOnlyAuto: boolean; checked: string; error: string; tools: Tool[]; truncated?: boolean }
type Reply = { ok: boolean; error?: string; server?: Server }
type Found = { key: string; source: string; name: string; kind: "local" | "remote" | ""; summary: string; envNames: string[]; ok: boolean; reason: string }
type ImportResult = { key: string; ok: boolean; error?: string; server?: Server }

/** "npx -y @scope/pkg --flag "a b"" -> ["npx", "-y", "@scope/pkg", "--flag", "a b"]: spaces split, quotes group, no other magic. */
function splitLine(line: string): string[] {
  const out: string[] = []
  let cur = "", q = "", had = false
  for (const ch of line) {
    if (q) { if (ch === q) q = ""; else cur += ch }
    else if (ch === '"' || ch === "'") { q = ch; had = true }
    else if (/\s/.test(ch)) { if (cur || had) { out.push(cur); cur = ""; had = false } }
    else cur += ch
  }
  if (cur || had) out.push(cur)
  return out
}
/** KEY=value lines -> { KEY: "value" } */
function parseEnv(text: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const l of text.split(/\r?\n/)) { const i = l.indexOf("="); if (i > 0) env[l.slice(0, i).trim()] = l.slice(i + 1) }
  return env
}

const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Servers already set up in Claude Code or Claude Desktop: pick which to copy. The screen never sees a token or a variable value. */
function ImportPanel({ onDone, say }: { onDone: () => void; say: (m: string) => void }) {
  const [found, setFound] = useState<Found[] | null>(null)
  const [pick, setPick] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const scan = async () => {
    const r = await rpc<{ ok: boolean; error?: string; found?: Found[] }>("mcpservers:scan")
    if (!r.ok) { say(r.error ?? "Could not read those files."); return }
    setFound(r.found ?? []); setPick(new Set())
  }
  const toggle = (k: string) => setPick((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const run = async () => {
    const chosen = (found ?? []).filter((f) => pick.has(f.key))
    const programs = chosen.filter((f) => f.kind === "local")
    if (programs.length && !window.confirm(`Sqiril will run ${programs.length === 1 ? "this program" : "these programs"} on your computer, with your permissions, when the Copilot uses ${programs.length === 1 ? "it" : "them"}, and starts ${programs.length === 1 ? "it" : "each"} once now to list its tools:\n\n${programs.map((f) => `${f.name}: ${f.summary}`).join("\n")}\n\nOnly import programs you trust.`)) return
    setBusy(true)
    try {
      const r = await rpc<{ ok: boolean; error?: string; results?: ImportResult[] }>("mcpservers:import", [...pick])
      const bad = (r.results ?? []).filter((x) => !x.ok)
      say(r.ok ? `Imported ${(r.results ?? []).length - bad.length} of ${(r.results ?? []).length}. Their tools are all switched off until you turn them on.${bad.length ? ` Not imported: ${bad.map((x) => `${x.key.split(":").slice(1).join(":")} (${x.error})`).join("; ")}` : ""}` : r.error ?? "That did not work.")
      setFound(null); onDone()
    } finally { setBusy(false) }
  }
  if (!found) return <Button size="sm" variant="outline" onClick={scan}><Download className="size-3.5" />Import from Claude Code or Claude Desktop</Button>
  return (
    <Card size="sm" className="w-full basis-full"><CardContent className="grid gap-3">
      <div className="grid gap-1">
        <span className="text-sm font-semibold">Found in your Claude Code and Claude Desktop setup</span>
        <span className="text-xs text-muted-foreground">Only the server list is read, and nothing in those files is changed. Tokens and variable values are copied straight into Sqiril's private file and never shown here. Servers added through claude.ai itself (Gmail, Notion, Slack and so on) are not in these files and need a login Sqiril cannot use yet.</span>
      </div>
      {found.length === 0 && <p className="text-xs text-muted-foreground">No MCP servers found in those files.</p>}
      <div className="grid divide-y rounded-lg border">
        {found.map((f) => (
          <label key={f.key} className={`flex items-start gap-3 p-2.5 ${f.ok ? "cursor-pointer" : "opacity-60"}`}>
            <input type="checkbox" className="mt-1" disabled={!f.ok || busy} checked={pick.has(f.key)} onChange={() => toggle(f.key)} aria-label={`Import ${f.name}`} />
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-xs font-medium">{f.name} <span className="font-normal text-muted-foreground">· {f.source}{f.kind ? ` · ${f.kind === "local" ? "program on this computer" : "web address"}` : ""}</span></span>
              {f.summary && <span className="truncate font-mono text-[11px] text-muted-foreground" title={f.summary}>{f.summary}</span>}
              {f.envNames.length > 0 && <span className="text-[11px] text-muted-foreground">Variables: {f.envNames.join(", ")}</span>}
              {f.reason && <span className="text-[11px] text-amber-600 dark:text-amber-400">Cannot import: {f.reason}</span>}
            </span>
          </label>
        ))}
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={!pick.size || busy} onClick={run}>{busy ? "Importing…" : `Import ${pick.size || ""} selected`.replace("  ", " ")}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setFound(null)}>Cancel</Button>
      </div>
    </CardContent></Card>
  )
}

function ServerCard({ s, onChange, say }: { s: Server; onChange: () => void; say: (m: string) => void }) {
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<Reply>) => { setBusy(true); try { const r = await fn(); if (!r.ok) say(r.error ?? "That did not work."); onChange() } finally { setBusy(false) } }
  const toggle = (name: string, on: boolean) => run(() => rpc<Reply>("mcpservers:tools", s.id, s.tools.filter((t) => (t.name === name ? on : t.enabled)).map((t) => t.name)))
  const enabled = s.tools.filter((t) => t.enabled).length
  const [waiting, setWaiting] = useState(false)
  const remote = s.kind === "remote" && !s.hasToken
  // Opens the server's login page in the user's own browser; the core finishes the sign-in when the browser comes back, and we watch for it.
  const signIn = async () => {
    setBusy(true)
    // The tab must be opened now, while the click still counts: a browser refuses a tab opened after we have waited for the server.
    const tab = window.open("about:blank", "_blank")
    if (tab) tab.opener = null
    try {
      const r = await rpc<{ ok: boolean; error?: string; url?: string; signedIn?: boolean }>("mcpservers:signin", s.id)
      if (!r.ok) { tab?.close(); say(r.error ?? "Could not start the sign-in."); return }
      if (r.url) {
        if (tab) tab.location.href = r.url
        else { say("Your browser blocked the sign-in tab. Allow pop-ups for this page and press Sign in again."); return }
        setWaiting(true)
        for (let i = 0; i < 90; i++) { await sleep(2000); const rows = await rpc<Server[]>("mcpservers:list"); if (rows.find((x) => x.id === s.id)?.signedIn) break }
        setWaiting(false)
      } else { tab?.close(); await rpc("mcpservers:test", s.id) }
      onChange()
    } finally { setBusy(false); setWaiting(false) }
  }
  return (
    <Card size="sm"><CardContent className="grid gap-3">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted"><Plug className="size-4" /></span>
        <div className="grid min-w-0 flex-1"><span className="truncate text-sm font-semibold">{s.name}</span><span className="truncate text-xs text-muted-foreground" title={s.kind === "local" ? s.command : s.url}>{s.kind === "local" ? `Runs on this computer: ${s.command}` : s.url}</span>{remote && s.signedIn && <span className="text-[11px] text-emerald-600 dark:text-emerald-400">Signed in</span>}{s.kind === "local" && s.envNames.length > 0 && <span className="truncate text-[11px] text-muted-foreground">Variables: {s.envNames.join(", ")}</span>}</div>
        {remote && !s.signedIn && s.needsSignIn && <Button size="sm" disabled={busy} onClick={signIn}>{waiting ? "Waiting for you…" : "Sign in"}</Button>}
        {remote && s.signedIn && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => rpc<Reply>("mcpservers:signout", s.id))}>Sign out</Button>}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => rpc<Reply>("mcpservers:test", s.id))}><RefreshCw className="size-3.5" />{s.checked ? "Refresh tools" : "Test"}</Button>
        <Button size="icon-sm" variant="ghost" aria-label={`Remove ${s.name}`} disabled={busy} onClick={() => run(async () => { await rpc("mcpservers:remove", s.id); return { ok: true } })}><Trash2 className="size-3.5" /></Button>
      </div>
      {waiting && <p role="status" className="rounded-md bg-muted px-3 py-2 text-xs">Finish signing in in the tab that just opened. This card updates by itself.</p>}
      {s.error && (s.needsSignIn ? <p role="status" className="rounded-md bg-muted px-3 py-2 text-xs">{s.error}</p> : <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">Could not connect: {s.error}</p>)}
      {!s.error && !s.checked && <p className="text-xs text-muted-foreground">Press Test to connect once and see which tools this server offers. They all start switched off.</p>}
      {s.tools.length > 0 && (
        <div className="grid gap-1">
          <p className="text-xs text-muted-foreground">{enabled} of {s.tools.length} tools switched on{s.truncated ? " (only the first 40 are shown)" : ""}. For the ones you switch on, choose below whether the Copilot may use them without asking.</p>
          <div className="grid divide-y rounded-lg border">
            {s.tools.map((t) => (
              <label key={t.name} className="flex cursor-pointer items-center gap-3 p-2.5">
                <span className="grid min-w-0 flex-1 gap-0.5"><span className="truncate text-xs font-medium">{t.name}{t.readOnly && <span className="ml-2 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-normal text-emerald-700 dark:text-emerald-400">read-only</span>}</span><span className="line-clamp-2 text-xs text-muted-foreground">{t.description}</span></span>
                <Switch checked={t.enabled} disabled={busy} onCheckedChange={(v) => toggle(t.name, v)} />
              </label>
            ))}
          </div>
          {enabled > 0 && <>
            <p className="mt-2 text-xs font-medium">When the Copilot may use them</p>
            <ToolPermissions label={`When the Copilot may use the tools of ${s.name}`} busy={busy}
              tools={s.tools.filter((t) => t.enabled).map((t) => ({ name: t.name, label: t.name, kind: t.readOnly ? "reads" : "unknown", access: t.access || (t.readOnly && s.readOnlyAuto ? "always" : "ask") }))}
              onChange={(c) => run(() => rpc<Reply>("mcpservers:access", s.id, c))} />
          </>}
          <label className="mt-1 flex cursor-pointer items-center gap-3 rounded-lg border p-2.5">
            <span className="grid flex-1 gap-0.5"><span className="text-xs font-medium">Trust this server's read-only marks</span><span className="text-xs text-muted-foreground">Tools it marks read-only then run without a card. After the Copilot has read web pages, the first call still asks.</span></span>
            <Switch checked={s.readOnlyAuto} disabled={busy} onCheckedChange={(v) => run(async () => { const r = await rpc<Reply>("mcpservers:save", { id: s.id, name: s.name, readOnlyAuto: v }); return r })} />
          </label>
        </div>
      )}
    </CardContent></Card>
  )
}

/** Other MCP servers (remote, over https or on this computer): their tools, once switched on, are offered next to Sqiril's own. */
type Pack = { id: string; name: string; description: string; version: string; installed: boolean; tooOld?: boolean; folders?: string[]; toolsOnly?: boolean }
/** A folder as the person knows it: Sqiril's own two are named for what they hold, the rest by their path. */
const niceFolder = (f: string) => (/[\\/]my-files$/.test(f) ? "My files" : /[\\/]made-files$/.test(f) ? "the files the Copilot made" : f)
type PackReply = { ok: boolean; error?: string; apps?: Pack[]; preview?: { name: string; defaultFolders: string[]; needsFolders: boolean } }

/** Tool packs from the Sqiril site (the apps it flags as tools only, with no screen; File tools to start): one click installs one, in the folders behind the Files page and your Documents and Downloads to start.
 *  Once installed, its folders and removal are here too; the Apps page leaves tool packs out. */
function Recommended({ say }: { say: (m: string) => void }) {
  const [packs, setPacks] = useState<Pack[] | null>(null)
  const [offline, setOffline] = useState(false)
  const [busy, setBusy] = useState("")
  const [editing, setEditing] = useState("")
  const load = useCallback(async (fresh = false) => {
    const [mine, site] = await Promise.all([rpc<Pack[]>("apps:list").catch(() => [] as Pack[]), rpc<PackReply>("apps:registry", fresh).catch(() => ({ ok: false }) as PackReply)])
    setOffline(!site.ok)
    // What the site lists, plus an installed one the site no longer lists (or cannot be reached for), so it can always be managed.
    const byId = new Map<string, Pack>()
    for (const a of site.apps ?? []) if (a.toolsOnly) byId.set(a.id, a)
    for (const m of mine) if (m.installed && (m.toolsOnly || byId.get(m.id)?.toolsOnly)) byId.set(m.id, { ...byId.get(m.id), ...m, installed: true })
    setPacks([...byId.values()])
  }, [])
  useEffect(() => { void load() }, [load])
  const install = async (a: Pack) => {
    setBusy(a.id)
    try {
      const pv = await rpc<PackReply>("apps:preview", { registry: a.id })
      if (!pv.ok || !pv.preview) { say(pv.error ?? "Could not read this tool pack."); return }
      const folders = pv.preview.needsFolders ? pv.preview.defaultFolders : []
      if (pv.preview.needsFolders && !folders.length) { say("No folder was found to give it. Install it from the Apps page's From a folder."); return }
      // It can open and change files, so say where before it is switched on.
      if (!window.confirm(`Install ${pv.preview.name}?\n\nThe Copilot will be able to open and change files in ${folders.length ? folders.map(niceFolder).join(", ") : "no folders"}.\nDeleted files go to a "Deleted by Sqiril" folder. You can change the folders after it is installed.`)) return
      const r = await rpc<PackReply>("apps:install", { registry: a.id }, folders)
      say(r.ok ? `${pv.preview.name} is installed and switched on.` : r.error ?? "That did not work.")
      await load()
    } finally { setBusy("") }
  }
  const saveFolders = async (a: Pack, next: string[]) => {
    if (!next.length) { say("Keep at least one folder, or remove it."); return }
    setBusy(a.id)
    try { const r = await rpc<PackReply>("apps:folders", a.id, next); say(r.ok ? "Folders saved." : r.error ?? "That did not work."); await load() } finally { setBusy("") }
  }
  const remove = async (a: Pack) => {
    if (!window.confirm(`Remove ${a.name}? Files it made stay in your folders.`)) return
    setBusy(a.id)
    try { await rpc("apps:remove", a.id); say(`${a.name} was removed.`); setEditing(""); await load() } finally { setBusy("") }
  }
  if (packs === null) return null
  if (!packs.length) return offline ? <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">The Sqiril site is offline, so recommended tool packs can't be listed. Servers you added by hand work as usual.</p> : null
  return (
    <div className="grid gap-2">
      <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Recommended</h2>
      {packs.map((a) => (
        <Card key={a.id} size="sm"><CardContent className="grid gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><FolderOpen className="size-4" /></span>
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-sm font-medium">{a.name} <span className="font-normal text-muted-foreground">v{a.version}</span></span>
              <span className="text-xs text-muted-foreground">{a.description}</span>
            </div>
            {a.installed ? (
              <div className="flex items-center gap-2">
                <span className="flex items-center gap-1.5 text-xs text-emerald-600"><CircleCheck className="size-4" />Installed</span>
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setEditing(editing === a.id ? "" : a.id)}>Folders</Button>
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void remove(a)}><Trash2 />Remove</Button>
              </div>
            ) : <Button size="sm" disabled={!!busy || a.tooOld} onClick={() => void install(a)}>{busy === a.id ? <Loader2 className="animate-spin" /> : <Download />}{a.tooOld ? "Needs a newer Sqiril" : "Install"}</Button>}
          </div>
          {a.installed && editing === a.id && (
            <div className="grid gap-1.5 border-t pt-3">
              <span className="text-xs font-medium">Folders it may use</span>
              <span className="text-[11px] text-muted-foreground">It can only open files inside these folders. Changes save as you make them.</span>
              <FolderChooser value={a.folders ?? []} onChange={(n) => void saveFolders(a, n)} disabled={!!busy} />
            </div>
          )}
        </CardContent></Card>
      ))}
    </div>
  )
}

function McpServersSection({ addOpen, setAddOpen }: { addOpen: boolean; setAddOpen: (o: boolean) => void }) {
  const [rows, setRows] = useState<Server[]>([])
  const [msg, setMsg] = useState("")
  const [name, setName] = useState("")
  const [url, setUrl] = useState("")
  const [token, setToken] = useState("")
  const [local, setLocal] = useState(false)
  const [clientId, setClientId] = useState("")
  const [clientSecret, setClientSecret] = useState("")
  const [line, setLine] = useState("")
  const [envText, setEnvText] = useState("")
  const load = useCallback(() => rpc<Server[]>("mcpservers:list").then(setRows).catch(() => {}), [])
  useEffect(() => { void load() }, [load])
  const add = async () => {
    let payload: Record<string, unknown>
    if (local) {
      const [command, ...args] = splitLine(line)
      if (!command) { setMsg("Type the command to run, like npx -y @scope/some-mcp-server."); return }
      // Starting a program is the one thing here that runs code on this computer, so say so and ask first.
      if (!window.confirm(`Sqiril will run this program on your computer, with your permissions, whenever the Copilot uses "${name}":\n\n${[command, ...args].join(" ")}\n\nOnly add programs you trust.`)) return
      payload = { name, command, args, env: parseEnv(envText) }
    } else payload = { name, url, token, ...(clientId.trim() ? { clientId, clientSecret } : {}) }
    const r = await rpc<Reply>("mcpservers:save", payload)
    if (!r.ok) { setMsg(r.error ?? "That did not work."); return }
    setMsg(""); setName(""); setUrl(""); setToken(""); setLine(""); setEnvText(""); setClientId(""); setClientSecret(""); setAddOpen(false)
    await load()
    if (r.server) { await rpc("mcpservers:test", r.server.id); await load() }
  }
  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-xs text-muted-foreground">Add an MCP server, by its web address or as a program on this computer, and the Copilot can use the tools you switch on, with every agent. Everything a server sends back is treated as data, not instructions, and tokens stay on this computer. {rows.length} added.</p>
        <ImportPanel onDone={load} say={setMsg} />
      </div>
      {msg && <p role="status" className="rounded-lg border bg-muted/40 px-3 py-2 text-xs">{msg}</p>}
      <Recommended say={setMsg} />
      <CatalogSection kind="plugin" q="" grid="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" say={setMsg} onAdded={load} />
      <div className="grid gap-3 lg:grid-cols-2">
        {rows.map((s) => <ServerCard key={s.id} s={s} onChange={load} say={setMsg} />)}
      </div>
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add a server</DialogTitle>
            <DialogDescription>Connect the Copilot to an MCP server by its web address, or run one as a program on this computer. It is added with every tool off.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Notes" aria-label="Server name" />
            <div role="group" aria-label="Kind of server" className="flex gap-1 rounded-lg bg-muted p-0.5 text-xs">
              {([[false, "Web address"], [true, "Program on this computer"]] as const).map(([v, label]) => (
                <button key={label} type="button" aria-pressed={local === v} onClick={() => setLocal(v)} className={`flex-1 rounded-md px-2 py-1 ${local === v ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}>{label}</button>
              ))}
            </div>
            {local ? (
              <>
                <Input value={line} maxLength={800} onChange={(e) => setLine(e.target.value)} placeholder="Command, e.g. npx -y @scope/some-mcp-server" aria-label="Command to run" className="font-mono" />
                <textarea value={envText} onChange={(e) => setEnvText(e.target.value)} rows={2} placeholder={"Variables it needs, one per line:\nAPI_KEY=..."} aria-label="Environment variables" className="w-full rounded-md border border-input bg-input/20 px-2 py-1 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/30" />
                <p className="text-[11px] text-muted-foreground">It runs as you, started when the Copilot first uses it and stopped after a quiet spell. It gets only your basic environment plus the variables above. Put keys in variables, not in the command.</p>
              </>
            ) : (
              <>
                <Input value={url} maxLength={300} onChange={(e) => setUrl(e.target.value)} placeholder="Address, e.g. https://example.com/mcp" aria-label="Server address" />
                <Input value={token} type="password" autoComplete="off" maxLength={4000} onChange={(e) => setToken(e.target.value)} placeholder="Token (leave empty to sign in instead)" aria-label="Server token" />
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted-foreground">Advanced: sign in with my own app</summary>
                  <div className="mt-2 grid gap-2">
                    <p className="text-[11px] text-muted-foreground">Only for a server that does not let Sqiril register itself. Create an app at that service, give it the redirect address {location.protocol === "http:" ? `${location.origin}/oauth/callback` : "http://127.0.0.1:17871/oauth/callback"}, and paste its client ID (and secret, if it has one) here.</p>
                    <Input value={clientId} maxLength={500} onChange={(e) => setClientId(e.target.value)} placeholder="Client ID" aria-label="Client ID" />
                    <Input value={clientSecret} type="password" autoComplete="off" maxLength={2000} onChange={(e) => setClientSecret(e.target.value)} placeholder="Client secret (if it has one)" aria-label="Client secret" />
                  </div>
                </details>
              </>
            )}
          </div>
          {msg && <p role="status" className="rounded-lg border bg-muted/40 px-3 py-2 text-xs">{msg}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button disabled={!name.trim() || !(local ? line.trim() : url.trim())} onClick={add}>Add and test</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}

/** The MCP servers page: servers Sqiril itself connects to, so the Copilot can use their tools. (Letting coding agents use Sqiril is the Coding agents page.) */
export function McpServersPage() {
  const [addOpen, setAddOpen] = useState(false)
  return (
    <PageShell wide icon={Blocks} title="MCP servers" description="Give the Copilot tools from other MCP servers: a web address, or a program on this computer. You switch on each tool, and risky ones ask you first."
      actions={<Button onClick={() => setAddOpen(true)}><Plus className="size-4" />Add server</Button>}>
      <McpServersSection addOpen={addOpen} setAddOpen={setAddOpen} />
    </PageShell>
  )
}
