import { ChevronDown, Hand, Pause, Play, X } from "lucide-react"
import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"

type Controlled = { tabs: { id: number; title: string; url: string }[]; current: number | null }
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "") } catch { return u } }

/** What Sqiril Copilot is controlling, and the controls for a task that is running: pause, or take over the tab yourself. */
export function ControlBar({ running, paused }: { running: boolean; paused: boolean }) {
  const [c, setC] = useState<Controlled>({ tabs: [], current: null })
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    const load = () => window.sqiril.controlledTabs().then((x) => { if (live) setC(x) }).catch(() => {})
    load()
    const t = setInterval(load, running ? 2500 : 6000)
    return () => { live = false; clearInterval(t) }
  }, [running])
  const release = async (id: number) => { await window.sqiril.releaseTab(id); setC((x) => ({ ...x, tabs: x.tabs.filter((t) => t.id !== id) })) }
  if (!running && !c.tabs.length) return null
  const cur = c.tabs.find((t) => t.id === c.current) ?? c.tabs[0]

  return (
    <div className={cn("mb-2 rounded-lg border text-xs", paused ? "border-amber-500/50 bg-amber-500/10" : "bg-muted/40")}>
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-muted-foreground hover:text-foreground">
          <span className={cn("size-2 shrink-0 rounded-full", paused ? "bg-amber-500" : running ? "animate-pulse bg-emerald-500" : "bg-muted-foreground/50")} />
          <span className="truncate">
            {paused ? "Paused. You have control." : running ? "Working in " : "Controlling "}
            {!paused && (cur ? <b className="font-medium text-foreground">{host(cur.url) || cur.title}</b> : "no tab yet")}
            {!paused && c.tabs.length > 1 && ` +${c.tabs.length - 1} more`}
          </span>
          <ChevronDown className={cn("size-3 shrink-0 transition-transform", open && "rotate-180")} />
        </button>
        {running && !paused && (
          <>
            <button type="button" onClick={() => window.sqiril.pause(false)} title="Hold before the next step" className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 font-medium hover:bg-muted"><Pause className="size-3" />Pause</button>
            <button type="button" onClick={() => window.sqiril.pause(true)} title="Pause and bring the tab to the front so you can use it" className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 font-medium hover:bg-muted"><Hand className="size-3" />Take over</button>
          </>
        )}
        {paused && <button type="button" onClick={() => window.sqiril.resume()} className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 font-medium text-primary-foreground hover:bg-primary/90"><Play className="size-3" />Resume</button>}
      </div>
      {open && (
        <div className="grid gap-0.5 border-t px-2 py-1.5">
          {c.tabs.length === 0 && <p className="py-1 text-muted-foreground">No tabs yet. A tab joins when you send a task, and is marked in an orange “Sqiril” group in Chrome.</p>}
          {c.tabs.map((t) => (
            <div key={t.id} className="flex items-center gap-2 py-0.5">
              <span className={cn("size-1.5 shrink-0 rounded-full", t.id === c.current ? "bg-emerald-500" : "bg-muted-foreground/40")} />
              <span className="min-w-0 flex-1 truncate" title={t.url}>{t.title || host(t.url)} <span className="text-muted-foreground">{host(t.url)}</span></span>
              <button type="button" aria-label={`Stop controlling ${t.title || host(t.url)}`} title="Stop controlling this tab" disabled={running && t.id === c.current} onClick={() => release(t.id)} className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"><X className="size-3.5" /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
