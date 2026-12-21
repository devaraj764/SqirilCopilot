import { Archive, ArchiveRestore, Check, Copy, History, Pencil, Pin, Plus, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"
import { Select } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { EntityType, MemRelation } from "@/env"
import { Tip } from "@/components/ui/tooltip"
import { Ctx, type CtxItem } from "@/components/ui/context-menu"
import { ago, said, TYPES, typeOf } from "./shared"

/** A small entity name with its type icon; opens the entity when clicked. */
export function EntityTag({ id, name, type, onOpen }: { id: number; name: string; type?: string | null; onOpen?: (id: number) => void }) {
  const t = typeOf(type)
  return (
    <button type="button" onClick={() => onOpen?.(id)} disabled={!onOpen}
      className={`inline-flex max-w-[14rem] items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium ${t.tint} ${onOpen ? "hover:brightness-95" : "cursor-default"}`}>
      <t.icon className="size-3 shrink-0" /><span className="truncate">{name}</span>
    </button>
  )
}

/* ---------- relations ---------- */

export function RelationRow({ r, onOpen, onChanged, onMsg, hideSubject }: { r: MemRelation; onOpen?: (id: number) => void; onChanged: () => void; onMsg: (m: string) => void; hideSubject?: boolean }) {
  const [editing, setEditing] = useState<string | null>(null)
  const [past, setPast] = useState<{ id: number; text: string; created: number }[] | null>(null)
  const save = async () => { if (editing === null) return; const x = await window.sqiril.memEditRelation(r.id, editing); if (x.ok) { setEditing(null); onChanged() } else onMsg(x.error ?? "Could not save") }
  const how = r.source === "inferred" ? "Guessed from how you work" : r.source === "file" ? "Read from a file" : "You said"
  const info = [how, r.use_count ? `used ${r.use_count}×${r.last_used ? `, last ${ago(r.last_used)}` : ""}` : "not used yet", r.expires ? `until ${new Date(r.expires).toLocaleDateString()}` : ""].filter(Boolean).join(" · ")
  const menu: CtxItem[] = [
    { label: "Edit", icon: Pencil, onSelect: () => setEditing(r.text) },
    { label: r.pinned ? "Stop always using this" : "Always use this", icon: Pin, onSelect: async () => { await window.sqiril.memPinRelation(r.id, !r.pinned); onChanged() } },
    { label: "Copy text", icon: Copy, onSelect: () => { navigator.clipboard?.writeText(r.text).catch(() => {}) } },
    { label: r.shelved ? "Bring back" : "Set aside", icon: r.shelved ? ArchiveRestore : Archive, onSelect: async () => { await window.sqiril.memShelveRelation(r.id, !r.shelved); onChanged() } },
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
            {r.source === "file" && (r.evidence || r.locator) && <span className="truncate text-[11px] text-muted-foreground" title={r.evidence}>{[r.locator, r.evidence && `“${r.evidence}”`].filter(Boolean).join(" · ")}</span>}
            <span className="text-[11px] text-muted-foreground/80">{ago(r.updated)} · {info}</span>
          </div>
          {!!r.pinned && <Tip label="Always used"><Pin className="mt-1 size-3.5 shrink-0 fill-current text-amber-500" /></Tip>}
          <div className="flex shrink-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            {r.source === "inferred" && <Tip label="That's right"><Button variant="ghost" size="icon-sm" aria-label="Confirm" onClick={async () => { await window.sqiril.memEditRelation(r.id, r.text); onChanged() }}><Check /></Button></Tip>}
            <Tip label="Edit"><Button variant="ghost" size="icon-sm" aria-label="Edit" onClick={() => setEditing(r.text)}><Pencil /></Button></Tip>
            <Tip label={r.pinned ? "Stop always using this" : "Always use this"}><Button variant="ghost" size="icon-sm" aria-label="Pin" onClick={async () => { await window.sqiril.memPinRelation(r.id, !r.pinned); onChanged() }}><Pin /></Button></Tip>
            <Tip label={r.shelved ? "Bring back: use this again" : "Set aside: keep it, but don't use it"}><Button variant="ghost" size="icon-sm" aria-label={r.shelved ? "Bring back" : "Set aside"} onClick={async () => { await window.sqiril.memShelveRelation(r.id, !r.shelved); onChanged() }}>{r.shelved ? <ArchiveRestore /> : <Archive />}</Button></Tip>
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
export function AddRelation({ subject, onDone, onMsg }: { subject?: string; onDone: () => void; onMsg: (m: string) => void }) {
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
/** Two values for something that has only one (the older one is pinned, so it was not replaced): the user picks which to keep. */
export function Conflicts({ onChanged }: { onChanged: () => void }) {
  const [groups, setGroups] = useState<MemRelation[][]>([])
  const load = () => { window.sqiril.memConflicts().then(setGroups).catch(() => setGroups([])) }
  useEffect(() => { load() }, [])
  if (!groups.length) return null
  const keep = async (id: number) => { await window.sqiril.memKeepOnly(id); load(); onChanged() }
  return (
    <div className="grid gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
      <div className="text-sm font-medium">Two answers for the same thing. Which one is right?</div>
      {groups.map((g) => (
        <div key={`${g[0].subj}|${g[0].pred}`} className="grid gap-1.5">
          <span className="text-xs text-muted-foreground">{g[0].subj_name} · {said(g[0].pred)}</span>
          {g.map((r) => (
            <div key={r.id} className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">{r.text}{r.pinned ? " (always used)" : ""} <span className="text-xs text-muted-foreground">· {ago(r.updated)}</span></span>
              <Button size="sm" variant="outline" onClick={() => keep(r.id)}>Keep this one</Button>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

/** Memories set aside: kept, but not used until brought back. */
export function SetAside({ onOpen, onChanged, onMsg, tick }: { onOpen?: (id: number) => void; onChanged: () => void; onMsg: (m: string) => void; tick: unknown }) {
  const [rows, setRows] = useState<MemRelation[]>([])
  const [open, setOpen] = useState(false)
  useEffect(() => { window.sqiril.memShelved().then(setRows).catch(() => setRows([])) }, [tick])
  if (!rows.length) return null
  return (
    <section className="grid gap-2">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 text-left text-sm font-medium text-muted-foreground">
        <Archive className="size-4" />Set aside ({rows.length}): kept, but not used {open ? "▾" : "▸"}
      </button>
      {open && <div className="grid gap-2">{rows.map((r) => <RelationRow key={r.id} r={r} onOpen={onOpen} onChanged={onChanged} onMsg={onMsg} />)}</div>}
    </section>
  )
}
