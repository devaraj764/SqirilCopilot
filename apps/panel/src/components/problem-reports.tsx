import { Bug, ExternalLink, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import type { Problem } from "@/env"

const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })

/** Setup › Updates and data: crashes and errors kept on this computer, and a prefilled GitHub issue the user reviews before sending. */
export function ProblemReports() {
  const [v, setV] = useState<{ problems: Problem[]; version: string; os: string } | null>(null)
    const [note, setNote] = useState("")
  const [open, setOpen] = useState(false)
  const load = () => window.sqiril.problemsGet().then(setV).catch(() => {})
  useEffect(() => { load(); }, [])
  const ps = v?.problems ?? []
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-3 text-sm">
        <span className="grid flex-1 gap-0.5">
          <span className="font-medium">Problem reports</span>
          <span className="text-xs text-muted-foreground">{ps.length ? `${ps.length} problem${ps.length > 1 ? "s" : ""} recorded on this computer, newest ${when(ps[0].at)}.` : "No problems recorded."} Nothing is sent unless you report it.</span>
        </span>
        {ps.length > 0 && <Button variant="ghost" size="sm" onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</Button>}
        {ps.length > 0 && <Button variant="ghost" size="icon-sm" aria-label="Clear the problem list" onClick={() => { window.sqiril.problemsClear(); setOpen(false); setTimeout(load, 100) }}><Trash2 /></Button>}
      </div>
      {open && (
        <div className="grid max-h-64 gap-1 overflow-auto rounded-lg border p-2 text-xs">
          {ps.map((p, i) => (
            <div key={i} className="grid gap-0.5">
              <span><span className="font-medium">{p.kind}</span>: {p.message}{p.count > 1 ? ` (${p.count} times)` : ""} <span className="text-muted-foreground">· {when(p.at)}</span></span>
              {p.stack && <pre className="overflow-x-auto whitespace-pre text-[11px] text-muted-foreground">{p.stack}</pre>}
            </div>
          ))}
        </div>
      )}
      <textarea className="min-h-16 rounded-lg border bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50" placeholder="What were you doing when it went wrong? (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => window.sqiril.problemsReport(note)}><Bug />Report on GitHub<ExternalLink /></Button>
        <span className="text-xs text-muted-foreground">Opens a prefilled issue with your note, Sqiril {v?.version} on {v?.os}{ps.length ? " and the problems above" : ""}. Your home folder, e-mail addresses, page paths and keys are taken out; read it before you submit.</span>
      </div>
    </div>
  )
}
