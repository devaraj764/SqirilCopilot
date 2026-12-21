import { FileText, Loader2, Trash2 } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { ago } from "@/components/knowledge/shared"
import type { FactsStatus } from "@/env"

/** Facts the Copilot read from your files, each kept with the line or sentence it came from: calendars, contacts and chats by a small program here, documents and notes by your background model. Forgetting a file removes its facts. */
export function FactFiles() {
  const [st, setSt] = useState<FactsStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState("")
  const load = useCallback(() => window.sqiril.factsStatus().then(setSt), [])
  useEffect(() => { void load() }, [load])
  if (!st) return null
  const install = async () => {
    setBusy(true); setMsg("")
    const r = await window.sqiril.factsInstallReader()
    setBusy(false); setMsg(r.ok ? "" : r.error ?? "Could not install it")
    await load()
  }
  const forget = async (id: number, name: string) => {
    if (!window.confirm(`Forget what was read from ${name}? Its facts are removed from your memory. The file itself is not touched.`)) return
    await window.sqiril.factsForget(id); await load()
  }
  const name = (p: string) => p.split(/[\\/]/).pop() || p
  return (
    <div className="grid gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <div className="grid flex-1 gap-0.5">
          <span className="text-sm font-medium">Facts from your files</span>
          <span className="text-xs text-muted-foreground">Ask the Copilot to learn from a file, and it keeps each fact with the line or sentence it came from. Documents and notes are read by your background model, and it asks you first because their text goes to that model. Calendars, contacts and chats are read on this computer with no AI call, by a small program you can install here.</span>
        </div>
        {!st.reader.installed && (st.reader.available
          ? <Button size="sm" variant="outline" onClick={install} disabled={busy}>{busy && <Loader2 className="animate-spin" />}Install the calendar and contacts reader</Button>
          : <span className="text-xs text-muted-foreground">Not available on this computer</span>)}
      </div>
      {msg && <div className="rounded-lg bg-muted px-3 py-2 text-xs text-destructive">{msg}</div>}
      {st.sources.length === 0 && <span className="text-xs text-muted-foreground">Nothing read yet. Ask the Copilot, for example, “learn from my meeting notes file”.</span>}
      {st.sources.map((s) => (
        <div key={s.id} className="flex items-center gap-3 rounded-lg border px-3 py-2">
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <div className="grid min-w-0 flex-1">
            <span className="truncate text-sm" title={s.path}>{name(s.path)}</span>
            <span className="text-[11px] text-muted-foreground">{s.relations} {s.relations === 1 ? "fact" : "facts"} · read {ago(s.imported)}</span>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label={`Forget ${name(s.path)}`} onClick={() => forget(s.id, name(s.path))}><Trash2 /></Button>
        </div>
      ))}
      {st.reader.installed && <span className="text-[11px] text-muted-foreground">Reader {st.reader.version} · {st.reader.repo}</span>}
    </div>
  )
}
