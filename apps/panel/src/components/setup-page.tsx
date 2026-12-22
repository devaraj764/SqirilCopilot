import { useLocation } from "react-router"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Activity, CircleAlert, CircleCheck, CircleX, HeartPulse, RefreshCw } from "lucide-react"
import { PageShell } from "@/components/page-shell"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { ConnectAgents } from "@/components/connect-agents"
import type { Provider } from "@/env"
import { core } from "@/lib/core"
import { param, segs } from "@/lib/route"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ActivityView } from "@/components/activity-page"
import { cn } from "@/lib/utils"

type Check = { id: string; group: string; label: string; status: "ok" | "warn" | "fail"; detail?: string; fix?: string; muted?: boolean }
type Health = { checks: Check[]; ok: number; warn: number; fail: number; extensionDir: string; at: number }

const ICON = { ok: CircleCheck, warn: CircleAlert, fail: CircleX } as const
const TONE = { ok: "text-emerald-600 dark:text-emerald-400", warn: "text-amber-600 dark:text-amber-400", fail: "text-red-600 dark:text-red-400" } as const

function HealthTab({ h, loading, run }: { h: Health | null; loading: boolean; run: () => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, Check[]>()
    for (const c of h?.checks ?? []) m.set(c.group, [...(m.get(c.group) ?? []), c])
    return [...m]
  }, [h])
  const total = h?.checks.filter((c) => !c.muted).length ?? 0
  const good = h?.checks.filter((c) => !c.muted && c.status === "ok").length ?? 0
  const bad = (h?.fail ?? 0) + (h?.warn ?? 0)
  return (
    <div className="grid gap-4">
      <Card><CardContent className="grid gap-3">
        <div className="flex items-center gap-3">
          <span className={cn("grid size-11 place-items-center rounded-2xl ring-1", h?.fail ? "bg-red-500/10 text-red-600 ring-red-500/20" : bad ? "bg-amber-500/10 text-amber-600 ring-amber-500/20" : "bg-emerald-500/10 text-emerald-600 ring-emerald-500/20")}>
            {h?.fail ? <CircleX className="size-5" /> : bad ? <CircleAlert className="size-5" /> : <CircleCheck className="size-5" />}
          </span>
          <div className="grid min-w-0 flex-1 gap-0.5">
            <span className="text-sm font-medium">{!h ? "Checking…" : h.fail ? `${h.fail} thing${h.fail === 1 ? "" : "s"} to fix` : h.warn ? `Working, with ${h.warn} warning${h.warn === 1 ? "" : "s"}` : "Everything works"}</span>
            <span className="text-xs text-muted-foreground">{h ? `${good} of ${total} checks passed · checked ${new Date(h.at).toLocaleTimeString()}` : "Running the checks"}</span>
          </div>
          <Button variant="outline" size="sm" onClick={run} disabled={loading}><RefreshCw className={cn(loading && "animate-spin")} />Check again</Button>
        </div>
        <Progress value={total ? (good / total) * 100 : 0} />
      </CardContent></Card>

      {groups.map(([group, checks]) => (
        <Card key={group} className="gap-0 overflow-hidden p-0">
          <h2 className="border-b bg-muted/40 px-4 py-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{group}</h2>
          {checks.map((c) => {
            const Icon = ICON[c.status]
            return (
              <div key={c.id} className={cn("flex gap-3 border-b px-4 py-3 last:border-b-0", c.muted && "opacity-60")}>
                <Icon className={cn("mt-0.5 size-4 shrink-0", TONE[c.status])} />
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <span className="text-sm font-medium">{c.label}</span>
                  {c.detail && <span className="text-xs break-words text-muted-foreground">{c.detail}</span>}
                  {c.fix && <span className={cn("mt-1 rounded-lg px-2.5 py-1.5 text-xs", c.status === "fail" ? "bg-red-500/10 text-red-700 dark:text-red-300" : "bg-amber-500/10 text-amber-800 dark:text-amber-300")}>{c.fix}</span>}
                </div>
                <Badge variant={c.status === "ok" ? "secondary" : "outline"} className="h-fit shrink-0">{c.status === "ok" ? "OK" : c.status === "warn" ? "Warning" : "Fix"}</Badge>
              </div>
            )
          })}
        </Card>
      ))}
    </div>
  )
}

export function AgentsTab() {
  const [provider, setProvider] = useState<Provider | null>(null)
  useEffect(() => { window.sqiril.getSettings().then((x) => setProvider(x.provider)).catch(() => setProvider("claude-code")) }, [])
  return (
    <div className="grid max-w-2xl gap-3">
      <p className="text-sm text-muted-foreground">Let a coding agent (Claude Code, Codex and others) open pages, click, read and run UI tests in your Chrome through Sqiril Copilot. Sqiril Copilot has to be running for it to work, and the agent only reaches tabs it opens itself or you allow.</p>
      {provider && <ConnectAgents provider={provider} />}
    </div>
  )
}

function useHealth(every = 0) {
  const [h, setH] = useState<Health | null>(null)
  const [loading, setLoading] = useState(false)
  const run = useCallback(async () => {
    setLoading(true)
    try { setH((await core.rpc("health:check", [], true)) as Health) } catch { /* the core is down: the sidebar says so */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { void run(); if (!every) return; const t = setInterval(run, every); return () => clearInterval(t) }, [run, every])
  return { h, loading, run }
}

/** /health: the live checks (core, Chrome, coding agent, Brain, connectors...), refreshed every 15 seconds. */
export function HealthPage() {
  const { h, loading, run } = useHealth(15000)
  const fromUrl = () => (param("tab") === "activity" || segs()[0] === "activity" ? "activity" : "health")
  const [tab, setTab] = useState<"health" | "activity">(fromUrl)
  useEffect(() => { const f = () => setTab(fromUrl()); window.addEventListener("popstate", f); return () => window.removeEventListener("popstate", f) }, [])
  const here = useLocation(); const hereKey = here.pathname + here.search
  useEffect(() => setTab(fromUrl()), [hereKey])
  const pick = (t: "health" | "activity") => { setTab(t); history.replaceState(null, "", t === "health" ? "/health" : "/health?tab=activity") }
  return (
    <PageShell icon={HeartPulse} title="Health & activity" description="Checks that everything Sqiril Copilot needs is working, and a log of what it did in your tabs.">
      <Tabs value={tab} onValueChange={(v) => pick(v as "health" | "activity")}>
        <TabsList variant="line" className="h-9 border-b">
          <TabsTrigger value="health" className="px-4 text-sm"><HeartPulse className="size-4" />Health</TabsTrigger>
          <TabsTrigger value="activity" className="px-4 text-sm"><Activity className="size-4" />Activity</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === "health" ? <HealthTab h={h} loading={loading} run={run} /> : <ActivityView />}
    </PageShell>
  )
}
