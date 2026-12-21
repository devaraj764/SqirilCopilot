import { navigate } from "@/lib/route"
import { useEffect, useState } from "react"
import { Activity, ArrowRight, BarChart3, Blocks, Brain, CalendarClock, Check, Circle, FolderOpen, KeyRound, LayoutGrid, Package, PanelRight, Plug, Sparkles, TriangleAlert, Workflow } from "lucide-react"
import { core } from "@/lib/core"
import { CloudPill, useCloudStatus } from "@/components/cloud-status"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { fmtCost, fmtTokens } from "@/lib/usage"
import { describeActivity } from "@/lib/activity"
import { cn } from "@/lib/utils"
import type { UsageSummary } from "@/env"

const ago = (t: number) => { const s = Math.max(1, Math.round((Date.now() - t) / 1000)); return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago` }

type Data = {
  entities: number; relations: number; saved: number
  packs: number; operations: number; shortcuts: number
  reminders: number; watchers: number; files: number; chatCount: number
  apps: number; servers: number
  usage: UsageSummary | null
  chats: { id: string; title: string; updated: number }[]
  activity: { tool: string; what: string; url?: string; ok: boolean; error?: string; at: number }[]
  flow: { name?: string; goal?: string } | null
  provider: string
}

const TINT = {
  orange: "bg-orange-500/12 text-orange-600 dark:text-orange-400",
  sky: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
  amber: "bg-amber-500/12 text-amber-600 dark:text-amber-400",
  emerald: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
  pink: "bg-pink-500/12 text-pink-600 dark:text-pink-400",
} as const

function Stat({ icon: Icon, tint, title, value, sub, onClick }: { icon: typeof Brain; tint: keyof typeof TINT; title: string; value?: string | number | null; sub?: string | null; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="group text-left outline-none">
      <Card className="h-full transition-all group-hover:-translate-y-0.5 group-hover:shadow-md group-focus-visible:ring-2 group-focus-visible:ring-ring/40">
        <CardContent className="grid gap-3">
          <div className="flex items-center justify-between">
            <span className={cn("grid size-9 place-items-center rounded-xl", TINT[tint])}><Icon className="size-4" /></span>
            <ArrowRight className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          <div className="grid gap-0.5">
            {value == null ? <Skeleton className="h-7 w-16" /> : <span className="text-2xl leading-none font-semibold tabular-nums">{value}</span>}
            <span className="text-xs font-medium">{title}</span>
            {sub == null ? <Skeleton className="mt-1 h-3 w-28" /> : <span className="text-xs text-muted-foreground">{sub}</span>}
          </div>
        </CardContent>
      </Card>
    </button>
  )
}

function Block({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardContent className="grid gap-2">
        <div className="flex items-center justify-between"><h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h2>{action}</div>
        {children}
      </CardContent>
    </Card>
  )
}

export function Overview({ go }: { go: (page: string) => void }) {
  const [conn, setConn] = useState({ core: core.connected, ext: core.extension })
  const [d, setD] = useState<Data | null>(null)
  useEffect(() => core.on(() => setConn({ core: core.connected, ext: core.extension })), [])

  useEffect(() => {
    if (!conn.core) return
    const s = window.sqiril
    const load = async () => {
      const ok = <T,>(p: Promise<T>, d: T) => p.catch(() => d)
      const [bc, packs, sched, watch, files, usage, chats, act, flow, set, apps, servers] = await Promise.all([
        ok(s.brainCounts(), null), ok(s.packsList(), []), // the Brain is only counted here, never loaded
        ok(s.scheduleList(), []), ok(s.watchList(), []), ok(s.filesList(), []), ok(s.usageGet(), null), ok(s.chatsList(), []),
        ok(s.activityList(), []), ok(s.flowRunGet(), null), ok(s.getSettings(), null),
        ok(core.rpc("apps:list", [], true) as Promise<{ id: string }[]>, []), ok(core.rpc("mcpservers:list", [], true) as Promise<{ id: string }[]>, []),
      ])
      setD({
        entities: bc?.entities ?? 0, relations: bc?.relations ?? 0, saved: (bc?.tasks ?? 0) + (bc?.docs ?? 0),
        packs: packs.length, operations: packs.reduce((n, p) => n + (p.operations?.length ?? 0), 0), shortcuts: packs.reduce((n, p) => n + (p.shortcuts?.length ?? 0), 0),
        reminders: sched.length, watchers: watch.length, files: files.length, usage, chatCount: chats.length, chats: chats.slice(0, 5), activity: act.slice(0, 6),
        flow: flow as Data["flow"], provider: set?.provider ?? "", apps: apps.length, servers: servers.length,
      })
    }
    load()
    const t = setInterval(load, 8000)
    return () => clearInterval(t)
  }, [conn.core])

  const u = d?.usage?.today
  const cloud = useCloudStatus()
  const steps = [
    { done: conn.ext, title: "Connect Chrome", sub: "Load the extension once. It connects by itself after that.", cta: "Connect", run: () => navigate("/setup") },
    { done: !!d?.provider, title: "Choose your agent", sub: "Claude Code, Codex, Gemini or an API key.", cta: "Choose", run: () => go("ai") },
    { done: (d?.activity.length ?? 0) > 0, title: "Give it a first task", sub: "Open Chrome's side panel (click the extension icon) and ask something.", cta: null, run: () => {} },
  ]
  const left = steps.filter((x) => !x.done).length
  const showSetup = d != null && left > 0
  const failed = d?.activity.filter((a) => !a.ok).length ?? 0
  return (
    <div className="rise mx-auto flex max-w-6xl flex-col gap-6 px-8 py-8">
      {/* header: who is up, what is wrong */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1.5">
          <div className="flex items-center gap-2"><Sparkles className="size-4 text-primary" /><span className="text-xs font-medium tracking-wide text-primary uppercase">Sqiril Copilot</span></div>
          <h1 className="text-gradient w-fit text-3xl font-semibold tracking-tight">{conn.ext ? "Ready when you are." : "Almost there."}</h1>
          <p className="max-w-xl text-sm text-muted-foreground">{conn.ext ? "Ask in Chrome's side panel. It works in the tab you are looking at and asks before anything that matters. Everything stays on this computer." : "Connect Chrome and the copilot can work in your tabs. Everything stays on this computer."}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={conn.core ? "secondary" : "outline"}>{conn.core ? "Core running" : "Core offline"}</Badge>
          <Badge variant={conn.ext ? "secondary" : "outline"}>{conn.ext ? "Chrome connected" : "Chrome not connected"}</Badge>
          <CloudPill {...cloud} />
          {d?.provider && <Badge variant="outline"><Plug />{d.provider}</Badge>}
          {d?.flow && <Badge variant="outline"><Workflow />Flow running{d.flow.name ? `: ${d.flow.name}` : ""}</Badge>}
        </div>
      </div>

      {/* setup checklist: only until everything is done */}
      {showSetup && (
        <Card className="border-primary/30">
          <CardContent className="grid gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Finish setting up</h2>
              <span className="text-xs text-muted-foreground">{steps.length - left} of {steps.length} done</span>
            </div>
            <div className="grid gap-1">
              {steps.map((x) => (
                <div key={x.title} className="flex items-center gap-3 rounded-lg px-2 py-2">
                  <span className={cn("grid size-6 shrink-0 place-items-center rounded-full", x.done ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>{x.done ? <Check className="size-3.5" /> : <Circle className="size-4" />}</span>
                  <div className="grid min-w-0 flex-1"><span className={cn("text-sm font-medium", x.done && "text-muted-foreground line-through")}>{x.title}</span>{!x.done && <span className="text-xs text-muted-foreground">{x.sub}</span>}</div>
                  {!x.done && x.cta && <Button size="sm" variant="outline" onClick={x.run}>{x.cta}</Button>}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* stats */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={Brain} tint="orange" title="Brain" value={d?.entities} sub={d && `${d.relations} relations · ${d.saved} saved`} onClick={() => go("brain")} />
        <Stat icon={Package} tint="sky" title="Site packs" value={d?.packs} sub={d && `${d.operations} operations · ${d.shortcuts} shortcuts`} onClick={() => go("packs")} />
        <Stat icon={LayoutGrid} tint="pink" title="Apps" value={d?.apps} sub={d && (d.apps ? "installed, open from Apps" : "none yet, see what you can add")} onClick={() => go("apps")} />
        <Stat icon={Blocks} tint="emerald" title="MCP servers" value={d?.servers} sub={d && (d.servers ? "extra tools it can use" : "none yet, add one in a minute")} onClick={() => go("mcpservers")} />
        <Stat icon={FolderOpen} tint="amber" title="My files" value={d?.files} sub={d && (d.files ? "ready to attach in chat" : "drop files in to attach them")} onClick={() => go("files")} />
        <Stat icon={CalendarClock} tint="sky" title="Reminders & watchers" value={d && d.reminders + d.watchers} sub={d && `${d.reminders} reminders · ${d.watchers} watchers`} onClick={() => go("reminders")} />
        <Stat icon={BarChart3} tint="orange" title="Used today" value={u && fmtCost(u.cost, u.partial && u.cost <= 0)} sub={u && `${fmtTokens(u.input + u.output)} tokens`} onClick={() => go("usage")} />
        <Stat icon={Activity} tint="emerald" title="Activity" value={d?.activity.length} sub={d && (failed ? `${failed} needed attention` : "recent actions, all fine")} onClick={() => navigate("/health?tab=activity")} />
      </section>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <Block title="Recent activity" action={<Button variant="ghost" size="xs" onClick={() => navigate("/health?tab=activity")}>See all</Button>}>
          {d?.activity.length ? d.activity.map((a, i) => (
            <div key={i} className="flex items-center gap-3 rounded-lg px-2 py-2">
              <span className={cn("grid size-7 shrink-0 place-items-center rounded-lg", a.ok ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400" : "bg-amber-500/12 text-amber-600 dark:text-amber-400")}>{a.ok ? <Activity className="size-3.5" /> : <TriangleAlert className="size-3.5" />}</span>
              <div className="grid min-w-0 flex-1">
                <span className="truncate text-sm">{describeActivity(a).title}</span>
                <span className="truncate text-xs text-muted-foreground">{a.ok ? describeActivity(a).where || a.tool.replace(/_/g, " ") : (a.error || "Failed")}</span>
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">{ago(a.at)}</span>
            </div>
          )) : <p className="px-2 py-6 text-center text-xs text-muted-foreground">Nothing done yet. Ask something in Chrome's side panel and it shows up here.</p>}
        </Block>

        <Block title="Do more">
          {[
            { icon: LayoutGrid, title: "Add an app", sub: "Edit sheets, documents and slides with it", to: "apps" },
            { icon: Blocks, title: "Add an MCP server", sub: "Search, fetch pages and more tools", to: "mcpservers" },
            { icon: KeyRound, title: "Connect an app", sub: "Gmail, Slack, GitHub and more", to: "connectors" },
            { icon: CalendarClock, title: "Set a reminder or watcher", sub: "Have it check a page for you", to: "reminders" },
            { icon: Package, title: "Teach it a site", sub: "Flows and shortcuts for your tools", to: "packs" },
          ].map((q) => (
            <button key={q.to} type="button" onClick={() => go(q.to)} className="group flex items-center gap-3 rounded-lg px-2 py-2 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/40">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><q.icon className="size-4" /></span>
              <span className="grid min-w-0 flex-1"><span className="text-sm font-medium">{q.title}</span><span className="truncate text-xs text-muted-foreground">{q.sub}</span></span>
              <ArrowRight className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
            </button>
          ))}
          <p className="flex items-center gap-1.5 px-2 pt-2 text-xs text-muted-foreground"><PanelRight className="size-3.5" />Chat lives in Chrome's side panel.</p>
        </Block>
      </div>
    </div>
  )
}
