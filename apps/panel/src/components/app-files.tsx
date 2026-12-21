import { ArrowUp, ChevronRight, ExternalLink, File, FileSpreadsheet, FileText, Folder, FolderPlus, Home, Lock, Pencil, RefreshCw } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { appWindowUrl, openAppWindow } from "@/lib/app-window"
import { core } from "@/lib/core"
import { cn } from "@/lib/utils"

// The file manager on an app's page: what is inside the folders the app was given, and nothing outside them. The core does the listing and refuses any other
// path, so this only shows it. Folders come first, a file the app opens has an Open button (it opens in the app's own window), and in a folder the app may
// change you can make a folder and rename. In a read-only folder it says so and offers neither.

type Entry = { name: string; path: string; folder: boolean; size: number; modified: number; opens: boolean }
type Listing = { ok: boolean; error?: string; path: string; name: string; root: string; parent: string; readonly: boolean; entries: Entry[]; truncated: boolean }
const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>
const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p
const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
const when = (ms: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "")
const icon = (e: Entry) => (e.folder ? Folder : /\.(xlsx|xlsm|xls|csv|tsv)$/i.test(e.name) ? FileSpreadsheet : /\.(docx?|txt|md|pdf|pptx?|rtf)$/i.test(e.name) ? FileText : File)

export function AppFiles({ id, name, folders, readonly, canOpen }: { id: string; name: string; folders: string[]; readonly: string[]; canOpen: boolean }) {
  const [at, setAt] = useState("") // "" is the list of the folders themselves
  const [list, setList] = useState<Listing | null>(null)
  const [err, setErr] = useState("")
  const [making, setMaking] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ path: string; value: string } | null>(null)

  const load = useCallback((dir: string) => {
    setErr("")
    if (!dir) { setList(null); return }
    rpc<Listing>("apps:files", id, dir).then((r) => { if (r.ok) setList(r); else { setErr(r.error || "Could not read that folder."); setList(null); setAt("") } }).catch((e) => setErr(String(e?.message || e)))
  }, [id])
  useEffect(() => load(at), [at, load, folders.join("|")])
  useEffect(() => { if (at && !folders.some((f) => at === f || at.startsWith(f + "/") || at.startsWith(f + "\\"))) setAt("") }, [folders, at])

  const done = (r: Listing) => { if (r.ok) { setList(r); setMaking(null); setRenaming(null); setErr("") } else setErr(r.error || "That did not work.") }
  const makeFolder = () => { if (list && making?.trim()) void rpc<Listing>("apps:mkdir", id, list.path, making.trim()).then(done).catch((e) => setErr(String(e?.message || e))) }
  const rename = () => { if (renaming?.value.trim()) void rpc<Listing>("apps:rename", id, renaming.path, renaming.value.trim()).then(done).catch((e) => setErr(String(e?.message || e))) }
  const open = (e: Entry) => { if (!openAppWindow(id, `at:${e.path}`)) window.location.assign(appWindowUrl(id, `at:${e.path}`)) }

  // The way back: the folder it came from, up to the folder the app was given, then the list of folders.
  const crumbs = list ? (() => {
    const rel = list.path.slice(list.root.length).split(/[\\/]/).filter(Boolean), sep = list.root.includes("\\") ? "\\" : "/"
    return [{ name: base(list.root), path: list.root }, ...rel.map((n, i) => ({ name: n, path: list.root + sep + rel.slice(0, i + 1).join(sep) }))]
  })() : []

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-1 text-sm" aria-label="Where you are">
        <Button size="sm" variant="ghost" className="h-7 gap-1 rounded-full px-2" onClick={() => setAt("")}><Home className="size-3.5" />Folders</Button>
        {crumbs.map((c, i) => <span key={c.path} className="flex items-center gap-1"><ChevronRight className="size-3.5 text-muted-foreground" /><Button size="sm" variant="ghost" className={cn("h-7 rounded-full px-2", i === crumbs.length - 1 && "font-medium")} onClick={() => setAt(c.path)}>{c.name}</Button></span>)}
        <span className="ml-auto flex items-center gap-1">
          {list?.readonly && <span className="flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"><Lock className="size-3" />Read only</span>}
          {list && <Button size="sm" variant="ghost" className="h-7 gap-1 rounded-full px-2" disabled={list.readonly} title={list.readonly ? `${name} may only read this folder` : "Make a new folder here"} onClick={() => setMaking("")}><FolderPlus className="size-3.5" />New folder</Button>}
          {list && <Button size="icon-sm" variant="ghost" aria-label="Refresh" onClick={() => load(at)}><RefreshCw className="size-3.5" /></Button>}
        </span>
      </div>

      {err && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</p>}
      {making !== null && (
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); makeFolder() }}>
          <Input autoFocus value={making} onChange={(e) => setMaking(e.target.value)} placeholder="Name of the new folder" aria-label="Name of the new folder" className="h-8" />
          <Button type="submit" size="sm" disabled={!making.trim()}>Make</Button><Button type="button" size="sm" variant="ghost" onClick={() => setMaking(null)}>Cancel</Button>
        </form>
      )}

      {!at ? (
        <ul className="grid divide-y rounded-xl border" aria-label="Folders it may use">
          {folders.length === 0 && <li className="px-3 py-3 text-xs text-muted-foreground">No folder yet. Add one above.</li>}
          {folders.map((f) => (
            <li key={f}><button type="button" onClick={() => setAt(f)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted/50">
              <Folder className="size-4 shrink-0 text-primary" />
              <span className="grid min-w-0 flex-1"><span className="truncate text-sm font-medium">{base(f)}</span><span className="truncate font-mono text-[11px] text-muted-foreground" title={f}>{f}</span></span>
              {readonly.includes(f) && <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground"><Lock className="size-3" />Read only</span>}
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </button></li>
          ))}
        </ul>
      ) : list ? (
        <ul className="grid divide-y rounded-xl border" aria-label={`Inside ${list.name}`}>
          {list.parent && list.path !== list.root && <li><button type="button" onClick={() => setAt(list.parent)} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-muted-foreground hover:bg-muted/50"><ArrowUp className="size-4" />Up</button></li>}
          {list.entries.length === 0 && <li className="px-3 py-4 text-center text-xs text-muted-foreground">Nothing here yet.</li>}
          {list.entries.map((e) => {
            const Icon = icon(e)
            return (
              <li key={e.path} className="flex items-center gap-3 px-3 py-1.5">
                <Icon className={cn("size-4 shrink-0", e.folder ? "text-primary" : "text-muted-foreground")} />
                {renaming?.path === e.path ? (
                  <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={(ev) => { ev.preventDefault(); rename() }}>
                    <Input autoFocus value={renaming.value} onChange={(ev) => setRenaming({ path: e.path, value: ev.target.value })} aria-label={`New name for ${e.name}`} className="h-7" />
                    <Button type="submit" size="sm" disabled={!renaming.value.trim() || renaming.value === e.name}>Rename</Button><Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
                  </form>
                ) : (
                  <>
                    {e.folder
                      ? <button type="button" onClick={() => setAt(e.path)} className="min-w-0 flex-1 truncate text-left text-sm hover:underline">{e.name}</button>
                      : <span className="min-w-0 flex-1 truncate text-sm" title={e.name}>{e.name}</span>}
                    <span className="hidden w-20 shrink-0 text-right text-[11px] text-muted-foreground sm:block">{e.folder ? "" : sizeText(e.size)}</span>
                    <span className="hidden w-24 shrink-0 text-right text-[11px] text-muted-foreground md:block">{when(e.modified)}</span>
                    <span className="flex shrink-0 items-center gap-0.5">
                      {e.opens && canOpen && <Button size="sm" variant="ghost" className="h-7 gap-1 rounded-full px-2" onClick={() => open(e)} aria-label={`Open ${e.name} in ${name}`}><ExternalLink className="size-3.5" />Open</Button>}
                      {!list.readonly && <Button size="icon-sm" variant="ghost" aria-label={`Rename ${e.name}`} onClick={() => setRenaming({ path: e.path, value: e.name })}><Pencil className="size-3.5" /></Button>}
                    </span>
                  </>
                )}
              </li>
            )
          })}
          {list.truncated && <li className="px-3 py-2 text-center text-[11px] text-muted-foreground">Only the first 500 are shown.</li>}
        </ul>
      ) : !err ? <div className="h-24 animate-pulse rounded-xl bg-muted" /> : null}
    </div>
  )
}
