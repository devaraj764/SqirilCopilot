import { CalendarClock, Download, Eye, Play, Plus, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { Rich } from "@/components/chat/rich"
import { Select } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { ScheduledTask, PageWatch } from "@/env"
import { Tip } from "@/components/ui/tooltip"
import { until, Empty } from "./shared"

/* ---------- reminders ---------- */

export function Scheduled({ onMsg }: { onMsg: (m: string) => void }) {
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

export const WATCH_EVERY = [{ value: 15, label: "Every 15 min" }, { value: 60, label: "Hourly" }, { value: 360, label: "Every 6 hours" }, { value: 1440, label: "Daily" }]
export const watchWhat = (w: PageWatch) => {
  const where = w.selector ? "this part" : "the page"
  return w.kind === "contains" ? `When ${where} shows “${w.text}”` : w.kind === "gone" ? `When “${w.text}” goes away` : w.kind === "below" ? `When it drops below ${w.value}` : w.kind === "above" ? `When it goes above ${w.value}` : `When ${where} changes`
}

/** Page watchers: made from right-click › Watch for changes, or by asking the Copilot ("tell me when the price drops"). */
export function Watchers() {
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
export function DocPage({ id }: { id: number }) {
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