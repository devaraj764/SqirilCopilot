import { BookOpen, ExternalLink, KeyRound, Plus, Search, Trash2, Zap } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { PageShell } from "@/components/page-shell"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import type { Connector } from "@/env"
import { BRAND_COLORS, faviconUrl, siteOf } from "@/lib/brand-icons"
import { McpServersSection } from "@/components/mcp-servers-section"

/** The service's favicon, loaded from the web by its site; a coloured letter if that fails; a key for custom APIs. */
function Logo({ c }: { c: Connector }) {
  const [failed, setFailed] = useState(false)
  const site = c.custom ? "" : siteOf(c.keyUrl)
  if (site && !failed) return <span className="grid size-11 shrink-0 place-items-center rounded-xl border bg-white"><img src={faviconUrl(site)} alt="" className="size-6" onError={() => setFailed(true)} /></span>
  const color = BRAND_COLORS[c.id]
  if (!c.custom) return <span className="grid size-11 shrink-0 place-items-center rounded-xl text-sm font-semibold text-white" style={{ background: `#${color ?? "64748B"}` }} aria-label={c.name}>{c.name[0]}</span>
  return <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-muted"><KeyRound className="size-4" /></span>
}

const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return Number.isNaN(m) ? "" : m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago` }

function State({ c }: { c: Connector }) {
  const [dot, text] = !c.connected ? ["bg-muted-foreground/40", "Not connected"]
    : c.status === "rejected" ? ["bg-destructive", "Key rejected"]
    : c.status === "error" ? ["bg-amber-500", "Test failed"]
    : ["bg-emerald-500", c.status === "working" ? "Working" : "Connected"]
  return <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><span className={`size-1.5 rounded-full ${dot}`} />{text}</span>
}

/** What to tell the user after Connect: the side panel only opens by itself when Chrome allows it. */
function started(r: { ok: boolean; error?: string; status?: string }, name: string) {
  if (!r.ok) return r.error ?? "Could not start."
  if (r.status === "offline") return "Chrome is not connected to Sqiril. Open Chrome with the Sqiril extension on, then press Connect again."
  if (r.status === "badge") return `Chrome would not open the side panel by itself. Click the Sqiril icon in Chrome's toolbar (it shows a 1) and the Copilot will walk you through ${name}.`
  return `The Copilot is walking you through ${name} in Chrome's side panel.`
}

function Row({ c, onChange, say }: { c: Connector; onChange: () => void; say: (m: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [guide, setGuide] = useState<string | null>(null)
  const view = () => { setOpen(true); if (guide === null) window.sqiril.connectorsGuide(c.id).then(setGuide).catch(() => setGuide("")) }
  const connect = async () => {
    setOpen(false)
    const r = await window.sqiril.connectorsConnect(c.id)
    say(started(r, c.name))
  }
  const [key, setKey] = useState("")
  const saveKey = async () => { setBusy(true); const r = await window.sqiril.connectorsSaveKey(c.id, key); setBusy(false); setKey(""); setOpen(false); say(`${c.name}: ${r.note}`); onChange() }
  const test = async () => { setBusy(true); const r = await window.sqiril.connectorsTest(c.id); setBusy(false); say(`${c.name}: ${r.note}`); onChange() }
  const drop = async () => { if (!confirm(`Remove the saved ${c.name} key from this computer? Flows that use it will stop working until you connect again.`)) return; await window.sqiril.connectorsRemove(c.id); onChange() }
  return (
    <Card size="sm" className="h-full transition-shadow hover:shadow-md"><CardContent className="flex h-full flex-col gap-3">
      <div className="flex items-center gap-3">
        <Logo c={c} />
        <div className="grid min-w-0 flex-1">
          <span className="truncate text-sm font-semibold">{c.name}</span>
          <State c={c} />
        </div>
      </div>
      <p className="line-clamp-2 flex-1 text-xs leading-relaxed text-muted-foreground">{c.about}{c.connected && c.used ? ` · used ${ago(c.used)}` : ""}{c.via === "env" ? " · key from environment" : ""}</p>
      <div className="flex items-center gap-2">
        {c.connected ? (
          <>
            <Button size="sm" variant="outline" disabled={busy} onClick={test}><Zap />Test</Button>
            <Button size="sm" variant="ghost" onClick={connect}>Replace key</Button>
            <Button size="icon-sm" variant="ghost" aria-label={`${c.name} guide`} onClick={view}><BookOpen /></Button>
            {c.via === "file" && <Button size="icon-sm" variant="ghost" className="ml-auto text-muted-foreground hover:text-destructive" aria-label={`Remove ${c.name}`} onClick={drop}><Trash2 /></Button>}
          </>
        ) : <><Button size="sm" className="flex-1" onClick={connect}>Connect</Button><Button size="sm" variant="outline" onClick={view}><BookOpen />View guide</Button></>}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <div className="flex items-center gap-3"><Logo c={c} /><div className="grid"><DialogTitle>{c.name} guide</DialogTitle><DialogDescription>{c.about}</DialogDescription></div></div>
          </DialogHeader>
          <ol className="grid gap-2 text-sm">
            {["The Copilot opens in Chrome's side panel and asks what you want to do.", c.keyUrl ? "It opens the key page for you and does the clicking. If you need to sign in, it brings that tab forward." : "It finds out how the service signs in and where to get a key.", "You paste the key into a private box. It never reaches the AI, the chat or a recording."].map((t, i) => (
              <li key={i} className="flex gap-2.5"><span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-medium text-primary">{i + 1}</span><span className="text-muted-foreground">{t}</span></li>
            ))}
          </ol>
          {c.keyUrl && <a href={c.keyUrl} target="_blank" rel="noreferrer" className="inline-flex w-fit items-center gap-1 text-xs text-primary hover:underline"><ExternalLink className="size-3" />{new URL(c.keyUrl).host} key page</a>}
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border bg-muted/40 p-3 text-xs leading-relaxed">{guide === null ? "Loading…" : guide || "No guide for this service."}</pre>
          {!c.custom && (
            <form className="grid gap-1.5 rounded-lg border bg-muted/30 p-3" onSubmit={(e) => { e.preventDefault(); if (key.trim()) void saveKey() }}>
              <label htmlFor={`key-${c.id}`} className="text-xs font-medium">Already have a key? Paste it here. It is saved on this computer and tested right away.</label>
              <div className="flex gap-2">
                <Input id={`key-${c.id}`} type="password" autoComplete="off" spellCheck={false} placeholder={c.keyName ? `Paste ${c.keyName}` : "Paste the key"} value={key} onChange={(e) => setKey(e.target.value)} />
                <Button type="submit" disabled={busy || !key.trim()}>Save and test</Button>
              </div>
            </form>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Close</Button>
            <Button onClick={connect}>{c.connected ? "Replace key" : "Connect"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </CardContent></Card>
  )
}

/** Connect services by their API, so tasks can run without the website (and without a browser: unattended or cloud runs). */
export function ConnectorsPage() {
  const [rows, setRows] = useState<Connector[]>([])
  const [msg, setMsg] = useState("")
  const [name, setName] = useState("")
  const [host, setHost] = useState("")
  const load = useCallback(() => window.sqiril.connectorsList().then(setRows).catch(() => {}), [])
  useEffect(() => { void load() }, [load])
  const addCustom = async () => { const r = await window.sqiril.connectorsConnectCustom(name, host); setMsg(started(r, name)); if (r.ok) { setName(""); setHost("") } }
  const [q, setQ] = useState("")
  const needle = q.trim().toLowerCase()
  const shown = needle ? rows.filter((r) => `${r.name} ${r.id} ${r.hosts.join(" ")} ${r.about ?? ""}`.toLowerCase().includes(needle)) : rows
  const on = shown.filter((r) => r.connected), off = shown.filter((r) => !r.connected)
  const grid = "grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"
  return (
    <PageShell full icon={KeyRound} title="Connectors" description="Connect a service through its API. The Copilot walks you through getting a key, keeps it on this computer, and uses it instead of the website.">
      {msg && <p role="status" className="rounded-lg border bg-muted/40 px-3 py-2 text-xs">{msg}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search services" aria-label="Search connectors" className="pl-8" />
        </div>
        <span className="text-xs text-muted-foreground">{rows.filter((r) => r.connected).length} connected · {rows.length} available</span>
      </div>
      {on.length > 0 && <section className="grid gap-3"><h2 className="text-sm font-medium">Connected <span className="font-normal text-muted-foreground">{on.length}</span></h2><div className={grid}>{on.map((c) => <Row key={c.id} c={c} onChange={load} say={setMsg} />)}</div></section>}
      <section className="grid gap-3"><h2 className="text-sm font-medium">Available <span className="font-normal text-muted-foreground">{off.length}</span></h2>
        <div className={grid}>
          {off.map((c) => <Row key={c.id} c={c} onChange={load} say={setMsg} />)}
          {(!needle || !off.length) && (
            <Card size="sm" className="h-full border-dashed bg-transparent"><CardContent className="flex h-full flex-col gap-3">
              <div className="flex items-center gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-muted"><Plus className="size-5 text-muted-foreground" /></span>
                <div className="grid min-w-0"><span className="text-sm font-semibold">Another service</span><span className="text-xs text-muted-foreground">Any service with an API</span></div>
              </div>
              <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Mailgun" aria-label="Service name" />
              <Input value={host} maxLength={100} onChange={(e) => setHost(e.target.value)} placeholder="API host, e.g. api.mailgun.net" aria-label="API host" />
              <Button size="sm" disabled={!name.trim() || !host.trim()} onClick={addCustom}>Connect</Button>
            </CardContent></Card>
          )}
        </div>
        {needle && !off.length && !on.length && <p className="text-xs text-muted-foreground">No service matches “{q}”. Add it with the card above.</p>}
      </section>
      <McpServersSection />
      <section className="grid gap-3">
        <h2 className="text-sm font-medium">How your keys are handled</h2>
        <div className="grid gap-3 md:grid-cols-3">
          {[
            ["Stored only here", "The key goes into a file only your user can read (connectors.json in your Sqiril folder). It never reaches the AI, the chat history, the activity log or a recording."],
            ["Sent only to its service", "A key goes only to that service's own host, over https, and never follows a redirect. Anything that changes something asks you first. Reads run straight away, except after the task has read web pages."],
            ["Cloud or unattended runs", "Set SQIRIL_CONNECTOR_<ID> (for example SQIRIL_CONNECTOR_GITHUB) in the environment instead. It wins over the file and nothing is written to disk."],
          ].map(([t, d]) => <div key={t} className="rounded-xl border bg-muted/30 p-4"><h3 className="mb-1 text-sm font-medium">{t}</h3><p className="text-xs leading-relaxed text-muted-foreground">{d}</p></div>)}
        </div>
      </section>
    </PageShell>
  )
}
