import { Archive, ArrowLeft, ListChecks, Network, Pencil, Plus, Shapes, Tag, Trash2, X } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { Select } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { EntityType, MemEntityDetail } from "@/env"
import { Tip } from "@/components/ui/tooltip"
import { ago, TYPES, typeOf, Empty, Section } from "./shared"
import { RelationRow, AddRelation, Conflicts } from "./relations"
import { Card } from "./cards"
import { lazyRow } from "@/lib/paged"


export function EntityView({ id, onBack, onOpen, onMsg, onChanged }: { id: number; onBack: () => void; onOpen: (id: number) => void; onMsg: (m: string) => void; onChanged: () => void }) {
  const [d, setD] = useState<MemEntityDetail | null | undefined>(undefined)
  const [rename, setRename] = useState<string | null>(null)
  const [kw, setKw] = useState("")
  const [adding, setAdding] = useState(false)
  const [shown, setShown] = useState(30) // facts are revealed in steps: "You" can have hundreds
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
  const setAside = async () => {
    const r = await window.sqiril.memShelveEntity(d.id, true)
    if (r.ok) { onMsg(r.changed ? `Set aside ${r.changed} ${r.changed === 1 ? "memory" : "memories"} about ${d.name}. Bring them back from the Relations tab.` : "Nothing to set aside"); onChanged(); onBack() } else onMsg(r.error ?? "Could not set aside")
  }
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
            <Tip label="Set aside everything about this: kept, but not used"><Button variant="ghost" size="icon-sm" aria-label="Set aside" onClick={setAside}><Archive /></Button></Tip>
            <Tip label="Forget this"><Button variant="ghost" size="icon-sm" aria-label="Forget" onClick={del}><Trash2 /></Button></Tip>
          </>
        )}
      </div>

      {you && <Conflicts onChanged={changed} />}
      <Section icon={Network} title="Relations" n={d.relations.length} action={<Button variant="ghost" size="sm" onClick={() => setAdding((a) => !a)}>{adding ? <X /> : <Plus />}{adding ? "Cancel" : "Add"}</Button>}>
        {adding && <AddRelation subject={d.name} onDone={() => { setAdding(false); changed() }} onMsg={onMsg} />}
        {d.relations.length === 0 ? <Empty icon={Network} title="No relations yet" hint={you ? "Mention what you like, where you work or who you work with, and Sqiril Copilot links it here." : "Nothing is linked to this yet."} />
          : (
            <div className="grid gap-2">
              {d.relations.slice(0, shown).map((r) => <div key={r.id} className={lazyRow}><RelationRow r={r} onOpen={(x) => x !== d.id && onOpen(x)} onChanged={changed} onMsg={onMsg} /></div>)}
              {d.relations.length > shown && <Button variant="ghost" size="sm" className="justify-self-center" onClick={() => setShown((n) => n + 60)}>Show more ({d.relations.length - shown} left)</Button>}
            </div>
          )}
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