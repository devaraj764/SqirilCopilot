import { Database } from "lucide-react"
import { useEffect, useState } from "react"
import { FactFiles } from "@/components/fact-files"
import { HybridBrain } from "@/components/hybrid-brain"
import { PageShell } from "@/components/page-shell"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/knowledge/shared"

/** What Sqiril Copilot may remember, and cleaning up. The things it remembers are on the Brain page. */
export function MemoryPage() {
  const [learn, setLearn] = useState<boolean | null>(null)
  const [pagesOn, setPagesOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState("")
  useEffect(() => { window.sqiril.getSettings().then((s) => { setLearn(s.learnFromChats); setPagesOn(s.rememberPages) }) }, [])
  const toggleLearn = async (on: boolean) => { setLearn(on); await window.sqiril.setSettings({ learnFromChats: on }) }
  const togglePages = async (on: boolean) => { setPagesOn(on); await window.sqiril.setSettings({ rememberPages: on }) }
  const tidy = async () => {
    setBusy(true); setMsg("Tidying…")
    const r = await window.sqiril.kbTidy()
    setBusy(false)
    const n = (x: number | undefined, one: string, many: string) => (x ? `${x} ${x === 1 ? one : many}` : "")
    setMsg(r.ok ? [n(r.joined, "entity joined with its twin", "entities joined with their twins"), n(r.merged, "duplicate relation merged", "duplicate relations merged"), n(r.faded, "unconfirmed guess dropped", "unconfirmed guesses dropped"), n(r.habits, "habit noticed", "habits noticed"), n(r.dropped, "unused entity removed", "unused entities removed")].filter(Boolean).join(" · ") || "Already tidy" : r.error ?? "Could not tidy")
  }
  const clearAll = async () => {
    if (!window.confirm("Delete everything Sqiril Copilot knows? This can't be undone.")) return
    await window.sqiril.kbClear(); setMsg("Cleared")
  }
  return (
    <PageShell icon={Database} title="Memory" description="What Sqiril Copilot may remember, and cleaning up. Everything stays on this computer.">
      {msg && <div className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">{msg}</div>}
      <div className="grid gap-4"><HybridBrain />
          <FactFiles />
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
    </PageShell>
  )
}
