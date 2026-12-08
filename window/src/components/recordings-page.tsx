import { useEffect, useState } from "react"
import { Circle, Trash2 } from "lucide-react"
import { PageShell } from "@/components/page-shell"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { core } from "@/lib/core"

type Rec = { name: string; task: string; start: string; steps: number; created: string }
const call = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>
const host = (u: string) => { try { return new URL(u).hostname } catch { return u } }

// What you showed the copilot with /record. The copilot replays these, or follows them, and learns flows from the tasks it finishes.
export function RecordingsPage() {
  const [rows, setRows] = useState<Rec[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [text, setText] = useState("")
  const load = () => call<Rec[]>("recordings:list").then(setRows).catch(() => {})
  useEffect(() => { load() }, [])
  useEffect(() => { if (open) call<{ text: string } | null>("recordings:get", open).then((r) => setText(r?.text ?? "")).catch(() => setText("")); }, [open])
  return (
    <PageShell icon={Circle} title="Recordings" description="Tasks you showed the copilot once with /record in the side panel. Passwords are never recorded.">
      <div className="grid gap-3">
        {rows.map((r) => (
          <Card key={r.name}><CardContent className="grid gap-3">
            <div className="flex items-center gap-3">
              <button type="button" className="grid min-w-0 flex-1 gap-0.5 text-left" onClick={() => setOpen(open === r.name ? null : r.name)}>
                <span className="truncate text-sm font-medium">{r.name}</span>
                <span className="truncate text-xs text-muted-foreground">{r.task}</span>
              </button>
              <Badge variant="outline">{host(r.start)}</Badge>
              <Badge variant="secondary">{r.steps} steps</Badge>
              <span className="hidden text-xs text-muted-foreground sm:block">{r.created ? new Date(r.created).toLocaleDateString() : ""}</span>
              <Button variant="ghost" size="icon-sm" aria-label="Delete recording" onClick={async () => { if (window.confirm(`Delete the recording "${r.name}"?`)) { await call("recordings:delete", r.name); if (open === r.name) setOpen(null); load() } }}><Trash2 /></Button>
            </div>
            {open === r.name && <pre className={cn("max-h-80 overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap")}>{text || "…"}</pre>}
          </CardContent></Card>
        ))}
        {!rows.length && <Card><CardContent><p className="py-10 text-center text-sm text-muted-foreground">No recordings yet. In the side panel, type /record and a task, then do it once on the page and press Done.</p></CardContent></Card>}
      </div>
    </PageShell>
  )
}
