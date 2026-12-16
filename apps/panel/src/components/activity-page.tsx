import { useEffect, useMemo, useState } from "react"
import { CalendarDays, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import { core } from "@/lib/core"
import { describeActivity } from "@/lib/activity"

type Row = { tool: string; what: string; url: string; ok: boolean; error?: string; at: number }
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "") } catch { return u } }
const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
const dayKey = (t: number) => startOfDay(new Date(t))
const DAY = 86400000
const label = (k: number) => {
  const today = startOfDay(new Date())
  if (k === today) return "Today"
  if (k === today - DAY) return "Yesterday"
  return new Date(k).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })
}
const iso = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const SIZES = [20, 50, 100]
const RANGES = [["all", "All days"], ["today", "Today"], ["yesterday", "Yesterday"], ["week", "Last 7 days"], ["date", "Pick a day…"]] as const
type Range = (typeof RANGES)[number][0]

// Everything the copilot did in your tabs, newest first, by day.
export function ActivityView() {
  const [rows, setRows] = useState<Row[]>([])
  const [range, setRange] = useState<Range>("all")
  const [date, setDate] = useState(iso(Date.now()))
  const [onlyFailed, setOnlyFailed] = useState(false)
  const [size, setSize] = useState(20)
  const [page, setPage] = useState(0)
  const load = () => (core.rpc("activity:list", [500], true) as Promise<Row[]>).then(setRows).catch(() => {})
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t) }, [])

  const filtered = useMemo(() => {
    const today = startOfDay(new Date())
    const [from, to] = range === "today" ? [today, today + DAY]
      : range === "yesterday" ? [today - DAY, today]
      : range === "week" ? [today - 6 * DAY, today + DAY]
      : range === "date" ? (() => { const [y, m, d] = date.split("-").map(Number); const s = new Date(y, (m || 1) - 1, d || 1).getTime(); return [s, s + DAY] })()
      : [0, Infinity]
    return rows.filter((r) => r.at >= from && r.at < to && (!onlyFailed || !r.ok))
  }, [rows, range, date, onlyFailed])
  const failed = useMemo(() => rows.filter((r) => !r.ok).length, [rows])

  const pages = Math.max(1, Math.ceil(filtered.length / size))
  useEffect(() => { setPage(0) }, [range, date, onlyFailed, size])
  const cur = Math.min(page, pages - 1)
  const slice = filtered.slice(cur * size, cur * size + size)
  // Day headings: a heading before the first row of each day on this page.
  const groups = useMemo(() => {
    const out: { day: number; rows: Row[] }[] = []
    for (const r of slice) { const k = dayKey(r.at); if (out.at(-1)?.day === k) out.at(-1)!.rows.push(r); else out.push({ day: k, rows: [r] }) }
    return out
  }, [slice])
  const pageButtons = useMemo(() => {
    const all = Array.from({ length: pages }, (_, i) => i)
    if (pages <= 7) return all
    return all.filter((i) => i === 0 || i === pages - 1 || Math.abs(i - cur) <= 1)
  }, [pages, cur])

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-3"><p className="text-sm text-muted-foreground">What the copilot did in your tabs, by day. Kept only on this computer (the last 500 actions).</p><Button variant="outline" size="sm" disabled={!rows.length} onClick={async () => { if (window.confirm("Clear the activity log?")) { await window.sqiril.activityClear(); load() } }}><Trash2 />Clear</Button></div>
      <Card className="gap-0 overflow-hidden p-0">
        <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-4 py-2.5">
          <CalendarDays className="size-4 text-muted-foreground" />
          <Select aria-label="Day" size="sm" value={range} onValueChange={(v) => setRange(v as Range)} options={RANGES.map(([value, label]) => ({ value, label }))} />
          {range === "date" && <Input type="date" value={date} max={iso(Date.now())} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-40" />}
          <Button variant={onlyFailed ? "secondary" : "outline"} size="sm" disabled={!failed && !onlyFailed} onClick={() => setOnlyFailed(!onlyFailed)}><CircleAlert />Failed{failed ? ` (${failed})` : ""}</Button>
          <span className="ml-auto text-xs text-muted-foreground">{filtered.length} action{filtered.length === 1 ? "" : "s"}</span>
        </div>

        <div className="max-h-[calc(100vh-22rem)] min-h-40 overflow-y-auto overflow-x-hidden">
          {groups.map((g) => (
            <section key={g.day}>
              <h2 className="sticky top-0 z-10 border-b bg-background/95 px-4 py-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase backdrop-blur">{label(g.day)}</h2>
              {g.rows.map((r, i) => (
                <div key={i} className="flex items-center gap-3 border-b px-4 py-2.5 last:border-b-0">
                  {r.ok ? <CircleCheck className="size-4 shrink-0 text-emerald-600" /> : <CircleAlert className="size-4 shrink-0 text-amber-600" />}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm" title={r.what || r.tool}>{describeActivity(r).title}</div>
                    {r.error && <div className="truncate text-xs text-amber-700 dark:text-amber-400" title={r.error}>{r.error}</div>}
                  </div>
                  <Badge variant="outline" className="hidden shrink-0 sm:inline-flex">{r.tool}</Badge>
                  {r.url && <span className="hidden max-w-40 shrink-0 truncate text-xs text-muted-foreground md:block" title={r.url}>{host(r.url)}</span>}
                  <span className="w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{time(r.at)}</span>
                </div>
              ))}
            </section>
          ))}
          {!slice.length && <p className="px-5 py-12 text-center text-sm text-muted-foreground">{rows.length ? "No actions match these filters." : "Nothing yet."}</p>}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/40 px-4 py-2">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            Rows per page
            <Select aria-label="Rows per page" size="sm" value={String(size)} onValueChange={(v) => setSize(Number(v))} options={SIZES.map((n) => ({ value: String(n), label: String(n) }))} />
          </div>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" aria-label="Previous page" disabled={cur === 0} onClick={() => setPage(cur - 1)}><ChevronLeft /></Button>
            {pageButtons.map((i, idx) => (
              <span key={i} className="flex items-center gap-1">
                {idx > 0 && i - pageButtons[idx - 1] > 1 && <span className="px-1 text-xs text-muted-foreground">…</span>}
                <Button variant={i === cur ? "secondary" : "ghost"} size="icon-sm" aria-label={`Page ${i + 1}`} aria-current={i === cur ? "page" : undefined} onClick={() => setPage(i)}>{i + 1}</Button>
              </span>
            ))}
            <Button variant="ghost" size="icon-sm" aria-label="Next page" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}><ChevronRight /></Button>
          </div>
        </div>
      </Card>
    </div>
  )
}
