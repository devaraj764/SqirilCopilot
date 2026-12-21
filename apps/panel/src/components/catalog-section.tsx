import { BookOpen, Check, Globe, Laptop, Plug } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { core } from "@/lib/core"

// Site guides and MCP servers from the Sqiril site (the site calls the latter "plugin", an internal name; the screen says MCP servers). Each is shown on the page it belongs to: guides on Site packs, plugins on MCP servers (the Apps
// page has only apps). A guide is added to Site packs; a plugin is added to MCP servers with every tool off. Before either is added, a dialog shows what is inside: the site a guide is for, or the address
// or program a plugin connects to.

type Kind = "guide" | "plugin"
type Entry = { id: string; name: string; version: string; description: string; author: string; icon: string; size?: number; installed: boolean; server?: { url?: string; command?: string; args?: string[] } }
type Preview = { name: string; version: string; site?: string; description?: string; errors?: string[]; url?: string; command?: string; envNames?: string[]; exists?: boolean }

const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>

// Where a plugin runs, from the list's own entry: a web service (an https address) or a program on this computer.
const hostOf = (u: string) => { try { return new URL(u).host } catch { return u } }
function whereOf(x: Entry): { kind: "web" | "computer"; label: string } | null {
  if (x.server?.url) return { kind: "web", label: `Web service · ${hostOf(x.server.url)}` }
  if (x.server?.command) return { kind: "computer", label: "Runs on your computer" }
  return null
}
/** What a program needs installed first, for the ones everyone uses to run an MCP server. */
const needsOf = (command: string) => (/^(uvx|uv)$/.test(command) ? "uv" : /^(npx|npm)$/.test(command) ? "Node.js" : "")
const hue = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h }
/** The icon the site gave, or (when it gave none) a tile with the name's first letters in a colour taken from the id, so every item is told apart at a glance. */
function Tile({ entry, size, Icon }: { entry: Entry; size: number; Icon: typeof Plug }) {
  const px = { width: size, height: size }
  if (entry.icon) return <img src={entry.icon} alt="" style={px} className="shrink-0 rounded-[22%] shadow-sm ring-1 ring-black/5" />
  const letters = entry.name.split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("")
  const h = hue(entry.id)
  return (
    <span aria-hidden style={{ ...px, background: `linear-gradient(135deg, hsl(${h} 58% 46%), hsl(${(h + 40) % 360} 58% 34%))` }}
      className="grid shrink-0 place-items-center rounded-[22%] text-white shadow-sm ring-1 ring-black/5">
      {letters ? <span style={{ fontSize: size * 0.4 }} className="font-semibold tracking-tight">{letters}</span> : <Icon className="size-1/2" />}
    </span>
  )
}
const TEXT = {
  guide: { title: "Site guides", none: "No site guide is on the list yet.", page: "/packs", pageName: "Site packs", icon: BookOpen,
    about: "A site guide teaches the Copilot how to use one website: where things are and the steps for common tasks. It is added to Site packs." },
  plugin: { title: "Recommended MCP servers", none: "No recommended MCP server is on the list yet.", page: "/mcpservers", pageName: "MCP servers", icon: Plug,
    about: "Ready-made MCP servers that connect the Copilot to another service. One is added to your MCP servers with every tool off; you turn on the tools you want there." },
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
      {items === null && <div className={grid}>{[0, 1, 2].map((i) => <div key={i} className="h-36 animate-pulse rounded-2xl bg-muted" />)}</div>}
      {err && <p role="status" className="rounded-xl bg-muted px-3 py-2 text-xs">{err} <button type="button" className="underline" onClick={() => void load()}>Try again</button></p>}
      {shown.length > 0 && (
        <div className={grid}>
          {shown.map((x) => (
            <button key={x.id} type="button" onClick={() => setPick(x)} className="flex flex-col gap-3 rounded-2xl border bg-card p-4 text-left transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <span className="flex items-center gap-3">
                <Tile entry={x} size={44} Icon={Icon} />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-sm font-semibold">{x.name}</span>
                  <span className="truncate text-[11px] text-muted-foreground">{x.author || `Version ${x.version}`}</span>
                </span>
                {x.installed
                  ? <span className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-muted px-3 text-xs font-semibold text-muted-foreground"><Check className="size-3.5" />Added</span>
                  : <span className="inline-flex h-7 shrink-0 items-center justify-center rounded-full bg-primary/10 px-3.5 text-xs font-semibold text-primary">Add</span>}
              </span>
              <span className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">{x.description || (kind === "guide" ? `For ${x.id}` : "")}</span>
              {(() => { const w = whereOf(x); return w && (
                <span className="mt-auto inline-flex w-fit max-w-full items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-[11px] text-muted-foreground">
                  {w.kind === "web" ? <Globe className="size-3 shrink-0" /> : <Laptop className="size-3 shrink-0" />}<span className="truncate">{w.label}</span>
                </span>
              ) })()}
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
          <div className="flex items-center gap-3">
            <Tile entry={entry} size={48} Icon={t.icon} />
            <div className="grid min-w-0 gap-0.5 text-left">
              <DialogTitle>{entry.installed ? "Update" : "Add"} {entry.name}</DialogTitle>
              <span className="truncate text-xs text-muted-foreground">{entry.author}{entry.author && p?.version ? " · " : ""}{p?.version ? `Version ${p.version}` : ""}</span>
            </div>
          </div>
          <DialogDescription>{entry.description || t.about}</DialogDescription>
        </DialogHeader>
        {!p && !err && <div className="h-16 animate-pulse rounded-xl bg-muted" />}
        {p && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-xs">
            {kind === "guide" && <><dt className="text-muted-foreground">For the website</dt><dd className="font-medium">{p.site}</dd></>}
            {p.url && <><dt className="text-muted-foreground">Connects to</dt><dd className="font-mono break-all">{p.url}</dd></>}
            {p.command && <><dt className="text-muted-foreground">Runs this program</dt><dd className="font-mono break-all">{p.command}</dd></>}
            {!!p.envNames?.length && <><dt className="text-muted-foreground">Settings to fill in</dt><dd>{p.envNames.join(", ")}, on the MCP servers page after adding</dd></>}
          </dl>
        )}
        {kind === "plugin" && p && !p.errors?.length && <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">It is added with every tool off. You turn on the ones you want on the MCP servers page.</p>}
        {p?.url && <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">What the Copilot asks this service goes to {hostOf(p.url)}.</p>}
        {p?.command && <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs">This program runs on your computer with your access, like any program you install. Add it only if you trust its maker.{needsOf(p.command.split(" ")[0] ?? "") ? ` It needs ${needsOf(p.command.split(" ")[0] ?? "")} installed.` : ""}</p>}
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
