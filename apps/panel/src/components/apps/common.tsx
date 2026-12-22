import { FolderPlus, LayoutGrid } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ToolPermissions } from "@/components/tool-permissions"
import { core } from "@/lib/core"
import { cn } from "@/lib/utils"

// What the Apps list page and an app's own page share: the shapes the core sends, and the small pieces both draw.

export type AppTool = { name: string; does: string; changes: boolean; enabled?: boolean; access?: "always" | "ask" }
export type Details = { about: string; author: string; homepage: string; license: string; icon: string }
export type AppRow = Details & { screen?: { opens: string[] } | null; toolsOnly?: boolean; withdrawn?: string; id: string; name: string; version: string; description: string; needsFolders: boolean; source: string; installed: boolean; installedVersion: string; updateAvailable: boolean; on: boolean; folders: string[]; readonly?: string[]; error: string; tools: AppTool[] }
export type Preview = Details & { id: string; name: string; version: string; description: string; source: string; needsFolders: boolean; defaultFolders: string[]; tools: AppTool[]; warning: string }
export type Src = { id: string } | { folder: string } | { registry: string }
export type Soon = { id: string; name: string; description: string; homepage: string; icon?: string }
export type ListApp = Details & { toolsOnly?: boolean; id: string; name: string; version: string; description: string; size?: number; installed: boolean; installedVersion: string; installedFrom: string; updateAvailable: boolean; tooOld: boolean; minSqirilVersion: string }
export type Reply = { ok: boolean; error?: string; app?: AppRow; notes?: string[] }

/** One tile in the grid: an installed app, or one that can be installed from where `src` says. */
export type Item = Details & { key: string; id: string; name: string; version: string; description: string; size?: number; src: Src; row?: AppRow; update?: string; tooOld?: boolean; minSqirilVersion?: string }

export const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>
export const sizeText = (n?: number) => (!n ? "" : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
export const sourceText = (src: Src, row?: AppRow) => {
  const s = row?.source ?? ("registry" in src ? "registry" : "folder" in src ? "folder" : "catalog")
  return s === "registry" ? "Sqiril apps list" : s === "folder" ? "A folder on this computer" : "Comes with Sqiril"
}

/** The app's picture, or a plain tile when it has none. The picture is a data address checked by the core, shown as an image, so it cannot run anything. */
export function AppIcon({ src, className = "size-12" }: { src: string; className?: string }) {
  return src
    ? <img src={src} alt="" className={cn("shrink-0 rounded-[22%] shadow-sm ring-1 ring-black/5", className)} />
    : <span className={cn("grid shrink-0 place-items-center rounded-[22%] bg-muted", className)}><LayoutGrid className="size-1/2 text-muted-foreground" /></span>
}

/** What an app can do, in plain words, and what the Copilot may do with each tool: a table with "Always allow" or "Ask every time". Changing it saves at once. */
export function ToolList({ tools, onChange, busy }: { tools: AppTool[]; onChange?: (changes: Record<string, "always" | "ask">) => void; busy?: boolean }) {
  return (
    <ToolPermissions label="What this app can do, and when it asks you" busy={busy} onChange={onChange}
      tools={tools.map((t) => ({ name: t.name, label: t.does, kind: t.changes ? "changes" : "reads", access: t.access ?? (t.changes ? "ask" : "always") }))} />
  )
}

/** The round button on a tile. It sits inside the tile's own button, so it is a span that acts as a button. */
export function Pill({ children, onClick, disabled, quiet }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; quiet?: boolean }) {
  return (
    <span role="button" tabIndex={disabled ? -1 : 0} aria-disabled={disabled}
      onClick={(e) => { e.stopPropagation(); if (!disabled) onClick?.() }}
      onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !disabled) { e.preventDefault(); e.stopPropagation(); onClick?.() } }}
      className={cn("inline-flex h-7 min-w-16 shrink-0 cursor-pointer items-center justify-center rounded-full px-3.5 text-xs font-semibold transition-colors",
        quiet ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary hover:bg-primary/20",
        disabled && "cursor-not-allowed opacity-50")}>{children}</span>
  )
}

export function Tile({ it, onOpen }: { it: Item; onOpen: (get: boolean) => void }) {
  const r = it.row
  const status = r?.withdrawn ? <span className="text-destructive">Withdrawn · turned off</span> : r?.error ? <span className="text-destructive">Needs attention</span> : r ? (r.on ? "Installed" : "Installed · off") : it.tooOld ? `Needs Sqiril ${it.minSqirilVersion}` : it.author || sourceText(it.src)
  return (
    <button type="button" onClick={() => onOpen(false)} className="group flex items-center gap-3 rounded-2xl border bg-card p-3 text-left transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      <AppIcon src={it.icon} className="size-14" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-sm font-semibold">{it.name}</span>
        <span className="line-clamp-2 text-xs text-muted-foreground">{it.description}</span>
        <span className="truncate text-[11px] text-muted-foreground">{status}</span>
      </span>
      {r ? (it.update ? <Pill onClick={() => onOpen(true)}>Update</Pill> : <Pill quiet onClick={() => onOpen(false)}>Open</Pill>) : <Pill disabled={it.tooOld} onClick={() => onOpen(true)}>Get</Pill>}
    </button>
  )
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="grid gap-3"><h2 className="text-base font-semibold tracking-tight">{title}</h2>{children}</section>
}
export const GRID = "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"

/** The strip under an app's name: a few facts, each with a small label, like a store's info bar. */
export function InfoStrip({ facts }: { facts: [string, string][] }) {
  return (
    <dl className="grid grid-cols-2 divide-x overflow-hidden rounded-xl border sm:grid-cols-4">
      {facts.map(([k, v]) => <div key={k} className="grid gap-0.5 px-3 py-2 text-center"><dt className="text-[10px] tracking-wide text-muted-foreground uppercase">{k}</dt><dd className="truncate text-sm font-semibold" title={v}>{v}</dd></div>)}
    </dl>
  )
}

/** An app's own page. Actions first (get, update, on or off, remove, and its folders), then what it does, then the details. */

/** The form for an app someone built or was given: a folder with an app.json. Looking at it opens its page, like any other app. */
export function FromFolder({ open }: { open: (folder: string) => void }) {
  const [folder, setFolder] = useState("")
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-dashed p-3">
      <span className="grid size-14 shrink-0 place-items-center rounded-[22%] bg-muted"><FolderPlus className="size-6 text-muted-foreground" /></span>
      <div className="grid min-w-0 flex-1 gap-1.5">
        <span className="text-sm font-semibold">An app from a folder</span>
        <div className="flex gap-2"><Input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="Full path of the app's folder" aria-label="Full path of the app's folder" className="h-8 font-mono text-xs" /><Button size="sm" variant="outline" disabled={!folder.trim()} onClick={() => open(folder.trim())}>Look</Button></div>
        <span className="text-[11px] text-muted-foreground">Not checked by Sqiril. It can only use the folders you choose, but it can still use the internet, so only use apps you trust.</span>
      </div>
    </div>
  )
}
