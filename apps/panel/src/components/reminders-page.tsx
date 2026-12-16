import { CalendarClock } from "lucide-react"
import { useState } from "react"
import { PageShell } from "@/components/page-shell"
import { Scheduled } from "@/components/knowledge/tasks"

export function RemindersPage() {
  const [msg, setMsg] = useState("")
  return (
    <PageShell icon={CalendarClock} title="Reminders & watchers" description="Tasks that run on a schedule, and pages Sqiril Copilot keeps an eye on for you.">
      {msg && <div className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">{msg}</div>}
      <Scheduled onMsg={setMsg} />
    </PageShell>
  )
}
