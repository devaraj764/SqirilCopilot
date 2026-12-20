// The file manager on the Files page: every file Sqiril holds in one list, with search, filters, sort, a list or grid view, selecting
// several, delete (one or many, always after a question), rename, show in folder and drag-and-drop to add. Three kinds of file:
//   My files        kept on purpose (resume, ID...): the Copilot can attach them to uploads
//   From chats      attached to a message with the paperclip
//   Made by Copilot files the Copilot created or edited
import { Check, Download, ExternalLink, FolderOpen, LayoutGrid, List, MoreHorizontal, Pencil, Plus, Search, Trash2, Upload, X } from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"

import { sizeLabel } from "@/components/chat/attachments"
import { FileTile } from "@/components/file-viewer"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Tip } from "@/components/ui/tooltip"
import type { ManagedFile } from "@/env"
import { installAndOpen, openFileIn, useOpenersFor } from "@/components/open-in-app"
import { navigate } from "@/lib/route"
import { cn } from "@/lib/utils"

type Filter = "all" | ManagedFile["source"]
type Sort = "new" | "old" | "name" | "size"

const SOURCE: Record<ManagedFile["source"], { label: string; tint: string }> = {
  my: { label: "My files", tint: "bg-primary/10 text-primary" },
  chat: { label: "From a chat", tint: "bg-sky-500/10 text-sky-600 dark:text-sky-400" },
  made: { label: "Made by the Copilot", tint: "bg-violet-500/10 text-violet-600 dark:text-violet-400" },
}
const SORTS: { value: Sort; label: string }[] = [
  { value: "new", label: "Newest first" }, { value: "old", label: "Oldest first" }, { value: "name", label: "Name A to Z" }, { value: "size", label: "Largest first" },
]

const shown = (f: ManagedFile) => (f.source === "my" ? f.label || f.name : f.name)
const when = (t: number) => (t ? new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "")
export const hrefOf = (f: ManagedFile) => {
  if (f.source === "my") return `/files/my/${encodeURIComponent(f.ref.slice(3))}`
  const [chat, id] = f.ref.slice(5).split("/")
  return `/files/chat/${encodeURIComponent(chat)}/${encodeURIComponent(id)}`
}

function Box({ on, onChange, label, className }: { on: boolean; onChange: () => void; label: string; className?: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={label} onClick={(e) => { e.stopPropagation(); onChange() }}
      className={cn("grid size-4.5 shrink-0 place-items-center rounded-[5px] border transition-colors focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none",
        on ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background hover:border-primary/60", className)}>
      {on && <Check className="size-3" strokeWidth={3} />}
    </button>
  )
}

function Badge({ f }: { f: ManagedFile }) {
  const s = SOURCE[f.source]
  return <span className={cn("rounded-full px-2 py-0.5 text-[0.65rem] font-medium whitespace-nowrap", s.tint)}>{s.label}</span>
}

const KINDS: Record<string, string> = { xlsx: "Excel spreadsheet", xls: "Excel spreadsheet", docx: "Word document", doc: "Word document", pptx: "PowerPoint", pdf: "PDF", csv: "CSV table", tsv: "Table", md: "Markdown", txt: "Text", json: "JSON", png: "Image", jpg: "Image", jpeg: "Image", gif: "Image", webp: "Image", svg: "Image", html: "Web page" }
const kindLabel = (name: string) => { const e = (/\.([^.]+)$/.exec(name)?.[1] ?? "").toLowerCase(); return KINDS[e] ?? (e ? `${e.toUpperCase()} file` : "File") }
/** The second line of a row: what it is, and where it came from or what it is for. */
const where = (f: ManagedFile) => [kindLabel(f.name), f.source === "chat" ? f.chatTitle : f.source === "my" ? f.note : ""].filter(Boolean).join(" · ")

function Actions({ f, onDelete, onRename }: { f: ManagedFile; onDelete: () => void; onRename: () => void }) {
  const { open: openers, offers, reload } = useOpenersFor(f.name)
  const install = async (o: (typeof offers)[number]) => { const err = await installAndOpen(o, f.ref, reload); if (err) window.alert(err) }
  return (
    <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      <Tip label="Delete"><Button variant="ghost" size="icon-sm" aria-label={`Delete ${shown(f)}`} className="hover:text-destructive" onClick={onDelete}><Trash2 /></Button></Tip>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${shown(f)}`} />}><MoreHorizontal /></DropdownMenuTrigger>
        <DropdownMenuContent>
          {!f.missing && <DropdownMenuItem onClick={() => navigate(hrefOf(f))}><ExternalLink className="size-4" />Open</DropdownMenuItem>}
          {!f.missing && openers.map((a) => <DropdownMenuItem key={a.id} onClick={() => openFileIn(a, f.ref)}><ExternalLink className="size-4" />Open in {a.name}</DropdownMenuItem>)}
          {!f.missing && !openers.length && offers.map((o) => <DropdownMenuItem key={o.id} onClick={() => void install(o)}><Download className="size-4" />Install {o.name} to edit</DropdownMenuItem>)}
          {f.source === "my" && <DropdownMenuItem onClick={onRename}><Pencil className="size-4" />Rename and add a note</DropdownMenuItem>}
          <DropdownMenuItem onClick={() => { void window.sqiril.filesReveal(f.ref) }}><FolderOpen className="size-4" />Show in folder</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onClick={onDelete}><Trash2 className="size-4" />Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function ListRow({ f, on, onToggle, ...rest }: { f: ManagedFile; on: boolean; onToggle: () => void; onDelete: () => void; onRename: () => void }) {
  return (
    <div role="row" onClick={() => !f.missing && navigate(hrefOf(f))}
      className={cn("group flex items-center gap-3 rounded-xl border bg-card px-3 py-2.5 transition-colors", on ? "border-primary/50 bg-primary/5" : "hover:bg-accent/60", !f.missing && "cursor-pointer")}>
      <Box on={on} onChange={onToggle} label={`Select ${shown(f)}`} />
      <FileTile name={f.name} />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className={cn("truncate text-sm font-medium", f.missing && "line-through opacity-60")}>{shown(f)}</span>
        <span className="truncate text-xs text-muted-foreground">
          {f.missing ? "The stored file is missing. Delete it and add it again." : [f.source === "my" && f.label && f.label !== f.name ? f.name : "", where(f)].filter(Boolean).join(" · ")}
        </span>
      </div>
      <span className="hidden sm:block"><Badge f={f} /></span>
      <span className="hidden w-16 shrink-0 text-right text-xs text-muted-foreground tabular-nums md:block">{sizeLabel(f.size)}</span>
      <span className="hidden w-24 shrink-0 text-right text-xs text-muted-foreground lg:block">{when(f.at)}</span>
      <Actions f={f} onDelete={rest.onDelete} onRename={rest.onRename} />
    </div>
  )
}

function GridCard({ f, on, onToggle, ...rest }: { f: ManagedFile; on: boolean; onToggle: () => void; onDelete: () => void; onRename: () => void }) {
  return (
    <div onClick={() => !f.missing && navigate(hrefOf(f))}
      className={cn("group relative grid gap-3 rounded-2xl border bg-card p-4 transition-colors", on ? "border-primary/50 bg-primary/5" : "hover:bg-accent/60", !f.missing && "cursor-pointer")}>
      <Box on={on} onChange={onToggle} label={`Select ${shown(f)}`} className={cn("absolute top-3 left-3", !on && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100")} />
      <div className="absolute top-2 right-2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"><Actions f={f} onDelete={rest.onDelete} onRename={rest.onRename} /></div>
      <FileTile name={f.name} className="mx-auto size-16 rounded-2xl [&_svg]:size-8" />
      <div className="grid gap-1 text-center">
        <span className={cn("truncate text-sm font-medium", f.missing && "line-through opacity-60")}>{shown(f)}</span>
        <span className="truncate text-xs text-muted-foreground">{f.missing ? "Missing" : `${sizeLabel(f.size)} · ${when(f.at)}`}</span>
        <span className="mx-auto mt-0.5"><Badge f={f} /></span>
      </div>
    </div>
  )
}

/** The question before anything is deleted. Says what goes with it. */
export function ConfirmDelete({ names, mine, onCancel, onConfirm, busy }: { names: string[]; mine: number; onCancel: () => void; onConfirm: () => void; busy: boolean }) {
  const n = names.length
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onCancel() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{n === 1 ? `Delete "${names[0]}"?` : `Delete ${n} files?`}</DialogTitle>
          <DialogDescription>
            {n === 1 ? "It is removed from this computer, with the first version Sqiril kept if you edited it. This cannot be undone." : "They are removed from this computer, with the first versions Sqiril kept of any you edited. This cannot be undone."}
            {mine > 0 && " The Copilot will no longer be able to use the My files ones for uploads."}
          </DialogDescription>
        </DialogHeader>
        {n > 1 && <ul className="grid max-h-40 gap-1 overflow-auto rounded-lg border bg-muted/40 p-2 text-xs">{names.slice(0, 50).map((s, i) => <li key={i} className="truncate">{s}</li>)}{n > 50 && <li className="text-muted-foreground">and {n - 50} more</li>}</ul>}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button variant="destructive" onClick={onConfirm} disabled={busy}><Trash2 />{busy ? "Deleting..." : n === 1 ? "Delete" : `Delete ${n} files`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The name the Copilot sees for a My files file, and what it is for. */
function RenameDialog({ f, onClose, onSaved }: { f: ManagedFile; onClose: () => void; onSaved: () => void }) {
  const [label, setLabel] = useState(f.label), [note, setNote] = useState(f.note), [err, setErr] = useState("")
  const save = async () => {
    const r = await window.sqiril.filesUpdate(f.ref.slice(3), { label, note })
    if (!r.ok) { setErr(r.error ?? "Could not save."); return }
    onSaved(); onClose()
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Rename and add a note</DialogTitle><DialogDescription>The Copilot sees this name and note, never the contents. It helps it pick the right file for an upload.</DialogDescription></DialogHeader>
        <div className="grid gap-2">
          <Input value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} aria-label="Name" placeholder="Name (e.g. Resume)" autoFocus onKeyDown={(e) => { if (e.key === "Enter") void save() }} />
          <Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} aria-label="What it is for" placeholder="What it is for (e.g. Resume for software jobs, 2026)" onKeyDown={(e) => { if (e.key === "Enter") void save() }} />
          {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => { void save() }}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function FileManager() {
  const [rows, setRows] = useState<ManagedFile[] | null>(null)
  const [filter, setFilter] = useState<Filter>("all")
  const [q, setQ] = useState("")
  const [sort, setSort] = useState<Sort>("new")
  const [view, setView] = useState<"list" | "grid">(() => (localStorage.getItem("sqiril.files.view") === "grid" ? "grid" : "list"))
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [asking, setAsking] = useState<ManagedFile[] | null>(null)
  const [renaming, setRenaming] = useState<ManagedFile | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState("")
  const [over, setOver] = useState(false)

  const load = useCallback(() => window.sqiril.filesAll().then((l) => { setRows(l); setPicked((p) => new Set([...p].filter((r) => l.some((f) => f.ref === r)))) }).catch(() => setRows([])), [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { localStorage.setItem("sqiril.files.view", view) }, [view])

  const counts = useMemo(() => {
    const c = { all: 0, my: 0, chat: 0, made: 0 }
    for (const f of rows ?? []) { c.all++; c[f.source]++ }
    return c
  }, [rows])
  const total = useMemo(() => (rows ?? []).reduce((n, f) => n + f.size, 0), [rows])

  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    const l = (rows ?? []).filter((f) => (filter === "all" || f.source === filter) && (!t || `${f.name} ${f.label} ${f.note} ${f.chatTitle}`.toLowerCase().includes(t)))
    const by: Record<Sort, (a: ManagedFile, b: ManagedFile) => number> = {
      new: (a, b) => b.at - a.at, old: (a, b) => a.at - b.at, size: (a, b) => b.size - a.size, name: (a, b) => shown(a).localeCompare(shown(b), undefined, { sensitivity: "base" }),
    }
    return l.sort(by[sort])
  }, [rows, filter, q, sort])

  const allOn = list.length > 0 && list.every((f) => picked.has(f.ref))
  const toggle = (ref: string) => setPicked((p) => { const n = new Set(p); if (n.has(ref)) n.delete(ref); else n.add(ref); return n })
  const toggleAll = () => setPicked(allOn ? new Set() : new Set(list.map((f) => f.ref)))

  const add = async (files?: FileList | File[]) => {
    const r = files ? await window.sqiril.filesAddDropped(files) : await window.sqiril.filesAdd()
    setMsg(r.errors.length ? r.errors.join(" ") : r.added.length ? `Added ${r.added.length === 1 ? r.added[0] : `${r.added.length} files`} to My files.` : "")
    void load()
  }
  const remove = async () => {
    if (!asking) return
    setBusy(true)
    const r = await window.sqiril.filesDelete(asking.map((f) => f.ref)).catch(() => ({ ok: false, deleted: 0 }))
    setBusy(false)
    setMsg(r.ok ? `Deleted ${r.deleted === 1 ? "1 file" : `${r.deleted} files`}.` : "Could not delete the files.")
    setPicked((p) => { const n = new Set(p); for (const f of asking) n.delete(f.ref); return n })
    setAsking(null)
    void load()
  }

  const chosen = (rows ?? []).filter((f) => picked.has(f.ref))
  const tabs: { id: Filter; label: string }[] = [{ id: "all", label: "All" }, { id: "my", label: "My files" }, { id: "chat", label: "From chats" }, { id: "made", label: "Made by the Copilot" }]

  return (
    <div className={cn("grid gap-4 rounded-2xl transition-shadow", over && "ring-2 ring-primary/50 ring-offset-4 ring-offset-background")}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
      onDrop={(e) => { setOver(false); if (e.dataTransfer.files.length) { e.preventDefault(); void add(e.dataTransfer.files) } }}>
      {/* the tabs by kind, with how many */}
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Kind of file" className="flex flex-wrap gap-1 rounded-xl bg-muted p-1">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={filter === t.id} onClick={() => setFilter(t.id)}
              className={cn("flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors", filter === t.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {t.label}<span className={cn("rounded-full px-1.5 text-[0.65rem] tabular-nums", filter === t.id ? "bg-primary/10 text-primary" : "bg-background/60")}>{counts[t.id]}</span>
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <span className="text-xs text-muted-foreground">{sizeLabel(total)} used</span>
        <Button size="lg" onClick={() => { void add() }}><Plus />Add files</Button>
      </div>

      {/* search, sort, view */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, note or chat" aria-label="Search files" className="h-8 pr-8 pl-8" />
          {q && <button type="button" aria-label="Clear search" onClick={() => setQ("")} className="absolute top-1/2 right-2 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"><X className="size-3.5" /></button>}
        </div>
        <Select<Sort> value={sort} onValueChange={setSort} options={SORTS} size="sm" aria-label="Sort files" className="w-36" />
        <div className="flex rounded-lg bg-muted p-0.5">
          {([["list", List, "List view"], ["grid", LayoutGrid, "Grid view"]] as const).map(([v, Icon, label]) => (
            <Tip key={v} label={label}><button type="button" aria-label={label} aria-pressed={view === v} onClick={() => setView(v)} className={cn("grid size-7 place-items-center rounded-md transition-colors", view === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}><Icon className="size-4" /></button></Tip>
          ))}
        </div>
      </div>

      {/* what is selected */}
      {chosen.length > 0 ? (
        <div className="flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2">
          <Box on={allOn} onChange={toggleAll} label="Select all shown" />
          <span className="flex-1 text-sm font-medium">{chosen.length} selected</span>
          <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>Clear</Button>
          <Button variant="destructive" size="sm" onClick={() => setAsking(chosen)}><Trash2 />Delete</Button>
        </div>
      ) : list.length > 1 && (
        <div className="flex items-center gap-3 px-3 text-xs text-muted-foreground"><Box on={false} onChange={toggleAll} label="Select all shown" /><span>Select all</span></div>
      )}

      {msg && <p role="status" className="text-sm text-muted-foreground">{msg}</p>}

      {rows === null ? <div className="grid gap-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14 w-full rounded-xl" />)}</div>
        : list.length === 0 ? (
          <div className="grid place-items-center gap-3 rounded-2xl border border-dashed px-6 py-14 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground"><Upload className="size-5" /></span>
            {rows.length === 0 ? (
              <>
                <div className="grid gap-1"><p className="text-sm font-medium">No files yet</p><p className="max-w-sm text-xs text-muted-foreground">Drop files here, or add your resume and other documents. Files you attach in a chat and ones the Copilot makes show up here too.</p></div>
                <Button onClick={() => { void add() }}><Plus />Add files</Button>
              </>
            ) : (
              <div className="grid gap-1"><p className="text-sm font-medium">Nothing matches</p><p className="text-xs text-muted-foreground">Try another word, or look under All.</p></div>
            )}
          </div>
        ) : view === "list" ? (
          <div role="table" aria-label="Files" className="grid gap-1.5">
            {list.map((f) => <ListRow key={f.ref} f={f} on={picked.has(f.ref)} onToggle={() => toggle(f.ref)} onDelete={() => setAsking([f])} onRename={() => setRenaming(f)} />)}
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3">
            {list.map((f) => <GridCard key={f.ref} f={f} on={picked.has(f.ref)} onToggle={() => toggle(f.ref)} onDelete={() => setAsking([f])} onRename={() => setRenaming(f)} />)}
          </div>
        )}

      {asking && <ConfirmDelete names={asking.map(shown)} mine={asking.filter((f) => f.source === "my").length} busy={busy} onCancel={() => setAsking(null)} onConfirm={() => { void remove() }} />}
      {renaming && <RenameDialog f={renaming} onClose={() => setRenaming(null)} onSaved={() => { void load() }} />}
    </div>
  )
}
