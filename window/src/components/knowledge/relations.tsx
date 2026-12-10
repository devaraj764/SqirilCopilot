import { Check, Copy, History, Pencil, Pin, Plus, Trash2 } from "lucide-react"
import { useState } from "react"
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