import { useEffect, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { core } from "@/lib/core"
import { cn } from "@/lib/utils"

// The run timeline of one task (core: lib/base/timeline.js): where the time went, each step and card in order, and why it ended.

type Run = { id: string; goal: string; started: number; ended: number; state: string; reason: string; steps: number; failed: number; tokens: number; cost: number; input?: number; output?: number; cache_read?: number; cache_write?: number; turns?: number }
type Ev = { seq: number; at: number; kind: string; text: string; ms: number; ok: boolean }

const LABEL: Record<string, string> = { state: "State", tool: "Step", card: "Card", answer: "Answer", msg: "Message", final: "Answer", error: "Error", status: "Note", thinking: "Thinking", file: "File", plan: "Plan" }
const END: Record<string, string> = { done: "Done", not_done: "Not done", stopped: "Stopped", preparing: "Still running", working: "Still running", waiting: "Waiting for you" }
const secs = (ms: number) => (ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`)
const msgText = (t: string) => { try { const m = JSON.parse(t); return `${m.state}${m.how ? ` (${m.how})` : ""}` } catch { return t } }
const planText = (t: string) => { try { const p = JSON.parse(t); return `Step ${p.step}${p.total ? ` of ${p.total}` : ""} done${p.done ? ", plan finished" : ""}` } catch { return t } }

export function TimelineDialog({ task, onClose }: { task: string; onClose: () => void }) {
  const [data, setData] = useState<{ run: Run; events: Ev[] } | null | undefined>(undefined)
  useEffect(() => { void (core.rpc("tasks:timeline", [task], true) as Promise<{ run: Run; events: Ev[] } | null>).then(setData).catch(() => setData(null)) }, [task])
  const run = data?.run
  const took = run ? (run.ended || Date.now()) - run.started : 0
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[85vh] overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Timeline</DialogTitle>
          <DialogDescription className="line-clamp-2">{run ? run.goal : data === null ? "This task's timeline is not kept any more (only the newest 300 tasks are)." : "Loading…"}</DialogDescription>
        </DialogHeader>
        {run && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <span className={cn("font-semibold", run.state === "done" ? "text-emerald-600 dark:text-emerald-400" : run.state === "not_done" ? "text-destructive" : "")}>{END[run.state] ?? run.state}{run.reason ? `: ${run.reason}` : ""}</span>
            <span>{secs(took)}</span>
            <span>{run.steps} steps{run.failed ? `, ${run.failed} failed` : ""}</span>
            {run.tokens ? <span title={run.input || run.cache_read || run.cache_write || run.output ? `${(run.input ?? 0).toLocaleString()} new, ${(run.cache_read ?? 0).toLocaleString()} read again from the cache (about a tenth of the price), ${(run.cache_write ?? 0).toLocaleString()} written to the cache, ${(run.output ?? 0).toLocaleString()} written back` : undefined}>{(run.input || run.cache_read || run.cache_write || run.output ? (run.input ?? 0) + (run.output ?? 0) + (run.cache_write ?? 0) : run.tokens).toLocaleString()} costed tokens{run.turns ? ` over ${run.turns} model turns` : ""}</span> : null}
          </div>
        )}
        {data?.events?.length ? (
          <ol className="-mx-1 grid max-h-[60vh] gap-px overflow-y-auto px-1 text-xs">
            {data.events.map((e) => (
              <li key={e.seq} className={cn("grid grid-cols-[4.5rem_4.5rem_minmax(0,1fr)] gap-2 rounded px-1.5 py-1", !e.ok && "bg-destructive/10", e.kind === "card" && "bg-amber-500/10")}>
                <span className="tabular-nums text-muted-foreground">+{secs(e.at - run!.started)}</span>
                <span className="font-medium">{LABEL[e.kind] ?? e.kind}</span>
                <span className="[overflow-wrap:anywhere]">{e.kind === "msg" ? msgText(e.text) : e.kind === "plan" ? planText(e.text) : e.text}{e.kind === "tool" ? <span className="text-muted-foreground"> · {secs(e.ms)}</span> : null}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
