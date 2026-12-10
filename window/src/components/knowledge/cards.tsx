import { Copy, Download, ExternalLink, Globe, Pencil, Trash2 } from "lucide-react"
import { useState } from "react"
import { Rich } from "@/components/chat/rich"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { MemEntity } from "@/env"
import { Tip } from "@/components/ui/tooltip"
import { Ctx, type CtxItem } from "@/components/ui/context-menu"
import type { Row } from "./shared"
import { ago, typeOf, META } from "./shared"

/* ---------- archive items ---------- */

export function Card({ r, onDelete, onMsg, onChanged }: { r: Row; onDelete: (id: number) => void; onMsg: (m: string) => void; onChanged?: () => void }) {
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

export const hostOf = (r: Row) => {
  try { return new URL(/^https?:/i.test(r.url) ? r.url : "https://" + r.url).hostname.replace(/^www\./, "") } catch { return "" }
}

// Everything Sqiril Copilot knows about one website: how it works, pages saved from it, data collected from it.
export function SiteCard({ host, rows, onDelete, onMsg, onForget }: { host: string; rows: Row[]; onDelete: (id: number) => void; onMsg: (m: string) => void; onForget: (ids: number[]) => void }) {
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

export function EntityCard({ e, onOpen }: { e: MemEntity; onOpen: (id: number) => void }) {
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