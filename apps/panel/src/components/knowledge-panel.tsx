import { setTabParam } from "@/lib/route"
import { ArrowUpDown, Brain, FileText, Globe, ListChecks, Network, Plus, Search, Shapes, Tag, X } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import type { BrainCounts } from "@/env"
import { Tip } from "@/components/ui/tooltip"
import type { Tab, Icon } from "./knowledge/shared"
import { ago, Empty, Section } from "./knowledge/shared"
import { EntityTag, RelationRow } from "./knowledge/relations"
import { Card } from "./knowledge/cards"
import { EntityView } from "./knowledge/entity-view"
import { DocPage } from "./knowledge/tasks"
import { GraphTab } from "./knowledge/graph"
import { EntitiesTab, TasksTab, DocsTab, SitesTab, FactsTab, KeywordsTab, SORTS } from "./knowledge/lists"


export function KnowledgePanel() {
  const m = /^\/brain\/doc\/(\d+)\/?$/.exec(location.pathname)
  return m ? <div className="h-screen overflow-auto bg-background text-foreground"><div className="mx-auto max-w-3xl p-6 pt-8"><DocPage id={Number(m[1])} /></div></div> : <KnowledgeHome />
}

function KnowledgeHome() {
  const [counts, setCounts] = useState<BrainCounts | null>(null)
  const [tick, setTick] = useState(0)
  const [last, setLast] = useState<Awaited<ReturnType<typeof window.sqiril.memLastRecall>> | null>(null)
  const [q, setQ] = useState("")
  const [hits, setHits] = useState<Awaited<ReturnType<typeof window.sqiril.memSearch>> | null>(null)
  const [tab, setTab] = useState<Tab>(() => { const t = new URLSearchParams(location.search).get("tab"); return (["graph", "entities", "relations", "keywords", "tasks", "docs", "sites"] as string[]).includes(t ?? "") ? t as Tab : "graph" })
  useEffect(() => { setTabParam(tab === "graph" ? null : tab) }, [tab])
  const [open, setOpen] = useState<number | null>(null)
  const [filter, setFilter] = useState("")   // narrows the open list (the whole list, in the core); the big box above searches everything
  const [fq, setFq] = useState("")           // what was typed, once typing paused
  useEffect(() => { const t = setTimeout(() => setFq(filter.trim()), 250); return () => clearTimeout(t) }, [filter])
  const [fact, setFact] = useState("")
  const [adding, setAdding] = useState(false)
  const [msg, setMsg] = useState("")
  const [learn, setLearn] = useState<boolean | null>(null)
  const [sorts, setSorts] = useState<Record<string, string>>(() => { try { return JSON.parse(localStorage.getItem("sqiril-brain-sort") || "{}") } catch { return {} } })
  const sortOf = (t: string) => { const v = sorts[t]; return SORTS[t]?.some((o) => o.value === v) ? v : SORTS[t]?.[0]?.value ?? "" }
  const setSort = (t: string, v: string) => setSorts((m) => { const n = { ...m, [t]: v }; try { localStorage.setItem("sqiril-brain-sort", JSON.stringify(n)) } catch { /* private mode */ } return n })

  // Nothing here loads a whole list. The tab numbers come from a few cheap counts, each tab reads its own list a page at a time
  // (knowledge/lists.tsx), and one tiny question every few seconds (brain:rev) says whether anything was written at all.
  const rev = useRef<number | null>(null)
  const readCounts = useCallback(() => {
    window.sqiril.brainCounts().then(setCounts).catch(() => {})
    window.sqiril.memLastRecall().then(setLast).catch(() => {})
  }, [])
  const load = useCallback(() => { // something changed, here or in a chat: new numbers, and the lists read again what they already show
    readCounts(); setTick((t) => t + 1)
    window.sqiril.brainRev().then((n) => { rev.current = n }).catch(() => {})
  }, [readCounts])
  useEffect(() => {
    readCounts()
    window.sqiril.brainRev().then((n) => { rev.current = n }).catch(() => {})
    window.sqiril.getSettings().then((s) => { setLearn(s.learnFromChats) })
    const poll = async () => {
      if (document.hidden) return
      try { const n = await window.sqiril.brainRev(); const changed = rev.current !== null && n !== rev.current; rev.current = n; if (changed) load() } catch { /* the core is away */ }
    }
    const t = setInterval(poll, 4000)
    document.addEventListener("visibilitychange", poll)
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", poll) }
  }, [load, readCounts])

  useEffect(() => {
    if (!q.trim()) { setHits(null); return }
    const t = setTimeout(() => window.sqiril.memSearch(q).then(setHits), 150)
    return () => clearTimeout(t)
  }, [q, tick])

  type TabDef = { id: Tab; label: string; hint: string; icon: Icon; n?: number }
  const tabs: TabDef[] = [
    { id: "graph", label: "Graph", hint: "Who and what Sqiril Copilot knows about, and how they are connected. Click one to open it.", icon: Network, n: counts?.entities },
    { id: "entities", label: "People & things", hint: "Who and what Sqiril Copilot has learned about. Open one to see everything linked to it.", icon: Shapes, n: counts?.entities },
    { id: "tasks", label: "Past tasks", hint: "A one-line note of what each finished task did.", icon: ListChecks, n: counts?.tasks },
    { id: "docs", label: "Documents", hint: "Reports, lists and files Sqiril Copilot wrote or you added.", icon: FileText, n: counts?.docs },
    { id: "sites", label: "Websites", hint: "What Sqiril Copilot has learned about each site.", icon: Globe, n: counts?.sites },
  ]
  // The detailed lists are still here, but out of the way: most people never need them.
  const advanced: TabDef[] = [
    { id: "relations", label: "Facts", hint: "Every fact as one line, such as “Works at Acme”.", icon: Network, n: counts?.relations },
    { id: "keywords", label: "Trigger words", hint: "Words that bring a memory up in a later task.", icon: Tag, n: counts?.keywords },
  ]
  const current = [...tabs, ...advanced].find((t) => t.id === tab) ?? tabs[0]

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
  const openEntity = (id: number) => { setOpen(id); setQ("") }
  const fresh = !!last && !!last.at && Date.now() - last.at < 3 * 86400000 && last.relations.length + last.items.length > 0

  const tabBtn = (t: TabDef, faint = false) => {
    const on = tab === t.id && !hits && open === null
    return (
      <button key={t.id} type="button" role="tab" aria-selected={on} onClick={() => { setOpen(null); setQ(""); if (t.id !== tab) { setFilter(""); setFq("") } setTab(t.id) }}
        className={cn("flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm transition-colors", on ? "border-primary/40 bg-primary/10 font-medium text-foreground" : "border-transparent bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground", faint && !on && "opacity-80")}>
        <t.icon className="size-4" />{t.label}
        {t.n !== undefined && <span className={cn("rounded-full px-1.5 py-px text-[11px] tabular-nums", on ? "bg-primary/10 text-primary" : "bg-muted")}>{t.n.toLocaleString()}</span>}
      </button>
    )
  }
  const sortOpts = SORTS[tab]
  const showSort = open === null && !hits && !!sortOpts

  return (
    <div className="h-screen min-h-0 w-full overflow-auto bg-background text-sm text-foreground">
    <div className="mx-auto grid max-w-5xl gap-4 px-8 py-8">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-11 place-items-center rounded-2xl bg-primary/10 text-primary"><Brain className="size-6" /></span>
        <div className="grid flex-1 gap-0.5">
          <h1 className="text-xl leading-tight font-semibold">Brain</h1>
          <p className="text-xs text-muted-foreground">
            Everything Sqiril Copilot has learned and kept. It stays on this computer.
            {learn === false && <span className="text-amber-600 dark:text-amber-400"> Learning is off.</span>}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={savePage}><Globe />Save this page</Button>
        <Button size="sm" onClick={() => setAdding((a) => !a)}>{adding ? <X /> : <Plus />}{adding ? "Cancel" : "Add a note"}</Button>
      </div>

      {/* Tabs: what is kept. The detailed lists sit after the divider. */}
      <div role="tablist" aria-label="Brain" className="flex flex-wrap items-center gap-1.5">
        {tabs.map((t) => tabBtn(t))}
        <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden />
        {advanced.map((t) => tabBtn(t, true))}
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

      {/* Search everything, and the order of the list below */}
      {open === null && (
        <div className="sticky top-0 z-10 -mx-2 grid gap-1.5 bg-background/90 px-2 py-2 backdrop-blur">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="h-10 rounded-xl pr-9 pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search everything it knows…" />
              {q && <Tip label="Clear search"><button type="button" aria-label="Clear search" onClick={() => setQ("")} className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground hover:text-foreground"><X className="size-4" /></button></Tip>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">{hits ? "Search results" : current.hint}</p>
            {showSort && (
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input aria-label="Filter this list" className="h-8 w-52 rounded-lg pr-7 pl-8 text-xs" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Filter ${current.label.toLowerCase()}…`} />
                {filter && <button type="button" aria-label="Clear filter" onClick={() => { setFilter(""); setFq("") }} className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"><X className="size-3.5" /></button>}
              </div>
            )}
            {showSort && (
              <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                <ArrowUpDown className="size-3.5" aria-hidden />
                <Select aria-label="Sort this list" className="h-8 w-44 text-xs" value={sortOf(tab)} onValueChange={(v) => setSort(tab, v)} options={sortOpts} />
              </div>
            )}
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
      ) : !counts ? (
        <div className="py-10 text-center text-xs text-muted-foreground">Loading…</div>
      ) : tab === "graph" ? <GraphTab tick={tick} onOpen={openEntity} />
        : tab === "entities" ? <EntitiesTab counts={counts} tick={tick} sort={sortOf("entities")} q={fq} onOpen={setOpen} />
        : tab === "relations" ? <FactsTab counts={counts} tick={tick} sort={sortOf("relations")} q={fq} onOpen={setOpen} onMsg={setMsg} onChanged={load} />
        : tab === "keywords" ? <KeywordsTab tick={tick} sort={sortOf("keywords")} q={fq} onOpen={setOpen} onChanged={load} />
        : tab === "tasks" ? <TasksTab tick={tick} sort={sortOf("tasks")} q={fq} onMsg={setMsg} onChanged={load} />
        : tab === "docs" ? <DocsTab tick={tick} sort={sortOf("docs")} q={fq} onMsg={setMsg} onChanged={load} />
        : tab === "sites" ? <SitesTab tick={tick} sort={sortOf("sites")} q={fq} onMsg={setMsg} onChanged={load} />
        : null}

    </div>
    </div>
  )
}
