import { LayoutGrid, Trash2 } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { PageShell } from "@/components/page-shell"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { core } from "@/lib/core"

type AppTool = { name: string; does: string; changes: boolean; enabled?: boolean }
type Details = { about: string; author: string; homepage: string; license: string; icon: string }
type AppRow = Details & { id: string; name: string; version: string; description: string; needsFolders: boolean; source: string; installed: boolean; installedVersion: string; updateAvailable: boolean; on: boolean; folders: string[]; error: string; tools: AppTool[] }
type Preview = Details & { id: string; name: string; version: string; description: string; source: string; needsFolders: boolean; defaultFolders: string[]; tools: AppTool[]; warning: string }
type Src = { id: string } | { folder: string } | { registry: string }
type ListApp = Details & { id: string; name: string; version: string; description: string; installed: boolean; installedVersion: string; installedFrom: string; updateAvailable: boolean; tooOld: boolean; minSqirilVersion: string }
type Reply = { ok: boolean; error?: string; app?: AppRow; notes?: string[] }

const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>
const lines = (t: string) => t.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)

/** The app's picture, or a plain tile when it has none. The picture is a data address checked by the core, shown as an image, so it cannot run anything. */
function AppIcon({ src, className = "size-9" }: { src: string; className?: string }) {
  return src
    ? <img src={src} alt="" className={`${className} shrink-0 rounded-lg`} />
    : <span className={`grid ${className} shrink-0 place-items-center rounded-lg bg-muted`}><LayoutGrid className="size-4" /></span>
}
/** "Sqiril · MIT license · homepage": what is known about who made the app. */
function Meta({ d }: { d: Details }) {
  const bits = [d.author, d.license && `${d.license} license`].filter(Boolean)
  if (!bits.length && !d.homepage) return null
  return <span className="text-[11px] text-muted-foreground">{bits.join(" · ")}{d.homepage && <>{bits.length ? " · " : ""}<a href={d.homepage} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">homepage</a></>}</span>
}

/** What an app can do, in plain words: each tool, and whether it changes anything. */
function ToolList({ tools }: { tools: AppTool[] }) {
  return (
    <ul className="grid divide-y rounded-lg border" aria-label="What this app can do">
      {tools.map((t) => (
        <li key={t.name} className="flex items-center gap-3 p-2.5 text-xs">
          <span className="min-w-0 flex-1">{t.does}</span>
          {t.changes
            ? <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-700 dark:text-amber-400">changes files: asks you first</span>
            : <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-400">only reads</span>}
        </li>
      ))}
    </ul>
  )
}

/** The screen before anything is installed: what the app does, which folders it may use, and a warning for an app from a folder. */
function InstallCard({ src, onDone, onCancel, say }: { src: Src; onDone: () => void; onCancel: () => void; say: (m: string) => void }) {
  const [p, setP] = useState<Preview | null>(null)
  const [folders, setFolders] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  useEffect(() => {
    rpc<{ ok: boolean; error?: string; preview?: Preview }>("apps:preview", src).then((r) => {
      if (r.ok && r.preview) { setP(r.preview); setFolders(r.preview.defaultFolders.join("\n")) } else setErr(r.error ?? "Could not read this app.")
    }).catch(() => setErr("Could not read this app."))
  }, [src])
  const install = async () => {
    setBusy(true); setErr("")
    try {
      const r = await rpc<Reply>("apps:install", src, lines(folders))
      if (!r.ok) { setErr(r.error ?? "Could not install."); return }
      say(`${r.app?.name ?? "The app"} is installed and switched on.${r.notes?.length ? ` ${r.notes.join(" ")}` : ""}`); onDone()
    } finally { setBusy(false) }
  }
  return (
    <Card><CardContent className="grid gap-3">
      {!p && !err && <p className="text-sm text-muted-foreground">Reading the app…</p>}
      {err && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</p>}
      {p && (
        <>
          <div className="flex items-start gap-3">
            <AppIcon src={p.icon} className="size-12" />
            <div className="grid gap-0.5"><span className="text-sm font-semibold">Install {p.name} <span className="font-normal text-muted-foreground">{p.version}</span></span><Meta d={p} /><span className="text-xs text-muted-foreground">{p.about || p.description}</span></div>
          </div>
          <ToolList tools={p.tools} />
          {p.needsFolders && (
            <label className="grid gap-1 text-xs">
              <span className="font-medium">Folders it may use (one full path per line)</span>
              <textarea value={folders} onChange={(e) => setFolders(e.target.value)} rows={3} aria-label="Folders it may use" className="rounded-md border bg-background p-2 font-mono text-xs" />
              <span className="text-muted-foreground">It can only open files inside these folders. Not your whole home folder, and not where Sqiril keeps its own settings.</span>
            </label>
          )}
          <p className="text-[11px] text-muted-foreground">{p.warning || "This app runs a small program on your computer, started when the Copilot uses it. Anything that changes a file asks you first."}</p>
          <div className="flex gap-2"><Button size="sm" disabled={busy || (p.needsFolders && !lines(folders).length)} onClick={install}>{busy ? "Installing…" : "Install"}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button></div>
        </>
      )}
    </CardContent></Card>
  )
}

function InstalledCard({ a, update, onChange, say }: { a: AppRow; update?: string; onChange: () => void; say: (m: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState(false)
  const [folders, setFolders] = useState(a.folders.join("\n"))
  const run = async (f: () => Promise<Reply>, ok?: string) => {
    setBusy(true)
    try { const r = await f(); if (!r.ok) say(r.error ?? "That did not work."); else { if (ok) say(ok); onChange() } } finally { setBusy(false) }
  }
  return (
    <Card size="sm"><CardContent className="grid gap-3">
      <div className="flex items-start gap-3">
        <AppIcon src={a.icon} />
        <div className="grid min-w-0 flex-1"><span className="truncate text-sm font-semibold">{a.name} <span className="font-normal text-muted-foreground">{a.installedVersion}</span></span><Meta d={a} /><span className="truncate text-xs text-muted-foreground">{a.description}</span></div>
        {a.updateAvailable && <Button size="sm" disabled={busy} onClick={() => run(() => rpc<Reply>("apps:install", { id: a.id }, a.folders), `${a.name} is up to date.`)}>Update to {a.version}</Button>}
        {update && <Button size="sm" disabled={busy} onClick={() => run(() => rpc<Reply>("apps:install", { registry: a.id }, a.folders), `${a.name} is up to date.`)}>Update to {update}</Button>}
        <label className="flex items-center gap-2 text-xs">{a.on ? "On" : "Off"}<Switch checked={a.on} disabled={busy} aria-label={`${a.name} on or off`} onCheckedChange={(v) => run(() => rpc<Reply>("apps:on", a.id, v))} /></label>
        <Button size="icon-sm" variant="ghost" aria-label={`Remove ${a.name}`} disabled={busy} onClick={() => run(async () => { await rpc("apps:remove", a.id); return { ok: true } }, `${a.name} was removed. Files it made are still in your folders.`)}><Trash2 className="size-3.5" /></Button>
      </div>
      {a.error && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{a.error}</p>}
      <ToolList tools={a.tools} />
      {a.needsFolders && (edit ? (
        <div className="grid gap-2">
          <textarea value={folders} onChange={(e) => setFolders(e.target.value)} rows={3} aria-label="Folders it may use" className="rounded-md border bg-background p-2 font-mono text-xs" />
          <div className="flex gap-2"><Button size="sm" disabled={busy || !lines(folders).length} onClick={() => run(() => rpc<Reply>("apps:folders", a.id, lines(folders)).then((r) => { if (r.ok) setEdit(false); return r }), "Folders saved.")}>Save folders</Button><Button size="sm" variant="ghost" onClick={() => { setEdit(false); setFolders(a.folders.join("\n")) }}>Cancel</Button></div>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-xs text-muted-foreground"><span className="min-w-0 flex-1 truncate" title={a.folders.join(", ")}>Works in: {a.folders.join(", ") || "no folder"}</span><Button size="sm" variant="outline" onClick={() => setEdit(true)}>Change</Button></p>
      ))}
    </CardContent></Card>
  )
}

export function AppsPage() {
  const [rows, setRows] = useState<AppRow[]>([])
  const [msg, setMsg] = useState("")
  const [src, setSrc] = useState<Src | null>(null)
  const [folder, setFolder] = useState("")
  const [listed, setListed] = useState<ListApp[] | null>(null)
  const [listErr, setListErr] = useState("")
  const load = useCallback(() => rpc<AppRow[]>("apps:list").then(setRows).catch(() => {}), [])
  const loadList = useCallback((fresh = false) => {
    setListErr("")
    return rpc<{ ok: boolean; error?: string; apps?: ListApp[] }>("apps:registry", fresh).then((r) => { if (r.ok) setListed(r.apps ?? []); else { setListed([]); setListErr(r.error ?? "Could not read the apps list.") } }).catch(() => { setListed([]); setListErr("Could not read the apps list.") })
  }, [])
  useEffect(() => { void load(); void loadList() }, [load, loadList])
  const updates = new Map((listed ?? []).filter((a) => a.updateAvailable).map((a) => [a.id, a.version]))
  const builtIn = new Set(rows.filter((r) => r.source === "catalog").map((r) => r.id))
  const more = (listed ?? []).filter((a) => !a.installed && !builtIn.has(a.id))
  const installed = rows.filter((r) => r.installed), available = rows.filter((r) => !r.installed && r.source === "catalog")
  return (
    <PageShell wide icon={LayoutGrid} title="Apps" description="Add-ons that give the Copilot new abilities, like working with your Word and Excel files. You choose which folders an app may use, and anything that changes a file asks you first.">
      {msg && <p role="status" className="rounded-md bg-muted px-3 py-2 text-xs">{msg}</p>}
      {src && <InstallCard src={src} say={setMsg} onCancel={() => setSrc(null)} onDone={() => { setSrc(null); void load(); void loadList() }} />}
      <section className="grid gap-3" aria-label="Installed apps">
        <h2 className="text-sm font-semibold">Installed</h2>
        {installed.length ? installed.map((a) => <InstalledCard key={a.id} a={a} update={updates.get(a.id)} onChange={() => { void load(); void loadList() }} say={setMsg} />) : <p className="text-xs text-muted-foreground">Nothing installed yet.</p>}
      </section>
      <section className="grid gap-3" aria-label="Available apps">
        <h2 className="text-sm font-semibold">Available</h2>
        {available.map((a) => (
          <Card key={a.id} size="sm"><CardContent className="grid gap-2">
            <div className="flex items-start gap-3">
              <AppIcon src={a.icon} />
              <div className="grid min-w-0 flex-1"><span className="truncate text-sm font-semibold">{a.name} <span className="font-normal text-muted-foreground">{a.version}</span></span><Meta d={a} /><span className="text-xs text-muted-foreground">{a.description}</span></div>
              <Button size="sm" onClick={() => { setMsg(""); setSrc({ id: a.id }) }}>Install</Button>
            </div>
          </CardContent></Card>
        ))}
        {!available.length && <p className="text-xs text-muted-foreground">You have installed every app that comes with Sqiril.</p>}
      </section>
      <section className="grid gap-3" aria-label="Apps from the Sqiril apps list">
        <div className="flex items-center gap-2"><h2 className="flex-1 text-sm font-semibold">More apps from the Sqiril apps list</h2><Button size="sm" variant="ghost" onClick={() => void loadList(true)}>Refresh</Button></div>
        {listed === null && <p className="text-xs text-muted-foreground">Looking at the list…</p>}
        {listErr && <p role="status" className="rounded-md bg-muted px-3 py-2 text-xs">{listErr}</p>}
        {more.map((a) => (
          <Card key={a.id} size="sm"><CardContent className="flex items-start gap-3">
            <AppIcon src={a.icon} />
            <div className="grid min-w-0 flex-1"><span className="truncate text-sm font-semibold">{a.name} <span className="font-normal text-muted-foreground">{a.version}</span></span><Meta d={a} /><span className="text-xs text-muted-foreground">{a.description}</span>{a.tooOld && <span className="text-[11px] text-destructive">Needs Sqiril {a.minSqirilVersion} or newer.</span>}</div>
            <Button size="sm" disabled={a.tooOld} onClick={() => { setMsg(""); setSrc({ registry: a.id }) }}>Install</Button>
          </CardContent></Card>
        ))}
        {listed !== null && !listErr && !more.length && <p className="text-xs text-muted-foreground">No other apps are published yet. Apps are downloaded, checked against their fingerprint, and shown to you before anything is installed.</p>}
      </section>
      <section className="grid gap-2" aria-label="Install from a folder">
        <h2 className="text-sm font-semibold">An app from a folder</h2>
        <p className="text-xs text-muted-foreground">For an app you built, or one someone gave you: a folder with an app.json and its program. You see what it can do before it is installed. It is not checked by Sqiril. It can only use the folders you choose, but it can still use the internet, so only use apps you trust.</p>
        <div className="flex gap-2"><Input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="Full path of the app's folder" aria-label="Full path of the app's folder" className="font-mono" /><Button size="sm" variant="outline" disabled={!folder.trim()} onClick={() => { setMsg(""); setSrc({ folder: folder.trim() }) }}>Look</Button></div>
      </section>
    </PageShell>
  )
}
