import { setTabParam } from "@/lib/route"
import { ArrowLeft, Box, Brain, Building2, CalendarClock, Check, Compass, Copy, Database, Download, ExternalLink, Eye, FileText, FolderKanban, Globe, Hash, History, ListChecks, MapPin, Network, Package, Pencil, Pin, Play, Plus, RefreshCw, Search, Settings2, Shapes, Tag, Trash2, User, X } from "lucide-react"
import type { ComponentType, ReactNode } from "react"
import { useCallback, useEffect, useMemo, useState } from "react"

import { Rich } from "@/components/chat-panel"
import { cn } from "@/lib/utils"
import { MyFilesSection } from "@/components/my-files-page"
import { HybridBrain } from "@/components/hybrid-brain"
import { Select } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { EntityType, KbEntry, MemEntity, MemEntityDetail, MemKeyword, MemRelation, ScheduledTask, PageWatch } from "@/env"
import { Tip } from "@/components/ui/tooltip"
import { Ctx, type CtxItem } from "@/components/ui/context-menu"

type Row = { id: number; kind: string; title: string; url: string; text: string; created?: number; uses?: number; lastUsed?: number; byMeaning?: boolean }
type Tab = "entities" | "relations" | "keywords" | "tasks" | "docs" | "sites" | "scheduled" | "memory"
type Icon = ComponentType<{ className?: string }>

const ago = (t?: number) => {
  if (!t) return ""
  const m = Math.floor((Date.now() - t) / 60000)
  if (m < 1) return "just now"
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  return d < 30 ? `${d}d ago` : new Date(t).toLocaleDateString()
}
const until = (t: number) => {
  const m = Math.round((t - Date.now()) / 60000)
  if (m <= 0) return "due now"
  if (m < 60) return `in ${m}m`
  const h = Math.round(m / 60)
  return h < 48 ? `in ${h}h` : `in ${Math.round(h / 24)}d`
}
const said = (p: string) => p.replace(/_/g, " ")

const TYPES: { id: EntityType; label: string; icon: Icon; tint: string }[] = [
  { id: "person", label: "People", icon: User, tint: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  { id: "organization", label: "Organizations", icon: Building2, tint: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  { id: "place", label: "Places", icon: MapPin, tint: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  { id: "site", label: "Sites", icon: Globe, tint: "bg-sky-500/15 text-sky-600 dark:text-sky-400" },
  { id: "project", label: "Projects", icon: FolderKanban, tint: "bg-orange-500/15 text-orange-600 dark:text-orange-400" },
  { id: "product", label: "Products", icon: Package, tint: "bg-orange-500/15 text-orange-600 dark:text-orange-400" },
  { id: "topic", label: "Topics", icon: Hash, tint: "bg-pink-500/15 text-pink-600 dark:text-pink-400" },
  { id: "thing", label: "Things", icon: Box, tint: "bg-slate-500/15 text-slate-600 dark:text-slate-300" },
]
const typeOf = (t?: string | null) => TYPES.find((x) => x.id === t) ?? TYPES[TYPES.length - 1]

const META: Record<string, { icon: Icon; tint: string }> = {
  episode: { icon: ListChecks, tint: "bg-teal-500/15 text-teal-600 dark:text-teal-400" },
  skill: { icon: Compass, tint: "bg-orange-500/15 text-orange-600 dark:text-orange-400" },
  data: { icon: Database, tint: "bg-rose-500/15 text-rose-600 dark:text-rose-400" },
  doc: { icon: FileText, tint: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  page: { icon: Globe, tint: "bg-sky-500/15 text-sky-600 dark:text-sky-400" },
}

function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? "bg-primary" : "bg-muted-foreground/30"}`}>
      <span className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-background shadow transition-transform ${on ? "translate-x-4" : ""}`} />
    </button>
  )
}

function Chip({ children, active, onClick }: { children: ReactNode; active?: boolean; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className={`rounded-full border px-3 py-1 text-xs transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
      {children}
    </button>
  )
}

function Empty({ icon: I, title, hint }: { icon: Icon; title: string; hint: string }) {
  return (
    <div className="grid place-items-center gap-1 rounded-xl border border-dashed p-8 text-center">
      <I className="mb-1 size-6 text-muted-foreground/60" />
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-sm text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}

function Section({ icon: I, title, n, children, action }: { icon: Icon; title: string; n?: number; children: ReactNode; action?: ReactNode }) {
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

/** A small entity name with its type icon; opens the entity when clicked. */
function EntityTag({ id, name, type, onOpen }: { id: number; name: string; type?: string | null; onOpen?: (id: number) => void }) {
  const t = typeOf(type)
  return (
    <button type="button" onClick={() => onOpen?.(id)} disabled={!onOpen}
      className={`inline-flex max-w-[14rem] items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium ${t.tint} ${onOpen ? "hover:brightness-95" : "cursor-default"}`}>
      <t.icon className="size-3 shrink-0" /><span className="truncate">{name}</span>
    </button>
  )
}

/* ---------- relations ---------- */

function RelationRow({ r, onOpen, onChanged, onMsg, hideSubject }: { r: MemRelation; onOpen?: (id: number) => void; onChanged: () => void; onMsg: (m: string) => void; hideSubject?: boolean }) {
  const [editing, setEditing] = useState<string | null>(null)
  const [past, setPast] = useState<{ id: number; text: string; created: number }[] | null>(null)
  const save = async () => { if (editing === null) return; const x = await window.sqiril.memEditRelation(r.id, editing); if (x.ok) { setEditing(null); onChanged() } else onMsg(x.error ?? "Could not save") }
  const how = r.source === "inferred" ? "Guessed from how you work" : "You said"
  const info = [how, r.use_count ? `used ${r.use_count}×${r.last_used ? `, last ${ago(r.last_used)}` : ""}` : "not used yet", r.expires ? `until ${new Date(r.expires).toLocaleDateString()}` : ""].filter(Boolean).join(" · ")
  const menu: CtxItem[] = [
    { label: "Edit", icon: Pencil, onSelect: () => setEditing(r.text) },
    { label: r.pinned ? "Stop always using this" : "Always use this", icon: Pin, onSelect: async () => { await window.sqiril.memPinRelation(r.id, !r.pinned); onChanged() } },
    { label: "Copy text", icon: Copy, onSelect: () => { navigator.clipboard?.writeText(r.text).catch(() => {}) } },
    "separator", { label: "Forget this", icon: Trash2, destructive: true, onSelect: async () => { await window.sqiril.memDeleteRelation(r.id); onChanged() } },
  ]
  return (
    <Ctx items={menu}>
      <div className="group rounded-xl border bg-card p-3">
        <div className="flex items-start gap-3">
          <div className="grid min-w-0 flex-1 gap-1">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {!hideSubject && <EntityTag id={r.subj} name={r.subj_name} type={r.subj_type} onOpen={onOpen} />}
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{said(r.pred)}</span>
              {r.obj ? <EntityTag id={r.obj} name={r.obj_name ?? ""} type={r.obj_type} onOpen={onOpen} /> : <span className="truncate text-muted-foreground">“{r.value}”</span>}
            </div>
            <span className="text-sm">{r.text}</span>
            <span className="text-[11px] text-muted-foreground/80">{ago(r.updated)} · {info}</span>
          </div>
          {!!r.pinned && <Tip label="Always used"><Pin className="mt-1 size-3.5 shrink-0 fill-current text-amber-500" /></Tip>}
          <div className="flex shrink-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            {r.source === "inferred" && <Tip label="That's right"><Button variant="ghost" size="icon-sm" aria-label="Confirm" onClick={async () => { await window.sqiril.memEditRelation(r.id, r.text); onChanged() }}><Check /></Button></Tip>}
            <Tip label="Edit"><Button variant="ghost" size="icon-sm" aria-label="Edit" onClick={() => setEditing(r.text)}><Pencil /></Button></Tip>
            <Tip label={r.pinned ? "Stop always using this" : "Always use this"}><Button variant="ghost" size="icon-sm" aria-label="Pin" onClick={async () => { await window.sqiril.memPinRelation(r.id, !r.pinned); onChanged() }}><Pin /></Button></Tip>
            <Tip label="Earlier values"><Button variant="ghost" size="icon-sm" aria-label="History" onClick={async () => setPast(past ? null : await window.sqiril.memRelationHistory(r.id))}><History /></Button></Tip>
            <Tip label="Forget this"><Button variant="ghost" size="icon-sm" aria-label="Forget" onClick={async () => { await window.sqiril.memDeleteRelation(r.id); onChanged() }}><Trash2 /></Button></Tip>
          </div>
        </div>
        {editing !== null && (
          <div className="mt-3 flex gap-2">
            <Input autoFocus value={editing} onChange={(e) => setEditing(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setEditing(null) }} />
            <Button size="sm" onClick={save} disabled={!editing.trim()}>Save</Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
          </div>
        )}
        {past && (
          <div className="mt-3 grid gap-1 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
            {past.length === 0 ? "Nothing earlier: this has not changed." : past.map((p) => <span key={p.id}>{ago(p.created)}: {p.text}</span>)}
          </div>
        )}
      </div>
    </Ctx>
  )
}

/** Add a relation: subject, relation, and an object (a thing) or a value (a description). */
function AddRelation({ subject, onDone, onMsg }: { subject?: string; onDone: () => void; onMsg: (m: string) => void }) {
  const [subj, setSubj] = useState(subject ?? "You")
  const [pred, setPred] = useState("")
  const [obj, setObj] = useState("")
  const [type, setType] = useState<EntityType | "value">("thing")
  const save = async () => {
    if (!pred.trim() || !obj.trim()) return
    const r = await window.sqiril.memRelate(type === "value" ? { subject: subj, relation: pred, value: obj } : { subject: subj, relation: pred, object: obj, objectType: type })
    if (r.ok) { setPred(""); setObj(""); onDone() } else onMsg(r.error ?? "Could not save")
  }
  return (
    <div className="grid gap-2 rounded-xl border bg-card p-3 sm:grid-cols-[1fr_1fr_1fr_auto_auto]">
      <Input value={subj} onChange={(e) => setSubj(e.target.value)} placeholder="Subject (You)" disabled={!!subject} />
      <Input value={pred} onChange={(e) => setPred(e.target.value)} placeholder="Relation, e.g. works at" />
      <Input value={obj} onChange={(e) => setObj(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save() }} placeholder={type === "value" ? "Value, e.g. short answers" : "Object, e.g. Acme"} />
      <Select<EntityType | "value"> aria-label="Type" value={type} onValueChange={setType} className="text-xs" options={[...TYPES.map((t) => ({ value: t.id as EntityType | "value", label: t.label.replace(/s$/, "").replace(/ie$/, "y") })), { value: "value", label: "Plain value" }]} />
      <Button onClick={save} disabled={!pred.trim() || !obj.trim()}><Plus />Add</Button>
    </div>
  )
}

/* ---------- archive items ---------- */

function Card({ r, onDelete, onMsg, onChanged }: { r: Row; onDelete: (id: number) => void; onMsg: (m: string) => void; onChanged?: () => void }) {
  const m = META[r.kind] ?? META.doc
  const I = m.icon
  const isDoc = r.kind === "doc" || r.kind === "data" || r.kind === "page"
  const [open, setOpen] = useState<string | null>(null)
  const [md, setMd] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const toggle = async () => { if (!isDoc) return; if (open !== null) setOpen(null); else { const g = await window.sqiril.kbGet(r.id); setMd(r.kind !== "page" && !/\.(csv|tsv|json|ya?ml|xml|html?|log|js|ts|py|sh)$/i.test(r.title)); setOpen(g?.content ?? "") } }
  const save = async () => { const x = await window.sqiril.kbExport(r.id); if (x.ok) onMsg(`Saved to ${x.path}`); else if (x.error) onMsg(x.error) }
  const saveEdit = async () => { if (editing === null) return; const x = await window.sqiril.kbEdit(r.id, editing); if (x.ok) { setEditing(null); onChanged?.() } else onMsg(x.error ?? "Could not save") }
  const plain = r.kind === "skill" || r.kind === "episode"
  const title = plain ? r.text : r.title
  const sub = r.kind === "skill" ? r.url : r.kind === "page" ? [r.url, r.text].filter(Boolean).join(" · ") : plain ? "" : r.text
  const menu: CtxItem[] = [
    ...(r.kind === "page" && r.url ? [{ label: "Open the page", icon: ExternalLink, onSelect: () => window.sqiril.go(r.url) }] : []),
    ...(isDoc && r.kind !== "page" ? [{ label: "Open in new tab", icon: ExternalLink, onSelect: () => window.sqiril.docOpen(r.id) }] : []),
    ...(isDoc ? [{ label: "Save as a file", icon: Download, onSelect: save }] : []),
    { label: "Copy text", icon: Copy, onSelect: () => { navigator.clipboard?.writeText(title).catch(() => {}) } },
    "separator", { label: "Delete", icon: Trash2, destructive: true, onSelect: () => onDelete(r.id) },
  ]
  return (
    <Ctx items={menu}>
    <div className="group rounded-xl border bg-card p-3 transition-shadow hover:shadow-sm">
      <div className="flex items-start gap-3">
        <span className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg ${m.tint}`}><I className="size-4" /></span>
        <button type="button" onClick={toggle} className={`grid min-w-0 flex-1 gap-0.5 text-left ${isDoc ? "" : "cursor-default!"}`}>
          <span className={`text-sm ${plain ? "" : "truncate font-medium"}`}>{title}{r.byMeaning && <span title="No word matched. Found because the meaning is close." className="ml-2 rounded-full bg-primary/10 px-1.5 py-0.5 align-middle text-[10px] font-medium text-primary">by meaning</span>}</span>
          {sub && <span className="line-clamp-2 text-xs text-muted-foreground">{open !== null ? "Click to close" : sub}</span>}
          {r.created ? <span className="text-[11px] text-muted-foreground/80">{ago(r.created)}{r.kind === "data" ? " · collected from a site" : ""}{r.uses ? ` · used ${r.uses}×` : ""}</span> : null}
        </button>
        <div className="flex shrink-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {r.kind === "episode" && <Tip label="Edit"><Button variant="ghost" size="icon-sm" aria-label="Edit" onClick={() => setEditing(r.text)}><Pencil /></Button></Tip>}
          {r.kind === "page" && r.url && <Tip label="Open the page"><Button variant="ghost" size="icon-sm" aria-label="Open page" onClick={() => window.sqiril.go(r.url)}><ExternalLink /></Button></Tip>}
          {isDoc && r.kind !== "page" && <Tip label="Open in new tab"><Button variant="ghost" size="icon-sm" aria-label="Open in new tab" onClick={() => window.sqiril.docOpen(r.id)}><ExternalLink /></Button></Tip>}
          {isDoc && <Tip label="Save as a file"><Button variant="ghost" size="icon-sm" aria-label="Save as file" onClick={save}><Download /></Button></Tip>}
          <Tip label="Delete"><Button variant="ghost" size="icon-sm" aria-label="Delete" onClick={() => onDelete(r.id)}><Trash2 /></Button></Tip>
        </div>
      </div>
      {editing !== null && (
        <div className="mt-3 flex gap-2">
          <Input autoFocus value={editing} onChange={(e) => setEditing(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") saveEdit(); if (e.key === "Escape") setEditing(null) }} />
          <Button size="sm" onClick={saveEdit} disabled={!editing.trim()}>Save</Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
        </div>
      )}
      {open !== null && isDoc && r.kind !== "page" && (
        <div className="mt-3 flex gap-1 text-xs">
          <button type="button" onClick={() => setMd(true)} className={`rounded-full px-2.5 py-0.5 ${md ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:text-foreground"}`}>Preview</button>
          <button type="button" onClick={() => setMd(false)} className={`rounded-full px-2.5 py-0.5 ${!md ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:text-foreground"}`}>Raw text</button>
        </div>
      )}
      {open !== null && (md
        ? <div className="mt-3 max-h-[28rem] overflow-auto rounded-lg bg-muted/60 p-4 text-sm"><Rich text={open} /></div>
        : <pre className="mt-3 max-h-80 overflow-auto rounded-lg bg-muted p-3 text-xs break-words whitespace-pre-wrap">{open}</pre>)}
    </div>
    </Ctx>
  )
}

const hostOf = (r: Row) => {
  try { return new URL(/^https?:/i.test(r.url) ? r.url : "https://" + r.url).hostname.replace(/^www\./, "") } catch { return "" }
}

// Everything Sqiril Copilot knows about one website: how it works, pages saved from it, data collected from it.
function SiteCard({ host, rows, onDelete, onMsg, onForget }: { host: string; rows: Row[]; onDelete: (id: number) => void; onMsg: (m: string) => void; onForget: (ids: number[]) => void }) {
  const [open, setOpen] = useState(false)
  const tips = rows.filter((r) => r.kind === "skill").length
  const pages = rows.filter((r) => r.kind === "page").length
  const other = rows.length - tips - pages
  const last = Math.max(...rows.map((r) => r.created ?? 0))
  const parts = [tips && `${tips} tip${tips === 1 ? "" : "s"}`, pages && `${pages} saved page${pages === 1 ? "" : "s"}`, other && `${other} other`].filter(Boolean).join(" · ")
  const summary = rows.filter((r) => r.kind === "skill").sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).slice(0, 2).map((r) => (r.text || r.title || "").replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "")).filter(Boolean).join(". ")
  const menu: CtxItem[] = [
    { label: "Open site", icon: ExternalLink, onSelect: () => window.sqiril.go("https://" + host) },
    { label: "Copy site address", icon: Copy, onSelect: () => { navigator.clipboard?.writeText(host).catch(() => {}) } },
    "separator", { label: "Forget this site", icon: Trash2, destructive: true, onSelect: () => onForget(rows.map((r) => r.id)) },
  ]
  return (
    <Ctx items={menu}>
    <div className="group rounded-xl border bg-card p-3">
      <div className="flex items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400"><Globe className="size-4" /></span>
        <button type="button" onClick={() => setOpen((o) => !o)} className="grid min-w-0 flex-1 gap-0.5 text-left">
          <span className="truncate text-sm font-medium">{host}</span>
          <span className="truncate text-xs text-muted-foreground">{parts}{last ? ` · ${ago(last)}` : ""}</span>
          {summary && <span className={open ? "text-xs" : "line-clamp-2 text-xs"}>{summary}.</span>}
        </button>
        <div className="flex shrink-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          <Tip label="Open site"><Button variant="ghost" size="icon-sm" aria-label="Open site" onClick={() => window.sqiril.go("https://" + host)}><ExternalLink /></Button></Tip>
          <Tip label="Forget this site"><Button variant="ghost" size="icon-sm" aria-label="Forget this site" onClick={() => onForget(rows.map((r) => r.id))}><Trash2 /></Button></Tip>
        </div>
      </div>
      {open && <div className="mt-3 grid gap-2 border-t pt-3">{rows.map((r) => <Card key={r.id} r={r} onDelete={onDelete} onMsg={onMsg} />)}</div>}
    </div>
    </Ctx>
  )
}

/* ---------- entities ---------- */

function EntityCard({ e, onOpen }: { e: MemEntity; onOpen: (id: number) => void }) {
  const t = typeOf(e.type)
  const parts = [e.relations && `${e.relations} relation${e.relations === 1 ? "" : "s"}`, e.keywords && `${e.keywords} keyword${e.keywords === 1 ? "" : "s"}`, e.items && `${e.items} item${e.items === 1 ? "" : "s"}`].filter(Boolean).join(" · ")
  return (
    <button type="button" onClick={() => onOpen(e.id)} className="flex items-center gap-3 rounded-xl border bg-card p-3 text-left transition-shadow hover:shadow-sm">
      <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${t.tint}`}><t.icon className="size-4" /></span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-sm font-medium">{e.name}</span>
        <span className="truncate text-xs text-muted-foreground">{parts || "nothing linked yet"}{e.aliases ? ` · also ${e.aliases.split(",").slice(0, 2).join(", ")}` : ""}</span>
      </span>
    </button>
  )
}

function EntityView({ id, onBack, onOpen, onMsg, onChanged }: { id: number; onBack: () => void; onOpen: (id: number) => void; onMsg: (m: string) => void; onChanged: () => void }) {
  const [d, setD] = useState<MemEntityDetail | null | undefined>(undefined)
  const [rename, setRename] = useState<string | null>(null)
  const [kw, setKw] = useState("")
  const [adding, setAdding] = useState(false)
  const load = useCallback(() => window.sqiril.memEntity(id).then(setD), [id])
  useEffect(() => { load() }, [load])
  const changed = () => { load(); onChanged() }
  if (d === undefined) return null
  if (!d) return <div className="grid gap-3"><Button variant="ghost" size="sm" className="justify-self-start" onClick={onBack}><ArrowLeft />Back</Button><Empty icon={Shapes} title="This was removed" hint="It may have been joined with another entity or forgotten." /></div>
  const t = typeOf(d.type)
  const you = d.id === 1
  const saveName = async (type?: EntityType) => {
    const r = await window.sqiril.memRenameEntity(d.id, rename ?? d.name, type ?? d.type)
    if (!r.ok) { onMsg(r.error ?? "Could not rename"); return }
    setRename(null)
    if (r.id && r.id !== d.id) { onMsg("Joined with an entity of that name"); onOpen(r.id) } else changed()
  }
  const addKw = async () => { if (!kw.trim()) return; const r = await window.sqiril.memAddKeyword(d.id, kw); if (r.ok) { setKw(""); changed() } else onMsg(r.error ?? "Could not add") }
  const del = async () => {
    if (!window.confirm(`Forget “${d.name}” and everything said about it? Earlier tasks and documents stay.`)) return
    const r = await window.sqiril.memDeleteEntity(d.id)
    if (r.ok) { onChanged(); onBack() } else onMsg(r.error ?? "Could not delete")
  }
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Tip label="Back"><Button variant="ghost" size="icon-sm" aria-label="Back" onClick={onBack}><ArrowLeft /></Button></Tip>
        <span className={`grid size-10 place-items-center rounded-xl ${t.tint}`}><t.icon className="size-5" /></span>
        {rename !== null ? (
          <div className="flex flex-1 gap-2">
            <Input autoFocus value={rename} onChange={(e) => setRename(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") saveName(); if (e.key === "Escape") setRename(null) }} />
            <Button size="sm" onClick={() => saveName()}>Save</Button>
          </div>
        ) : (
          <div className="grid min-w-0 flex-1 gap-0.5">
            <h2 className="truncate text-lg font-semibold">{d.name}</h2>
            <span className="text-xs text-muted-foreground">{you ? "Everything Sqiril Copilot knows about you" : `${t.label.replace(/s$/, "").replace(/ie$/, "y")} · added ${ago(d.created)}`}{d.aliases ? ` · also called ${d.aliases.split(",").join(", ")}` : ""}{d.use_count ? ` · used ${d.use_count}×` : ""}</span>
          </div>
        )}
        {!you && rename === null && (
          <>
            <Select<EntityType> aria-label="Type" size="sm" value={d.type} onValueChange={(v) => saveName(v)} options={TYPES.map((x) => ({ value: x.id as EntityType, label: x.label.replace(/s$/, "").replace(/ie$/, "y") }))} />
            <Tip label="Rename"><Button variant="ghost" size="icon-sm" aria-label="Rename" onClick={() => setRename(d.name)}><Pencil /></Button></Tip>
            <Tip label="Forget this"><Button variant="ghost" size="icon-sm" aria-label="Forget" onClick={del}><Trash2 /></Button></Tip>
          </>
        )}
      </div>

      <Section icon={Network} title="Relations" n={d.relations.length} action={<Button variant="ghost" size="sm" onClick={() => setAdding((a) => !a)}>{adding ? <X /> : <Plus />}{adding ? "Cancel" : "Add"}</Button>}>
        {adding && <AddRelation subject={d.name} onDone={() => { setAdding(false); changed() }} onMsg={onMsg} />}
        {d.relations.length === 0 ? <Empty icon={Network} title="No relations yet" hint={you ? "Mention what you like, where you work or who you work with, and Sqiril Copilot links it here." : "Nothing is linked to this yet."} />
          : <div className="grid gap-2">{d.relations.map((r) => <RelationRow key={r.id} r={r} onOpen={(x) => x !== d.id && onOpen(x)} onChanged={changed} onMsg={onMsg} />)}</div>}
      </Section>

      {!you && (
        <Section icon={Tag} title="Keywords" n={d.keywords.length}>
          <p className="text-xs text-muted-foreground">When a task uses one of these words, Sqiril Copilot thinks of {d.name}, even if it is not named.</p>
          <div className="flex flex-wrap items-center gap-1.5">
            {d.keywords.map((k) => (
              <span key={k.word} className="inline-flex items-center gap-1 rounded-full border bg-card py-0.5 pr-1 pl-2.5 text-xs">
                {k.word}
                <button type="button" aria-label={`Remove ${k.word}`} onClick={async () => { await window.sqiril.memRemoveKeyword(d.id, k.word); changed() }} className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-3" /></button>
              </span>
            ))}
            <Input value={kw} onChange={(e) => setKw(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addKw() }} placeholder="Add keywords, comma separated" className="h-7 w-56 text-xs" />
          </div>
        </Section>
      )}

      {!you && d.items.length > 0 && (
        <Section icon={ListChecks} title="Earlier tasks and saved items" n={d.items.length}>
          <div className="grid gap-2">{d.items.map((i) => <Card key={i.id} r={{ id: i.id, kind: i.kind, title: i.title, url: i.url, text: i.title, created: i.created }} onDelete={async (x) => { await window.sqiril.kbDelete(x); changed() }} onMsg={onMsg} onChanged={changed} />)}</div>
        </Section>
      )}
    </div>
  )
}

/* ---------- reminders ---------- */

function Scheduled({ onMsg }: { onMsg: (m: string) => void }) {
  const [list, setList] = useState<ScheduledTask[]>([])
  const [goal, setGoal] = useState("")
  const [every, setEvery] = useState("daily")
  const load = useCallback(() => window.sqiril.scheduleList().then(setList), [])
  useEffect(() => { load(); const off = window.sqiril.onScheduleChanged(load); const t = setInterval(load, 30000); return () => { off(); clearInterval(t) } }, [load])
  const add = async () => { if (!goal.trim()) return; const r = await window.sqiril.scheduleAdd(goal, every); if (r.ok) { setGoal(""); load() } else onMsg(r.error ?? "Could not add") }
  return (
    <div className="grid gap-3">
      <div className="flex gap-2 rounded-xl border bg-card p-3">
        <Input value={goal} onChange={(e) => setGoal(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add() }} placeholder="Remind me to…, e.g. check my GitHub notifications" />
        <Select aria-label="How often" className="text-xs" value={every} onValueChange={setEvery} options={[{ value: "hourly", label: "Every hour" }, { value: "daily", label: "Every day" }, { value: "weekly", label: "Every week" }]} />
        <Button onClick={add} disabled={!goal.trim()}><Plus />Add</Button>
      </div>
      <p className="text-xs text-muted-foreground">When a reminder is due you get a notification and a Run button in the Sqiril Copilot panel. Nothing runs until you click it.</p>
      {list.length === 0 ? <Empty icon={CalendarClock} title="No reminders" hint="Add one above, or ask Sqiril Copilot “remind me every morning to check this”." /> : (
        <div className="grid gap-2">
          {list.map((t) => (
            <div key={t.id} className="group flex items-center gap-3 rounded-xl border bg-card p-3">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-400"><CalendarClock className="size-4" /></span>
              <div className="grid min-w-0 flex-1 gap-0.5">
                <span className="text-sm">{t.goal}</span>
                <span className="text-[11px] text-muted-foreground">next {until(t.next)} · {new Date(t.next).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>
              </div>
              <Select aria-label="How often" size="sm" value={t.every} onValueChange={async (v) => { await window.sqiril.scheduleUpdate(t.id, { every: v }); load() }} options={[{ value: "hourly", label: "Hourly" }, { value: "daily", label: "Daily" }, { value: "weekly", label: "Weekly" }]} />
              <Tip label="Run now (shows a Run button in the copilot panel)"><Button variant="ghost" size="icon-sm" aria-label="Run now" onClick={() => { window.sqiril.scheduleRunNow(t.id); onMsg("Ready in the Sqiril Copilot panel: press Run there"); setTimeout(load, 300) }}><Play /></Button></Tip>
              <Tip label="Delete reminder"><Button variant="ghost" size="icon-sm" aria-label="Remove" onClick={() => { window.sqiril.scheduleRemove(t.id); setTimeout(load, 300) }}><Trash2 /></Button></Tip>
            </div>
          ))}
        </div>
      )}
      <Watchers />
    </div>
  )
}

const WATCH_EVERY = [{ value: 15, label: "Every 15 min" }, { value: 60, label: "Hourly" }, { value: 360, label: "Every 6 hours" }, { value: 1440, label: "Daily" }]
const watchWhat = (w: PageWatch) => {
  const where = w.selector ? "this part" : "the page"
  return w.kind === "contains" ? `When ${where} shows “${w.text}”` : w.kind === "gone" ? `When “${w.text}” goes away` : w.kind === "below" ? `When it drops below ${w.value}` : w.kind === "above" ? `When it goes above ${w.value}` : `When ${where} changes`
}

/** Page watchers: made from right-click › Watch for changes, or by asking the Copilot ("tell me when the price drops"). */
function Watchers() {
  const [list, setList] = useState<PageWatch[]>([])
  const load = useCallback(() => window.sqiril.watchList().then(setList), [])
  useEffect(() => { load(); const off = window.sqiril.onWatchChanged(load); const t = setInterval(load, 30000); return () => { off(); clearInterval(t) } }, [load])
  const host = (u: string) => { try { return new URL(u).host } catch { return u } }
  return (
    <div className="mt-4 grid gap-2">
      <span className="text-sm font-medium">Page watchers</span>
      <p className="text-xs text-muted-foreground">Checked in the background without AI, with your sign-ins. You get a notification when something changes. Right-click a page › Watch for changes, or ask Sqiril Copilot “tell me when this price drops below 2,000”.</p>
      {list.length === 0 ? <Empty icon={Eye} title="No page watchers" hint="Right-click a price or a part of a page › Watch for changes." /> : list.map((w) => (
        <div key={w.id} className="group flex items-center gap-3 rounded-xl border bg-card p-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-orange-500/15 text-orange-600 dark:text-orange-400"><Eye className="size-4" /></span>
          <div className="grid min-w-0 flex-1 gap-0.5">
            <button type="button" className="truncate text-left text-sm hover:underline" onClick={() => window.sqiril.go(w.url)}>{w.title || host(w.url)}</button>
            <span className="truncate text-[11px] text-muted-foreground">{watchWhat(w)} · {host(w.url)}{w.number != null && (w.kind === "below" || w.kind === "above") ? ` · now ${w.number}` : ""} · {w.checked ? `checked ${new Date(w.checked).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : "not checked yet"}</span>
            {w.error && <span className="truncate text-[11px] text-destructive">{w.error}</span>}
          </div>
          <Select aria-label="How often" size="sm" value={w.every} onValueChange={async (v) => { await window.sqiril.watchUpdate(w.id, { every: v }); load() }} options={WATCH_EVERY} />
          <Tip label="Check now"><Button variant="ghost" size="icon-sm" aria-label="Check now" onClick={() => window.sqiril.watchCheckNow(w.id)}><RefreshCw /></Button></Tip>
          <Tip label="Stop watching"><Button variant="ghost" size="icon-sm" aria-label="Remove" onClick={() => { window.sqiril.watchRemove(w.id); setTimeout(load, 300) }}><Trash2 /></Button></Tip>
        </div>
      ))}
    </div>
  )
}

/* ---------- pages ---------- */

// One document on its own page (/brain/doc/ID): opened from the "Open in new tab" button.
function DocPage({ id }: { id: number }) {
  const [doc, setDoc] = useState<{ title: string; content: string; kind: string } | null | undefined>(undefined)
  const [raw, setRaw] = useState(false)
  const [msg, setMsg] = useState("")
  useEffect(() => { window.sqiril.kbGet(id).then((d) => { setDoc(d); if (d) { document.title = d.title; setRaw(/\.(csv|tsv|json|ya?ml|xml|html?|log|js|ts|py|sh)$/i.test(d.title)) } }) }, [id])
  if (doc === undefined) return null
  if (!doc) return <div className="grid h-full place-items-center text-sm text-muted-foreground">This document was deleted or does not exist.</div>
  return (
    <div className="h-full overflow-auto bg-background">
      <div className="mx-auto grid max-w-3xl gap-4 px-6 py-8">
        <div className="flex items-center gap-2 border-b pb-3">
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">{doc.title}</h1>
          <div className="flex gap-1 text-xs">
            <button type="button" onClick={() => setRaw(false)} className={`rounded-full px-2.5 py-0.5 ${!raw ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:text-foreground"}`}>Preview</button>
            <button type="button" onClick={() => setRaw(true)} className={`rounded-full px-2.5 py-0.5 ${raw ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:text-foreground"}`}>Raw text</button>
          </div>
          <Button variant="outline" size="sm" onClick={async () => { const x = await window.sqiril.kbExport(id); setMsg(x.ok ? `Saved to ${x.path}` : x.error ?? "") }}><Download />Save as file</Button>
        </div>
        {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
        {raw ? <pre className="overflow-auto rounded-lg bg-muted p-3 text-xs break-words whitespace-pre-wrap">{doc.content}</pre> : <div className="text-sm"><Rich text={doc.content} /></div>}
      </div>
    </div>
  )
}

export function KnowledgePanel() {
  const m = /^\/brain\/doc\/(\d+)\/?$/.exec(location.pathname)
  return m ? <div className="h-screen overflow-auto bg-background text-foreground"><div className="mx-auto max-w-3xl p-6 pt-8"><DocPage id={Number(m[1])} /></div></div> : <KnowledgeHome />
}

const dayOf = (t?: number) => {
  if (!t) return ""
  const d = new Date(t), today = new Date()
  const diff = Math.floor((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000)
  return diff === 0 ? "Today" : diff === 1 ? "Yesterday" : diff < 7 ? d.toLocaleDateString([], { weekday: "long" }) : d.toLocaleDateString([], { day: "numeric", month: "long", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" })
}

function KnowledgeHome() {
  const [items, setItems] = useState<KbEntry[]>([])
  const [ents, setEnts] = useState<MemEntity[]>([])
  const [rels, setRels] = useState<MemRelation[]>([])
  const [kws, setKws] = useState<MemKeyword[]>([])
  const [last, setLast] = useState<Awaited<ReturnType<typeof window.sqiril.memLastRecall>> | null>(null)
  const [q, setQ] = useState("")
  const [hits, setHits] = useState<Awaited<ReturnType<typeof window.sqiril.memSearch>> | null>(null)
  const [tab, setTab] = useState<Tab>(() => { const t = new URLSearchParams(location.search).get("tab"); return (["entities", "relations", "keywords", "tasks", "docs", "sites", "scheduled", "memory"] as string[]).includes(t ?? "") ? (t as Tab) : "entities" })
  useEffect(() => { setTabParam(tab === "entities" ? null : tab) }, [tab])
  const [typeFilter, setTypeFilter] = useState<EntityType | "all">("all")
  const [open, setOpen] = useState<number | null>(null)
  const [fact, setFact] = useState("")
  const [adding, setAdding] = useState(false)
  const [addRel, setAddRel] = useState(false)
  const [msg, setMsg] = useState("")
  const [learn, setLearn] = useState<boolean | null>(null)
  const [pagesOn, setPagesOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    window.sqiril.kbList().then(setItems)
    window.sqiril.memEntities().then(setEnts)
    window.sqiril.memRelations().then(setRels)
    window.sqiril.memKeywords().then(setKws)
    window.sqiril.memLastRecall().then(setLast)
  }, [])
  useEffect(() => {
    load()
    window.sqiril.getSettings().then((s) => { setLearn(s.learnFromChats); setPagesOn(s.rememberPages) })
    const t = setInterval(load, 4000) // new things Sqiril Copilot learns in the chat show up here
    return () => clearInterval(t)
  }, [load])

  useEffect(() => {
    if (!q.trim()) { setHits(null); return }
    const t = setTimeout(() => window.sqiril.memSearch(q).then(setHits), 150)
    return () => clearTimeout(t)
  }, [q, rels.length, items.length])

  const rows: Row[] = useMemo(() => items.map((i) => ({ id: i.id, kind: i.kind, title: i.title, url: i.url, text: i.preview, created: i.created, uses: i.use_count, lastUsed: i.last_used })), [items])
  const tasks = rows.filter((r) => r.kind === "episode")
  const docs = rows.filter((r) => r.kind === "doc" || r.kind === "data")
  const siteGroups = useMemo(() => {
    const m = new Map<string, Row[]>()
    for (const r of rows) { if (r.kind === "episode" || r.kind === "doc") continue; const h = hostOf(r); if (h) m.set(h, [...(m.get(h) ?? []), r]) }
    return [...m.entries()].map(([host, rs]) => ({ host, rows: rs.sort((a, b) => (b.created ?? 0) - (a.created ?? 0)) })).sort((a, b) => (b.rows[0].created ?? 0) - (a.rows[0].created ?? 0))
  }, [rows])
  const bySubject = useMemo(() => {
    const m = new Map<number, MemRelation[]>()
    for (const r of rels) m.set(r.subj, [...(m.get(r.subj) ?? []), r])
    return [...m.entries()].map(([id, rs]) => ({ id, name: rs[0].subj_name, type: rs[0].subj_type, rows: rs }))
  }, [rels])
  const others = ents.filter((e) => e.id !== 1)
  const types = TYPES.filter((t) => others.some((e) => e.type === t.id))
  const shown = typeFilter === "all" ? others : others.filter((e) => e.type === typeFilter)
  const tasksByDay = useMemo(() => {
    const m = new Map<string, Row[]>()
    for (const r of tasks) { const d = dayOf(r.created); m.set(d, [...(m.get(d) ?? []), r]) }
    return [...m.entries()]
  }, [tasks])

  const tabs: { id: Tab; label: string; icon: Icon; n?: number }[] = [
    { id: "entities", label: "Entities", icon: Shapes, n: others.length },
    { id: "relations", label: "Relations", icon: Network, n: rels.length },
    { id: "keywords", label: "Keywords", icon: Tag, n: kws.length },
    { id: "tasks", label: "Earlier tasks", icon: ListChecks, n: tasks.length },
    { id: "docs", label: "Documents", icon: FileText, n: docs.length },
    { id: "sites", label: "Sites", icon: Globe, n: siteGroups.length },
    { id: "scheduled", label: "Reminders & watchers", icon: CalendarClock },
    { id: "memory", label: "Memory settings", icon: Settings2 },
  ]

  const toggleLearn = async (on: boolean) => { setLearn(on); await window.sqiril.setSettings({ learnFromChats: on }) }
  const togglePages = async (on: boolean) => { setPagesOn(on); await window.sqiril.setSettings({ rememberPages: on }) }
  const tidy = async () => {
    setBusy(true); setMsg("Tidying…")
    const r = await window.sqiril.kbTidy()
    setBusy(false)
    const n = (x: number | undefined, one: string, many: string) => (x ? `${x} ${x === 1 ? one : many}` : "")
    setMsg(r.ok ? [n(r.joined, "entity joined with its twin", "entities joined with their twins"), n(r.merged, "duplicate relation merged", "duplicate relations merged"), n(r.faded, "unconfirmed guess dropped", "unconfirmed guesses dropped"), n(r.habits, "habit noticed", "habits noticed"), n(r.dropped, "unused entity removed", "unused entities removed")].filter(Boolean).join(" · ") || "Already tidy" : r.error ?? "Could not tidy")
    load()
  }
  const addFact = async () => {
    if (!fact.trim()) return
    const r = await window.sqiril.memRemember(fact)
    if (r.ok) { setFact(""); setAdding(false); setMsg("Remembered. Sqiril Copilot will link it up after your next chat, or add a relation below."); load() } else setMsg(r.error ?? "Could not save")
  }
  const savePage = async () => {
    const r = await window.sqiril.kbSavePage()
    setMsg(r.ok ? `Saved "${r.title}"` : r.error ?? "Open a web page in another tab first")
    if (r.ok) load()
  }
  const remove = async (id: number) => { await window.sqiril.kbDelete(id); load() }
  const forget = async (ids: number[]) => {
    if (!window.confirm(`Forget everything Sqiril Copilot knows about this site (${ids.length} item${ids.length === 1 ? "" : "s"})?`)) return
    for (const id of ids) await window.sqiril.kbDelete(id)
    load()
  }
  const clearAll = async () => {
    if (!window.confirm("Delete everything Sqiril Copilot knows? This can't be undone.")) return
    await window.sqiril.kbClear(); setMsg("Cleared"); load()
  }
  const openEntity = (id: number) => { setOpen(id); setQ("") }
  const fresh = !!last && !!last.at && Date.now() - last.at < 3 * 86400000 && last.relations.length + last.items.length > 0

  return (
    <div className="flex h-screen min-h-0 w-full bg-background text-sm text-foreground">
      <aside className="flex w-60 shrink-0 flex-col gap-0.5 overflow-auto border-r bg-muted/30 p-3">
        <h2 className="flex items-center gap-2 px-3 pt-2 pb-3 text-lg font-semibold"><Brain className="size-5 text-primary" />Brain</h2>
        {tabs.map((t) => (
          <button key={t.id} type="button" onClick={() => { setOpen(null); setQ(""); setTab(t.id) }}
            className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors", tab === t.id && !hits && open === null ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:bg-background/60 hover:text-foreground")}>
            <t.icon className="size-4" /><span className="flex-1">{t.label}</span>{t.n !== undefined && <span className="text-xs tabular-nums opacity-70">{t.n}</span>}
          </button>
        ))}
      </aside>
      <div className="min-w-0 flex-1 overflow-auto px-10 py-8">
      <div className="mx-auto grid max-w-5xl gap-5">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-11 place-items-center rounded-2xl bg-primary/10 text-primary"><Brain className="size-6" /></span>
        <div className="grid flex-1 gap-0.5">
          <h1 className="text-xl leading-tight font-semibold">Brain</h1>
          <p className="text-xs text-muted-foreground">
            {others.length} entities · {rels.length} relations · {kws.length} keywords · {items.length} saved items · stored only on this computer
            {learn === false && <span className="text-amber-600 dark:text-amber-400"> · learning is off</span>}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={savePage}><Globe />Save current page</Button>
        <Button size="sm" onClick={() => setAdding((a) => !a)}>{adding ? <X /> : <Plus />}{adding ? "Cancel" : "Remember something"}</Button>
      </div>

      {adding && (
        <div className="flex gap-2 rounded-xl border bg-card p-3">
          <Input autoFocus value={fact} onChange={(e) => setFact(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addFact(); if (e.key === "Escape") setAdding(false) }} placeholder="e.g. I prefer window seats, I work at Acme…" />
          <Button onClick={addFact} disabled={!fact.trim()}>Save</Button>
        </div>
      )}

      {msg && (
        <div className="flex items-center justify-between rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
          <span className="truncate">{msg}</span>
          <Tip label="Dismiss"><button type="button" aria-label="Dismiss" onClick={() => setMsg("")}><X className="size-3.5" /></button></Tip>
        </div>
      )}

      {/* What the last task was given, so a wrong memory can be fixed right away */}
      {fresh && last && open === null && !hits && (
        <div className="grid gap-2 rounded-xl border border-primary/20 bg-primary/5 p-3">
          <span className="text-xs text-muted-foreground">Used in your last task <span className="text-foreground">“{last.goal.slice(0, 80)}{last.goal.length > 80 ? "…" : ""}”</span> · {ago(last.at)}</span>
          <div className="flex flex-wrap gap-1.5">
            {last.relations.map((r) => (
              <span key={r.id} className="inline-flex items-center gap-1 rounded-full border bg-background py-0.5 pr-1 pl-2.5 text-xs">
                {r.text}
                <Tip label="Wrong: forget it"><button type="button" aria-label="Forget" onClick={async () => { await window.sqiril.memDeleteRelation(r.id); load() }} className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive"><X className="size-3" /></button></Tip>
              </span>
            ))}
            {last.items.map((i) => <span key={i.id} className="rounded-full border bg-background px-2.5 py-0.5 text-xs text-muted-foreground">{i.title}</span>)}
          </div>
        </div>
      )}

      {/* Search + tabs */}
      {open === null && (
        <div className="sticky top-0 z-10 -mx-1 grid gap-3 bg-background/90 px-1 py-2 backdrop-blur">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="h-10 rounded-xl pr-9 pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people, places, relations, tasks and documents…" />
            {q && <Tip label="Clear search"><button type="button" aria-label="Clear search" onClick={() => setQ("")} className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground hover:text-foreground"><X className="size-4" /></button></Tip>}
          </div>
        </div>
      )}

      {/* Content */}
      {open !== null ? <EntityView key={open} id={open} onBack={() => setOpen(null)} onOpen={setOpen} onMsg={setMsg} onChanged={load} /> : hits ? (
        hits.entities.length + hits.relations.length + hits.items.length === 0 ? <Empty icon={Search} title="Nothing matches" hint={`No results for “${q}”. Try a different word.`} /> : (
          <div className="grid gap-5">
            {hits.entities.length > 0 && <Section icon={Shapes} title="Entities" n={hits.entities.length}><div className="flex flex-wrap gap-1.5">{hits.entities.map((e) => <EntityTag key={e.id} id={e.id} name={e.name} type={e.type} onOpen={openEntity} />)}</div></Section>}
            {hits.relations.length > 0 && <Section icon={Network} title="Relations" n={hits.relations.length}><div className="grid gap-2">{hits.relations.map((r) => <RelationRow key={r.id} r={r} onOpen={openEntity} onChanged={load} onMsg={setMsg} />)}</div></Section>}
            {hits.items.length > 0 && <Section icon={ListChecks} title="Tasks, documents and pages" n={hits.items.length}><div className="grid gap-2">{hits.items.map((h) => <Card key={h.id} r={{ id: h.id, kind: h.kind, title: h.title, url: h.url, text: h.snippet, byMeaning: h.byMeaning }} onDelete={remove} onMsg={setMsg} onChanged={load} />)}</div></Section>}
          </div>
        )
      ) : tab === "entities" ? (
        <div className="grid gap-4">
          <button type="button" onClick={() => setOpen(1)} className="flex items-center gap-3 rounded-xl border bg-gradient-to-r from-amber-500/10 to-transparent p-4 text-left transition-shadow hover:shadow-sm">
            <span className="grid size-10 place-items-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400"><User className="size-5" /></span>
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-sm font-semibold">You</span>
              <span className="truncate text-xs text-muted-foreground">{rels.filter((r) => r.subj === 1 || r.obj === 1).length} things Sqiril Copilot knows about you{rels.some((r) => r.pinned) ? ` · ${rels.filter((r) => r.pinned).length} always used` : ""}</span>
            </span>
          </button>
          {types.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              <Chip active={typeFilter === "all"} onClick={() => setTypeFilter("all")}>All <span className="opacity-70">{others.length}</span></Chip>
              {types.map((t) => <Chip key={t.id} active={typeFilter === t.id} onClick={() => setTypeFilter(t.id)}>{t.label} <span className="opacity-70">{others.filter((e) => e.type === t.id).length}</span></Chip>)}
            </div>
          )}
          {shown.length === 0 ? <Empty icon={Shapes} title="No entities yet" hint="People, places, companies, projects and sites you mention show up here, linked to each other." />
            : <div className="grid gap-2 sm:grid-cols-2">{shown.map((e) => <EntityCard key={e.id} e={e} onOpen={setOpen} />)}</div>}
        </div>
      ) : tab === "relations" ? (
        <div className="grid gap-4">
          <div className="flex justify-end"><Button variant="outline" size="sm" onClick={() => setAddRel((a) => !a)}>{addRel ? <X /> : <Plus />}{addRel ? "Cancel" : "Add a relation"}</Button></div>
          {addRel && <AddRelation onDone={() => { setAddRel(false); load() }} onMsg={setMsg} />}
          {bySubject.length === 0 ? <Empty icon={Network} title="No relations yet" hint="“Works at Acme”, “Allergic to peanuts”, “Acme is in Munich”: how the things you mention connect." />
            : bySubject.map((g) => (
              <section key={g.id} className="grid gap-2">
                <div className="flex items-center gap-2"><EntityTag id={g.id} name={g.name} type={g.type} onOpen={setOpen} /><span className="text-xs text-muted-foreground">{g.rows.length}</span></div>
                <div className="grid gap-2">{g.rows.map((r) => <RelationRow key={r.id} r={r} onOpen={setOpen} onChanged={load} onMsg={setMsg} hideSubject />)}</div>
              </section>
            ))}
        </div>
      ) : tab === "keywords" ? (
        kws.length === 0 ? <Empty icon={Tag} title="No keywords yet" hint="For each thing it learns, Sqiril Copilot notes words a later task might use, so “order dinner” brings up “Allergic to peanuts”." /> : (
          <div className="grid gap-1.5 rounded-xl border bg-card p-2">
            {kws.map((k) => (
              <div key={k.word} className="flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/50">
                <span className="w-32 shrink-0 truncate font-mono text-xs">{k.word}</span>
                <span className="text-xs text-muted-foreground">→</span>
                {k.entities.map((e) => (
                  <span key={e.id} className="inline-flex items-center gap-0.5">
                    <EntityTag id={e.id} name={e.name} type={e.type} onOpen={setOpen} />
                    <Tip label="Remove this link"><button type="button" aria-label="Remove" onClick={async () => { await window.sqiril.memRemoveKeyword(e.id, k.word); load() }} className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-3" /></button></Tip>
                  </span>
                ))}
              </div>
            ))}
          </div>
        )
      ) : tab === "tasks" ? (
        tasks.length === 0 ? <Empty icon={ListChecks} title="No earlier tasks yet" hint="After Sqiril Copilot finishes a task, a one-line summary is kept here so it can answer “what did we do last week?”. Private tabs are never summarised." /> : (
          <div className="grid gap-4">
            {tasksByDay.map(([day, rs]) => <Section key={day} icon={CalendarClock} title={day} n={rs.length}><div className="grid gap-2">{rs.map((r) => <Card key={r.id} r={r} onDelete={remove} onMsg={setMsg} onChanged={load} />)}</div></Section>)}
          </div>
        )
      ) : tab === "docs" ? (
        <div className="grid gap-6">
          <MyFilesSection />
          <section className="grid gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><FileText className="size-4 text-muted-foreground" />Documents <span className="font-normal text-muted-foreground">{docs.length}</span></h2>
            {docs.length === 0 ? <Empty icon={FileText} title="No documents yet" hint="Ask Sqiril Copilot to write a report, list or CSV, or to collect details from a site, and it keeps them here. Text files you add above show up here too." />
              : <div className="grid gap-2">{docs.map((r) => <Card key={r.id} r={r} onDelete={remove} onMsg={setMsg} onChanged={load} />)}</div>}
          </section>
        </div>
      ) : tab === "sites" ? (
        siteGroups.length === 0 ? <Empty icon={Globe} title="No sites yet" hint="After a task goes well, Sqiril Copilot notes how the site works. Pages you save are grouped under their site too." />
          : <div className="grid gap-2">{siteGroups.map((g) => <SiteCard key={g.host} host={g.host} rows={g.rows} onDelete={remove} onMsg={setMsg} onForget={forget} />)}</div>
      ) : tab === "memory" ? (
        <div className="grid gap-4"><HybridBrain />
          <div className="grid gap-3 rounded-xl border bg-card p-4">
          <div className="flex items-start gap-3">
            <div className="grid flex-1 gap-0.5">
              <span className="text-sm font-medium">Learn from my chats and tasks</span>
              <span className="text-xs text-muted-foreground">Picks up the people, places and preferences you mention and how they connect, notes how websites work after a task goes well, and summarizes saved pages. Reads only your messages and Sqiril Copilot's own steps, never page text, and skips passwords and payment details.</span>
            </div>
            <Switch label="Learn from my chats" on={!!learn} disabled={learn === null} onChange={toggleLearn} />
          </div>
          <div className="flex items-start gap-3">
            <div className="grid flex-1 gap-0.5">
              <span className="text-sm font-medium">Save pages Sqiril Copilot reads while researching</span>
              <span className="text-xs text-muted-foreground">Keeps the last few pages read after a task. Search results, sign-in, account, payment and bank pages are skipped. Off by default.</span>
            </div>
            <Switch label="Save pages while researching" on={!!pagesOn} disabled={pagesOn === null} onChange={togglePages} />
          </div>
          <div className="flex justify-end gap-1 border-t pt-3">
            <Button variant="ghost" size="sm" onClick={tidy} disabled={busy}>Tidy up memory</Button>
            <Button variant="ghost" size="sm" className="text-destructive" onClick={clearAll}>Delete everything</Button>
          </div>
        </div>
        </div>
      ) : <Scheduled onMsg={setMsg} />}

    </div></div>
    </div>
  )
}
