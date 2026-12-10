import { setTabParam } from "@/lib/route"
import { Brain, CalendarClock, FileText, Globe, ListChecks, Network, Plus, Search, Settings2, Shapes, Tag, User, X } from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { cn } from "@/lib/utils"
import { MyFilesSection } from "@/components/my-files-page"
import { HybridBrain } from "@/components/hybrid-brain"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { EntityType, KbEntry, MemEntity, MemKeyword, MemRelation } from "@/env"
import { Tip } from "@/components/ui/tooltip"
import type { Row, Tab, Icon } from "./knowledge/shared"
import { ago, TYPES, Switch, Chip, Empty, Section } from "./knowledge/shared"
import { EntityTag, RelationRow, AddRelation } from "./knowledge/relations"
import { Card, hostOf, SiteCard, EntityCard } from "./knowledge/cards"
import { EntityView } from "./knowledge/entity-view"
import { Scheduled, DocPage } from "./knowledge/tasks"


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
