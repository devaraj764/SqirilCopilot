import { useEffect, useState } from "react"
import { Activity, ArrowRight, BarChart3, Brain, CalendarClock, Check, Copy, Eye, EyeOff, FolderOpen, KeyRound, MessageSquare, Package, PanelRight, Plug, Sparkles, Workflow } from "lucide-react"
import { core } from "@/lib/core"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { fmtCost, fmtTokens } from "@/lib/usage"
import { cn } from "@/lib/utils"
import type { UsageSummary } from "@/env"

const token = document.querySelector<HTMLMetaElement>('meta[name="sqiril-token"]')?.content ?? ""
const ago = (t: number) => { const s = Math.max(1, Math.round((Date.now() - t) / 1000)); return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago` }

type Data = {
  entities: number; relations: number; keywords: number; saved: number
  packs: number; flows: number; shortcuts: number
  reminders: number; watchers: number; files: number; chatCount: number
  usage: UsageSummary | null
  chats: { id: string; title: string; updated: number }[]
  activity: { tool: string; what: string; ok: boolean; at: number }[]
  flow: { name?: string; goal?: string } | null
  provider: string
}

const TINT = {
  violet: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
  sky: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
  amber: "bg-amber-500/12 text-amber-600 dark:text-amber-400",
  emerald: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
  pink: "bg-pink-500/12 text-pink-600 dark:text-pink-400",
  indigo: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400",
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
  const [show, setShow] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => core.on(() => setConn({ core: core.connected, ext: core.extension })), [])

  useEffect(() => {
    if (!conn.core) return
    const s = window.sqiril
    const load = async () => {
      const ok = <T,>(p: Promise<T>, d: T) => p.catch(() => d)
      const [ents, rels, kws, kb, packs, sched, watch, files, usage, chats, act, flow, set] = await Promise.all([
        ok(s.memEntities(), []), ok(s.memRelations(), []), ok(s.memKeywords(), []), ok(s.kbList(), []), ok(s.packsList(), []),
        ok(s.scheduleList(), []), ok(s.watchList(), []), ok(s.filesList(), []), ok(s.usageGet(), null), ok(s.chatsList(), []),
        ok(s.activityList(), []), ok(s.flowRunGet(), null), ok(s.getSettings(), null),
      ])
      setD({
        entities: ents.length, relations: rels.length, keywords: kws.length, saved: kb.length,
        packs: packs.length, flows: packs.reduce((n, p) => n + (p.flows?.length ?? 0), 0), shortcuts: packs.reduce((n, p) => n + (p.shortcuts?.length ?? 0), 0),
        reminders: sched.length, watchers: watch.length, files: files.length, usage, chatCount: chats.length, chats: chats.slice(0, 5), activity: act.slice(0, 6),
        flow: flow as Data["flow"], provider: set?.provider ?? "",
      })
    }
    load()
    const t = setInterval(load, 8000)
    return () => clearInterval(t)
  }, [conn.core])

  const u = d?.usage?.today
  const copy = () => { navigator.clipboard.writeText(token); setCopied(true); setTimeout(() => setCopied(false), 1500) }
  return (
    <div className="rise mx-auto flex max-w-6xl flex-col gap-6 px-8 py-8">
      {/* hero */}
      <Card className="overflow-hidden">
        <CardContent className="grid gap-5 md:grid-cols-[1fr_auto] md:items-center">
          <div className="grid gap-2">
            <div className="flex items-center gap-2"><Sparkles className="size-4 text-primary" /><span className="text-xs font-medium tracking-wide text-primary uppercase">Sqiril Copilot</span></div>
            <h1 className="text-gradient w-fit text-3xl font-semibold tracking-tight">Your copilot, on your Chrome.</h1>
            <p className="max-w-xl text-sm text-muted-foreground">Ask in Chrome's side panel. It works in the tab you are looking at, asks before anything that matters, and remembers what it learns. Everything stays on this computer.</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Badge variant={conn.core ? "secondary" : "outline"}>{conn.core ? "Core running" : "Core offline"}</Badge>
              <Badge variant={conn.ext ? "secondary" : "outline"}>{conn.ext ? "Chrome connected" : "Chrome not paired"}</Badge>
              {d?.provider && <Badge variant="outline"><Plug />Runs on {d.provider}</Badge>}
              {d?.flow && <Badge variant="outline"><Workflow />Flow in progress{d.flow.name ? `: ${d.flow.name}` : ""}</Badge>}
            </div>
          </div>
          <div className="hidden size-28 place-items-center rounded-3xl bg-primary/10 ring-1 ring-primary/15 md:grid"><PanelRight className="size-10 text-primary" /></div>
        </CardContent>
      </Card>

      {!conn.ext && (
        <Card className="border-primary/30">
          <CardContent className="grid gap-3">
            <div className="flex items-center gap-2 font-medium"><KeyRound className="size-4 text-primary" />Pair Chrome<Button variant="outline" size="sm" className="ml-auto" onClick={() => { history.pushState(null, "", "?page=setup&tab=guide"); window.dispatchEvent(new PopStateEvent("popstate")) }}>Open the install guide</Button></div>
            <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
              <li>Open <code>chrome://extensions</code>, turn on Developer mode, press Load unpacked and choose the <code>extension</code> folder.</li>
              <li>Click the Sqiril Copilot icon. The chat opens in Chrome's side panel.</li>
              <li>Paste this token and press Pair.</li>
            </ol>
            <div className="flex gap-2">
              <Input readOnly type={show ? "text" : "password"} value={token} className="font-mono" />
              <Button variant="outline" size="icon" onClick={() => setShow(!show)} aria-label={show ? "Hide token" : "Show token"}>{show ? <EyeOff /> : <Eye />}</Button>
              <Button variant="outline" size="icon" onClick={copy} aria-label="Copy token">{copied ? <Check /> : <Copy />}</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* stats */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={Brain} tint="violet" title="Brain" value={d?.entities} sub={d && `${d.relations} relations · ${d.keywords} keywords · ${d.saved} saved`} onClick={() => go("brain")} />
        <Stat icon={Package} tint="sky" title="Site knowledge" value={d?.packs} sub={d && `${d.flows} flows · ${d.shortcuts} shortcuts`} onClick={() => go("packs")} />
        <Stat icon={CalendarClock} tint="amber" title="Reminders & watchers" value={d && d.reminders + d.watchers} sub={d && `${d.reminders} reminders · ${d.watchers} watchers`} onClick={() => go("brain")} />
        <Stat icon={FolderOpen} tint="emerald" title="My files" value={d?.files} sub={d && "ready to attach"} onClick={() => go("files")} />
        <Stat icon={BarChart3} tint="pink" title="Used today" value={u && fmtCost(u.cost, u.partial && u.cost <= 0)} sub={u && `${fmtTokens(u.input + u.output)} tokens`} onClick={() => go("usage")} />
        <Stat icon={MessageSquare} tint="indigo" title="Chats" value={d?.chatCount} sub={d && "saved conversations"} onClick={() => go("chats")} />
        <Stat icon={Activity} tint="sky" title="Activity" value={d?.activity.length} sub={d && "recent actions"} onClick={() => go("activity")} />
        <Stat icon={PanelRight} tint="violet" title="Chat" value="Side panel" sub="click the extension icon" onClick={() => {}} />
      </section>

      {/* recent */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Block title="Recent chats" action={<Button variant="ghost" size="xs" onClick={() => go("chats")}>See all</Button>}>
          {d?.chats.length ? d.chats.map((c) => (
            <button key={c.id} type="button" onClick={() => go("chats")} className="flex items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted">
              <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-indigo-500/12 text-indigo-600 dark:text-indigo-400"><MessageSquare className="size-3.5" /></span>
              <span className="min-w-0 flex-1 truncate text-sm">{c.title}</span><span className="shrink-0 text-xs text-muted-foreground">{ago(c.updated)}</span>
            </button>
          )) : <p className="px-2 py-6 text-center text-xs text-muted-foreground">No chats yet. Open the side panel in Chrome and ask for something.</p>}
        </Block>
        <Block title="Recent activity" action={<Button variant="ghost" size="xs" onClick={() => go("activity")}>See all</Button>}>
          {d?.activity.length ? d.activity.map((a, i) => (
            <div key={i} className="flex items-center gap-3 rounded-lg px-2 py-2">
              <span className={cn("grid size-7 shrink-0 place-items-center rounded-lg", a.ok ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400" : "bg-amber-500/12 text-amber-600 dark:text-amber-400")}><Activity className="size-3.5" /></span>
              <span className="min-w-0 flex-1 truncate text-sm">{a.what || a.tool}</span><span className="shrink-0 text-xs text-muted-foreground">{ago(a.at)}</span>
            </div>
          )) : <p className="px-2 py-6 text-center text-xs text-muted-foreground">Nothing done yet.</p>}
        </Block>
      </div>
    </div>
  )
}
