import { CalendarClock, FileText, Globe, ListChecks, Network, Plus, Search, Shapes, Tag, User, X } from "lucide-react"
import { useMemo, useState } from "react"
import { MyFilesSection } from "@/components/my-files-page"
import { Button } from "@/components/ui/button"
import { Tip } from "@/components/ui/tooltip"
import type { BrainCounts, EntityType } from "@/env"
import { LoadMore, lazyRow, lazyRowSm, usePaged } from "@/lib/paged"
import { TYPES, Chip, Empty, Section, toRow } from "./shared"
import { EntityTag, RelationRow, AddRelation, Conflicts, SetAside } from "./relations"
import { Card, SiteCard, EntityCard } from "./cards"

// Each tab reads its own list a page at a time (lib/paged.tsx), so a Brain with thousands of entries opens as fast as an empty one.
// `tick` changes when something was written: the pages already shown are read again, nothing more.
type Common = { tick: number; sort: string; q: string; onMsg: (m: string) => void; onChanged: () => void }

/** The orders each list can be shown in (the first is the default). The names are what the core accepts. */
export const SORTS: Record<string, { value: string; label: string }[]> = {
  entities: [{ value: "recent", label: "Recently updated" }, { value: "name", label: "Name A to Z" }, { value: "used", label: "Most used" }, { value: "oldest", label: "Oldest first" }],
  tasks: [{ value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }, { value: "used", label: "Most used" }],
  docs: [{ value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }, { value: "name", label: "Name A to Z" }, { value: "size", label: "Largest first" }, { value: "used", label: "Most used" }],
  sites: [{ value: "recent", label: "Recently active" }, { value: "name", label: "Name A to Z" }, { value: "items", label: "Most items" }],
  relations: [{ value: "recent", label: "Newest first" }, { value: "oldest", label: "Oldest first" }, { value: "pinned", label: "Always used first" }, { value: "used", label: "Most used" }, { value: "sure", label: "Most certain" }],
  keywords: [{ value: "az", label: "A to Z" }, { value: "linked", label: "Most linked" }],
}

/** What a narrowed list says when nothing matches, and how many did. */
const NoMatch = ({ q }: { q: string }) => <Empty icon={Search} title="Nothing matches" hint={`No match for “${q}” in this list. Try a shorter word, or clear the filter.`} />
const Matches = ({ q, n, loading }: { q: string; n: number; loading: boolean }) => (q && !loading ? <p className="text-xs text-muted-foreground">{n.toLocaleString()} match{n === 1 ? "" : "es"} for “{q}”</p> : null)

export const dayOf = (t?: number) => {
  if (!t) return ""
  const d = new Date(t), today = new Date()
  const diff = Math.floor((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000)
  return diff === 0 ? "Today" : diff === 1 ? "Yesterday" : diff < 7 ? d.toLocaleDateString([], { weekday: "long" }) : d.toLocaleDateString([], { day: "numeric", month: "long", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" })
}

export function EntitiesTab({ counts, tick, sort, q, onOpen }: { counts: BrainCounts; tick: number; sort: string; q: string; onOpen: (id: number) => void }) {
  const [type, setType] = useState<EntityType | "all">("all")
  const list = usePaged((o, l) => window.sqiril.memEntitiesPage({ type: type === "all" ? "" : type, sort, q, offset: o, limit: l }), `entities:${type}:${sort}:${q}`, tick, (e) => e.id, 48)
  const types = TYPES.filter((t) => (counts.byType[t.id] ?? 0) > 0)
  return (
    <div className="grid gap-4">
      <button type="button" onClick={() => onOpen(1)} className="flex items-center gap-3 rounded-xl border bg-gradient-to-r from-amber-500/10 to-transparent p-4 text-left transition-shadow hover:shadow-sm">
        <span className="grid size-10 place-items-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400"><User className="size-5" /></span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-sm font-semibold">You</span>
          <span className="truncate text-xs text-muted-foreground">{counts.you.facts} things Sqiril Copilot knows about you{counts.you.pinned ? ` · ${counts.you.pinned} always used` : ""}</span>
        </span>
      </button>
      {types.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          <Chip active={type === "all"} onClick={() => setType("all")}>All <span className="opacity-70">{counts.entities}</span></Chip>
          {types.map((t) => <Chip key={t.id} active={type === t.id} onClick={() => setType(t.id)}>{t.label} <span className="opacity-70">{counts.byType[t.id]}</span></Chip>)}
        </div>
      )}
      {!list.loading && list.total === 0 ? (q ? <NoMatch q={q} /> : <Empty icon={Shapes} title="No entities yet" hint="People, places, companies, projects and sites you mention show up here, linked to each other." />) : (
        <>
          <Matches q={q} n={list.total} loading={list.loading} />
          <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">{list.rows.map((e) => <div key={e.id} className={lazyRowSm}><EntityCard e={e} onOpen={onOpen} /></div>)}</div>
          <LoadMore list={list} noun="more people & things" />
        </>
      )}
    </div>
  )
}

export function TasksTab({ tick, sort, q, onMsg, onChanged }: Common) {
  const list = usePaged((o, l) => window.sqiril.kbPage({ tab: "tasks", sort, q, offset: o, limit: l }).then((p) => ({ total: p.total, rows: p.rows.map(toRow) })), `tasks:${sort}:${q}`, tick, (r) => r.id)
  const byDate = sort === "newest" || sort === "oldest"
  const byDay = useMemo(() => {
    const m = new Map<string, typeof list.rows>()
    for (const r of list.rows) { const d = byDate ? dayOf(r.created) : ""; m.set(d, [...(m.get(d) ?? []), r]) }
    return [...m.entries()]
  }, [list.rows, byDate])
  const remove = async (id: number) => { await window.sqiril.kbDelete(id); onChanged() }
  if (!list.loading && list.total === 0 && q) return <NoMatch q={q} />
  if (!list.loading && list.total === 0) return <Empty icon={ListChecks} title="No earlier tasks yet" hint="After Sqiril Copilot finishes a task, a one-line summary is kept here so it can answer “what did we do last week?”. Private pages and passwords are never saved." />
  return (
    <div className="grid gap-4">
      <Matches q={q} n={list.total} loading={list.loading} />
      {byDate
        ? byDay.map(([day, rs], i) => <Section key={day} icon={CalendarClock} title={day} n={list.hasMore && i === byDay.length - 1 ? undefined : rs.length}><div className="grid gap-2">{rs.map((r) => <div key={r.id} className={lazyRow}><Card r={r} onDelete={remove} onMsg={onMsg} onChanged={onChanged} /></div>)}</div></Section>)
        : <div className="grid gap-2">{list.rows.map((r) => <div key={r.id} className={lazyRow}><Card r={r} onDelete={remove} onMsg={onMsg} onChanged={onChanged} /></div>)}</div>}
      <LoadMore list={list} noun="earlier tasks" />
    </div>
  )
}

export function DocsTab({ tick, sort, q, onMsg, onChanged }: Common) {
  const list = usePaged((o, l) => window.sqiril.kbPage({ tab: "docs", sort, q, offset: o, limit: l }).then((p) => ({ total: p.total, rows: p.rows.map(toRow) })), `docs:${sort}:${q}`, tick, (r) => r.id)
  const remove = async (id: number) => { await window.sqiril.kbDelete(id); onChanged() }
  return (
    <div className="grid gap-6">
      <MyFilesSection />
      <section className="grid gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><FileText className="size-4 text-muted-foreground" />Documents <span className="font-normal text-muted-foreground">{list.total}</span></h2>
        {!list.loading && list.total === 0 ? (q ? <NoMatch q={q} /> : <Empty icon={FileText} title="No documents yet" hint="Ask Sqiril Copilot to write a report, list or CSV, or to collect details from a site, and it keeps them here. Text files you add show up here too." />) : (
          <>
            <Matches q={q} n={list.total} loading={list.loading} />
            <div className="grid gap-2">{list.rows.map((r) => <div key={r.id} className={lazyRow}><Card r={r} onDelete={remove} onMsg={onMsg} onChanged={onChanged} /></div>)}</div>
            <LoadMore list={list} noun="more documents" />
          </>
        )}
      </section>
    </div>
  )
}

export function SitesTab({ tick, sort, q, onMsg, onChanged }: Common) {
  const list = usePaged((o, l) => window.sqiril.kbSites({ sort, q, offset: o, limit: l }), `sites:${sort}:${q}`, tick, (s) => s.host)
  const remove = async (id: number) => { await window.sqiril.kbDelete(id); onChanged() }
  const forget = async (s: { host: string; count: number }) => {
    if (!window.confirm(`Forget everything Sqiril Copilot knows about ${s.host} (${s.count} item${s.count === 1 ? "" : "s"})?`)) return
    await window.sqiril.kbForgetSite(s.host)
    onChanged()
  }
  if (!list.loading && list.total === 0 && q) return <NoMatch q={q} />
  if (!list.loading && list.total === 0) return <Empty icon={Globe} title="No sites yet" hint="After a task goes well, Sqiril Copilot notes how the site works. Pages you save are grouped under their site too." />
  return (
    <div className="grid gap-2">
      <Matches q={q} n={list.total} loading={list.loading} />
      {list.rows.map((s) => <div key={s.host} className={lazyRow}><SiteCard s={s} onDelete={remove} onMsg={onMsg} onForget={forget} /></div>)}
      <LoadMore list={list} noun="more sites" />
    </div>
  )
}

export function FactsTab({ counts, tick, sort, q, onOpen, onMsg, onChanged }: Common & { counts: BrainCounts; onOpen: (id: number) => void }) {
  const [adding, setAdding] = useState(false)
  const list = usePaged((o, l) => window.sqiril.memRelationsPage({ sort, q, offset: o, limit: l }), `facts:${sort}:${q}`, tick, (r) => r.id)
  return (
    <div className="grid gap-4">
      <div className="flex justify-end"><Button variant="outline" size="sm" onClick={() => setAdding((a) => !a)}>{adding ? <X /> : <Plus />}{adding ? "Cancel" : "Add a relation"}</Button></div>
      {adding && <AddRelation onDone={() => { setAdding(false); onChanged() }} onMsg={onMsg} />}
      <Conflicts onChanged={onChanged} />
      <SetAside onOpen={onOpen} onChanged={onChanged} onMsg={onMsg} tick={tick} />
      {!list.loading && list.total === 0 ? (q ? <NoMatch q={q} /> : <Empty icon={Network} title="No relations yet" hint="“Works at Acme”, “Allergic to peanuts”, “Acme is in Munich”: how the things you mention connect." />) : (
        <>
          {q ? <Matches q={q} n={list.total} loading={list.loading} /> : <p className="text-xs text-muted-foreground">{counts.relations.toLocaleString()} in all.</p>}
          <div className="grid gap-2">{list.rows.map((r) => <div key={r.id} className={lazyRow}><RelationRow r={r} onOpen={onOpen} onChanged={onChanged} onMsg={onMsg} /></div>)}</div>
          <LoadMore list={list} noun="more facts" />
        </>
      )}
    </div>
  )
}

export function KeywordsTab({ tick, sort, q, onOpen, onChanged }: { tick: number; sort: string; q: string; onOpen: (id: number) => void; onChanged: () => void }) {
  const list = usePaged((o, l) => window.sqiril.memKeywordsPage({ sort, q, offset: o, limit: l }), `keywords:${sort}:${q}`, tick, (k) => k.word, 30)
  if (!list.loading && list.total === 0 && q) return <NoMatch q={q} />
  if (!list.loading && list.total === 0) return <Empty icon={Tag} title="No keywords yet" hint="For each thing it learns, Sqiril Copilot notes words a later task might use, so “order dinner” brings up “Allergic to peanuts”." />
  return (
    <div className="grid gap-3">
      <Matches q={q} n={list.total} loading={list.loading} />
      <div className="grid gap-1.5 rounded-xl border bg-card p-2">
        {list.rows.map((k) => (
          <div key={k.word} className={`flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/50 ${lazyRow}`}>
            <span className="w-32 shrink-0 truncate font-mono text-xs">{k.word}</span>
            <span className="text-xs text-muted-foreground">→</span>
            {k.entities.map((e) => (
              <span key={e.id} className="inline-flex items-center gap-0.5">
                <EntityTag id={e.id} name={e.name} type={e.type} onOpen={onOpen} />
                <Tip label="Remove this link"><button type="button" aria-label="Remove" onClick={async () => { await window.sqiril.memRemoveKeyword(e.id, k.word); onChanged() }} className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-3" /></button></Tip>
              </span>
            ))}
          </div>
        ))}
      </div>
      <LoadMore list={list} noun="more keywords" />
    </div>
  )
}
