import { BookOpen, Plug } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { core } from "@/lib/core"
import { cn } from "@/lib/utils"

// Site guides and plugins from the Sqiril site. Each is shown on the page it belongs to: guides on Site packs, plugins on MCP servers (the Apps
// page has only apps). A guide is added to Site packs; a plugin is added to MCP servers with every tool off. Before either is added, a dialog shows what is inside: the site a guide is for, or the address
// or program a plugin connects to.

type Kind = "guide" | "plugin"
type Entry = { id: string; name: string; version: string; description: string; author: string; icon: string; size?: number; installed: boolean }
type Preview = { name: string; version: string; site?: string; description?: string; errors?: string[]; url?: string; command?: string; envNames?: string[]; exists?: boolean }

const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>
const TEXT = {
  guide: { title: "Site guides", none: "No site guide is on the list yet.", page: "/packs", pageName: "Site packs", icon: BookOpen,
    about: "A site guide teaches the Copilot how to use one website: where things are and the steps for common tasks. It is added to Site packs." },
  plugin: { title: "Plugins", none: "No plugin is on the list yet.", page: "/mcpservers", pageName: "MCP servers", icon: Plug,
    about: "A plugin connects the Copilot to another service through MCP. It is added to MCP servers with every tool off; you turn on the tools you want there." },
}

export function CatalogSection({ kind, q, grid, say, onAdded }: { kind: Kind; q: string; grid: string; say: (m: string) => void; onAdded?: () => void }) {
  const t = TEXT[kind]
  const [items, setItems] = useState<Entry[] | null>(null)
  const [err, setErr] = useState("")
  const [pick, setPick] = useState<Entry | null>(null)
  // Read from the site each time; while it is read the placeholders show, never the list from before.
  const load = useCallback(() => {
    setErr(""); setItems(null)
    return rpc<{ ok: boolean; error?: string; items?: Entry[] }>("catalog:list", kind)
      .then((r) => { if (r.ok) setItems(r.items ?? []); else { setItems([]); setErr(r.error ?? "Could not read the list.") } })
      .catch(() => { setItems([]); setErr("Could not read the list.") })
  }, [kind])
  useEffect(() => { void load() }, [load])
  const shown = (items ?? []).filter((x) => !q.trim() || `${x.name} ${x.description} ${x.author} ${x.id}`.toLowerCase().includes(q.trim().toLowerCase()))
  if (items !== null && !items.length && !err) return null // nothing published of this kind yet: no empty section
  const Icon = t.icon
  return (
    <section className="grid gap-3">
      <h2 className="text-base font-semibold tracking-tight">{t.title}</h2>
      <p className="-mt-2 text-xs text-muted-foreground">{t.about}</p>
      {items === null && <div className={grid}>{[0, 1].map((i) => <div key={i} className="h-20 animate-pulse rounded-2xl bg-muted" />)}</div>}
      {err && <p role="status" className="rounded-xl bg-muted px-3 py-2 text-xs">{err} <button type="button" className="underline" onClick={() => void load()}>Try again</button></p>}
      {shown.length > 0 && (
        <div className={grid}>
          {shown.map((x) => (
            <button key={x.id} type="button" onClick={() => setPick(x)} className="flex items-center gap-3 rounded-2xl border bg-card p-3 text-left transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              {x.icon ? <img src={x.icon} alt="" className="size-14 shrink-0 rounded-[22%] shadow-sm ring-1 ring-black/5" />
                : <span className="grid size-14 shrink-0 place-items-center rounded-[22%] bg-muted"><Icon className="size-1/2 text-muted-foreground" /></span>}
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="truncate text-sm font-semibold">{x.name}</span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{x.description || (kind === "guide" ? `For ${x.id}` : "")}</span>
                <span className="truncate text-[11px] text-muted-foreground">{x.installed ? "Added" : x.author || `Version ${x.version}`}</span>
              </span>
              <span className={cn("inline-flex h-7 min-w-16 shrink-0 items-center justify-center rounded-full px-3.5 text-xs font-semibold", x.installed ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary")}>{x.installed ? "Update" : "Get"}</span>
            </button>
          ))}
        </div>
      )}
      {items !== null && items.length > 0 && !shown.length && <p className="text-xs text-muted-foreground">Nothing here matches.</p>}
      {pick && <AddDialog kind={kind} entry={pick} close={() => setPick(null)} done={(m) => { setPick(null); say(m); void load(); onAdded?.() }} />}
    </section>
  )
}

function AddDialog({ kind, entry, close, done }: { kind: Kind; entry: Entry; close: () => void; done: (m: string) => void }) {
  const t = TEXT[kind]
  const [p, setP] = useState<Preview | null>(null)
  const [err, setErr] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    rpc<{ ok: boolean; error?: string; preview?: Preview }>("catalog:preview", kind, entry.id)
      .then((r) => { if (r.ok && r.preview) setP(r.preview); else setErr(r.error ?? "Could not look inside it.") })
      .catch(() => setErr("Could not look inside it."))
  }, [kind, entry.id])
  const add = () => {
    setBusy(true); setErr("")
    rpc<{ ok: boolean; error?: string }>("catalog:install", kind, entry.id)
      .then((r) => { if (r.ok) done(kind === "guide" ? `${entry.name} was added to Site packs.` : `${entry.name} was added to MCP servers. Its tools are off: turn on the ones you want there.`); else setErr(r.error ?? "It could not be added.") })
      .catch(() => setErr("It could not be added."))
      .finally(() => setBusy(false))
  }
  const blocked = !p || !!p.errors?.length
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{entry.installed ? "Update" : "Add"} {entry.name}</DialogTitle>
          <DialogDescription>{entry.description || t.about}</DialogDescription>
        </DialogHeader>
        {!p && !err && <div className="h-16 animate-pulse rounded-xl bg-muted" />}
        {p && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-xs">
            <dt className="text-muted-foreground">Version</dt><dd>{p.version}</dd>
            {kind === "guide" && <><dt className="text-muted-foreground">For the website</dt><dd className="font-medium">{p.site}</dd></>}
            {p.url && <><dt className="text-muted-foreground">Connects to</dt><dd className="font-mono break-all">{p.url}</dd></>}
            {p.command && <><dt className="text-muted-foreground">Runs this program</dt><dd className="font-mono break-all">{p.command}</dd></>}
            {!!p.envNames?.length && <><dt className="text-muted-foreground">Settings to fill in</dt><dd>{p.envNames.join(", ")}, on the MCP servers page after adding</dd></>}
          </dl>
        )}
        {p?.command && <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs">This program runs on your computer with your access, like any program you install. Add it only if you trust its maker.</p>}
        {!!p?.errors?.length && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">{p.errors.join(" ")}</p>}
        {err && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button disabled={blocked || busy} onClick={add}>{busy ? "Adding…" : entry.installed ? "Update" : "Add"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
