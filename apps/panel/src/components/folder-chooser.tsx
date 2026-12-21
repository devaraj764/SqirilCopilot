import { ChevronRight, Folder, FolderOpen, FolderPlus, Home, X } from "lucide-react"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select } from "@/components/ui/select"
import { core } from "@/lib/core"
import { cn } from "@/lib/utils"

// Choosing the folders an app may use: the chosen folders as a list you can take items off, one-click buttons for the usual places, and a
// folder browser for anything else. The core lists folders (never files) and says which ones cannot be given to an app, and why.

type Place = { name: string; path: string }
type Entry = Place & { refused: string | null }
type Listing = { ok: boolean; error?: string; path: string; name: string; parent: string; home: string; places: Place[]; folders: Entry[]; refused: string | null }

const browse = (dir = "") => core.rpc("apps:browse", [dir], true) as Promise<Listing>
const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p

/** A browser for folders: the usual places on the left, the folders inside the current one on the right, and "Choose" for the current one. */
function FolderBrowser({ start, onPick, onClose }: { start?: string; onPick: (path: string) => void; onClose: () => void }) {
  const [at, setAt] = useState<Listing | null>(null)
  const go = (dir: string) => { void browse(dir).then(setAt).catch(() => {}) }
  useEffect(() => { go(start ?? "") }, [start])
  const crumbs = at ? at.path.split(/[\\/]/).filter(Boolean).map((_, i, a) => ({ name: a[i], path: (at.path.startsWith("/") ? "/" : "") + a.slice(0, i + 1).join(at.path.includes("\\") ? "\\" : "/") })) : []
  const homeCrumb = at ? crumbs.findIndex((c) => c.path === at.home) : -1
  const shown = homeCrumb >= 0 ? crumbs.slice(homeCrumb + 1) : crumbs

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Choose a folder</DialogTitle>
          <DialogDescription>The app will be able to open, make and change files inside it, and in the folders inside it.</DialogDescription>
        </DialogHeader>
        <div className="grid h-80 grid-cols-[10rem_1fr] overflow-hidden rounded-xl border">
          <nav className="grid content-start gap-0.5 border-r bg-muted/40 p-2" aria-label="Places">
            {at && <button type="button" onClick={() => go(at.home)} className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted", at.path === at.home && "bg-muted font-medium")}><Home className="size-3.5" />Home</button>}
            {at?.places.map((p) => <button key={p.path} type="button" onClick={() => go(p.path)} className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted", at.path === p.path && "bg-muted font-medium")}><Folder className="size-3.5" />{p.name}</button>)}
          </nav>
          <div className="flex min-w-0 flex-col">
            <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto border-b px-2 py-1.5 text-xs" aria-label="Where you are">
              {at && homeCrumb >= 0 && <button type="button" onClick={() => go(at.home)} className="shrink-0 rounded px-1 hover:bg-muted">Home</button>}
              {shown.map((c) => <span key={c.path} className="flex shrink-0 items-center gap-0.5"><ChevronRight className="size-3 text-muted-foreground" /><button type="button" onClick={() => go(c.path)} className="rounded px-1 hover:bg-muted">{c.name}</button></span>)}
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto p-1" aria-label="Folders">
              {!at && <li className="p-3 text-xs text-muted-foreground">Opening…</li>}
              {at && !at.folders.length && <li className="p-3 text-xs text-muted-foreground">No folders inside this one.</li>}
              {at?.folders.map((f) => (
                <li key={f.path}>
                  <button type="button" onDoubleClick={() => { if (!f.refused) onPick(f.path) }} onClick={() => go(f.path)} title={f.refused ?? f.path}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted">
                    <Folder className={cn("size-4 shrink-0", f.refused ? "text-muted-foreground" : "text-primary")} />
                    <span className={cn("min-w-0 flex-1 truncate", f.refused && "text-muted-foreground")}>{f.name}</span>
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
        {at?.refused && <p className="text-xs text-muted-foreground">{at.refused}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!at || !!at.refused} onClick={() => at && onPick(at.path)}><FolderOpen />{at ? `Choose "${at.name}"` : "Choose"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The folders an app may use. `onChange` gets the whole new list; the caller saves it (at install, or straight away for an installed app).
 *  With `readonly` and `onReadonly` each folder also says whether the app may change things in it or only read, and the person can switch it. */
export function FolderChooser({ value, onChange, disabled, readonly, onReadonly }: { value: string[]; onChange: (folders: string[]) => void; disabled?: boolean; readonly?: string[]; onReadonly?: (folders: string[]) => void }) {
  const [picking, setPicking] = useState(false)
  const [places, setPlaces] = useState<Place[]>([])
  useEffect(() => { void browse().then((l) => setPlaces(l.places ?? [])).catch(() => {}) }, [])
  const add = (p: string) => { if (!value.includes(p)) onChange([...value, p]); setPicking(false) }
  const suggestions = places.filter((p) => !value.includes(p.path)).slice(0, 4)

  return (
    <div className="grid gap-2">
      {value.length > 0 ? (
        <ul className="grid divide-y rounded-xl border" aria-label="Chosen folders">
          {value.map((f) => (
            <li key={f} className="flex items-center gap-3 px-3 py-2">
              <Folder className="size-4 shrink-0 text-primary" />
              <span className="grid min-w-0 flex-1"><span className="truncate text-sm font-medium">{base(f)}</span><span className="truncate font-mono text-[11px] text-muted-foreground" title={f}>{f}</span></span>
              {onReadonly && readonly && (
                <Select size="sm" aria-label={`What the app may do in ${base(f)}`} disabled={disabled} value={readonly.includes(f) ? "read" : "write"} className="w-40 shrink-0"
                  onValueChange={(v) => onReadonly(v === "read" ? [...readonly.filter((x) => x !== f), f] : readonly.filter((x) => x !== f))}
                  options={[{ value: "write", label: "Read and change" }, { value: "read", label: "Read only" }]} />
              )}
              <Button size="icon-sm" variant="ghost" disabled={disabled} aria-label={`Take ${base(f)} off`} onClick={() => { onChange(value.filter((x) => x !== f)); if (readonly && onReadonly) onReadonly(readonly.filter((x) => x !== f)) }}><X className="size-3.5" /></Button>
            </li>
          ))}
        </ul>
      ) : <p className="rounded-xl border border-dashed px-3 py-3 text-xs text-muted-foreground">No folder yet. The app needs at least one.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => setPicking(true)}><FolderPlus />Add folder…</Button>
        {suggestions.map((p) => <Button key={p.path} size="sm" variant="ghost" disabled={disabled} className="rounded-full" onClick={() => add(p.path)}>+ {p.name}</Button>)}
      </div>
      {picking && <FolderBrowser onPick={add} onClose={() => setPicking(false)} />}
    </div>
  )
}
