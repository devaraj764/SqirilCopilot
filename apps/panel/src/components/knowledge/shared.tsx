import { Box, Building2, Compass, Database, FileText, FolderKanban, Globe, Hash, ListChecks, MapPin, Package, User } from "lucide-react"
import type { ComponentType, ReactNode } from "react"
import type { EntityType } from "@/env"

export type Row = { id: number; kind: string; title: string; url: string; text: string; created?: number; uses?: number; lastUsed?: number; byMeaning?: boolean; shelved?: number }
import type { KbEntry } from "@/env"
/** An archive entry as the cards show it. */
export const toRow = (i: KbEntry): Row => ({ id: i.id, kind: i.kind, title: i.title, url: i.url, text: i.preview, created: i.created, uses: i.use_count, lastUsed: i.last_used, shelved: i.shelved })
export type Tab = "graph" | "entities" | "relations" | "keywords" | "tasks" | "docs" | "sites" | "scheduled" | "memory"
export type Icon = ComponentType<{ className?: string }>

export const ago = (t?: number) => {
  if (!t) return ""
  const m = Math.floor((Date.now() - t) / 60000)
  if (m < 1) return "just now"
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  return d < 30 ? `${d}d ago` : new Date(t).toLocaleDateString()
}
export const until = (t: number) => {
  const m = Math.round((t - Date.now()) / 60000)
  if (m <= 0) return "due now"
  if (m < 60) return `in ${m}m`
  const h = Math.round(m / 60)
  return h < 48 ? `in ${h}h` : `in ${Math.round(h / 24)}d`
}
export const said = (p: string) => p.replace(/_/g, " ")

export const TYPES: { id: EntityType; label: string; icon: Icon; tint: string }[] = [
  { id: "person", label: "People", icon: User, tint: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  { id: "organization", label: "Organizations", icon: Building2, tint: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  { id: "place", label: "Places", icon: MapPin, tint: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  { id: "site", label: "Sites", icon: Globe, tint: "bg-sky-500/15 text-sky-600 dark:text-sky-400" },
  { id: "project", label: "Projects", icon: FolderKanban, tint: "bg-orange-500/15 text-orange-600 dark:text-orange-400" },
  { id: "product", label: "Products", icon: Package, tint: "bg-orange-500/15 text-orange-600 dark:text-orange-400" },
  { id: "topic", label: "Topics", icon: Hash, tint: "bg-pink-500/15 text-pink-600 dark:text-pink-400" },
  { id: "thing", label: "Things", icon: Box, tint: "bg-slate-500/15 text-slate-600 dark:text-slate-300" },
]
export const typeOf = (t?: string | null) => TYPES.find((x) => x.id === t) ?? TYPES[TYPES.length - 1]

export const META: Record<string, { icon: Icon; tint: string }> = {
  episode: { icon: ListChecks, tint: "bg-teal-500/15 text-teal-600 dark:text-teal-400" },
  skill: { icon: Compass, tint: "bg-orange-500/15 text-orange-600 dark:text-orange-400" },
  data: { icon: Database, tint: "bg-rose-500/15 text-rose-600 dark:text-rose-400" },
  doc: { icon: FileText, tint: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  page: { icon: Globe, tint: "bg-sky-500/15 text-sky-600 dark:text-sky-400" },
}

export function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? "bg-primary" : "bg-muted-foreground/30"}`}>
      <span className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-background shadow transition-transform ${on ? "translate-x-4" : ""}`} />
    </button>
  )
}

export function Chip({ children, active, onClick }: { children: ReactNode; active?: boolean; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className={`rounded-full border px-3 py-1 text-xs transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
      {children}
    </button>
  )
}

export function Empty({ icon: I, title, hint }: { icon: Icon; title: string; hint: string }) {
  return (
    <div className="grid place-items-center gap-1 rounded-xl border border-dashed p-8 text-center">
      <I className="mb-1 size-6 text-muted-foreground/60" />
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-sm text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}

export function Section({ icon: I, title, n, children, action }: { icon: Icon; title: string; n?: number; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        <I className="size-3.5" />{title}{n !== undefined && <span className="font-normal opacity-70">{n}</span>}
        {action && <span className="ml-auto normal-case">{action}</span>}
      </h3>
      {children}
    </section>
  )
}