import { lazy, Suspense, useEffect, useState } from "react"
import type { LucideIcon } from "lucide-react"
import { ArrowUpCircle, CalendarClock, Database, HeartPulse, Rocket, Plug, BarChart3, Bot, Brain, FlaskConical, Settings2, KeyRound, FolderOpen, LayoutDashboard, Package, PanelRight } from "lucide-react"
import { core } from "@/lib/core"
import { segs } from "@/lib/route"
import "@/lib/sqiril" // sets window.sqiril, the same API the screens from SqirilBrowser expect
import { Logo, Wordmark } from "@/components/logo"
import { Overview } from "@/components/overview"
import { PageShell } from "@/components/page-shell"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"

// Each page is its own chunk, loaded when it is first opened; the overview (the landing page) stays in the main bundle.
const lazyPage = <T extends string>(load: () => Promise<Record<T, React.ComponentType<any>>>, name: T) => lazy(() => load().then((m) => ({ default: m[name] })))
const KnowledgePanel = lazyPage(() => import("@/components/knowledge-panel"), "KnowledgePanel")
const SiteKnowledgePage = lazyPage(() => import("@/components/site-packs-page"), "SiteKnowledgePage")
const ConnectorsPage = lazyPage(() => import("@/components/connectors-page"), "ConnectorsPage")
const WebTestingPage = lazyPage(() => import("@/components/web-testing-page"), "WebTestingPage")
const MyFilesSection = lazyPage(() => import("@/components/my-files-page"), "MyFilesSection")
const SettingsPanel = lazyPage(() => import("@/components/settings-panel"), "SettingsPanel")
const MemoryPage = lazyPage(() => import("@/components/memory-page"), "MemoryPage")
const RemindersPage = lazyPage(() => import("@/components/reminders-page"), "RemindersPage")
const UsagePanel = lazyPage(() => import("@/components/usage-panel"), "UsagePanel")
const MaintenancePanel = lazyPage(() => import("@/components/maintenance-panel"), "MaintenancePanel")
const setup = () => import("@/components/setup-page")
const SetupPage = lazyPage(setup, "SetupPage"), HealthPage = lazyPage(setup, "HealthPage"), AgentsTab = lazyPage(setup, "AgentsTab")

type Page = "overview" | "brain" | "packs" | "connectors" | "webtest" | "files" | "usage" | "mcp" | "updates" | "setup" | "health" | "settings" | "ai" | "memory" | "reminders"
const GROUPS: { label: string; items: { id: Page; label: string; icon: LucideIcon }[] }[] = [
  { label: "", items: [
    { id: "setup", label: "Get started", icon: Rocket },
  ] },
  { label: "Workspace", items: [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "reminders", label: "Reminders & watchers", icon: CalendarClock },
  ] },
  { label: "Knowledge", items: [
    { id: "brain", label: "Brain", icon: Brain },
    { id: "memory", label: "Memory", icon: Database },
    { id: "packs", label: "Site packs", icon: Package },
    { id: "connectors", label: "Connectors", icon: KeyRound },
    { id: "webtest", label: "Web testing", icon: FlaskConical },
    { id: "files", label: "My files", icon: FolderOpen },
  ] },
  { label: "System", items: [
    { id: "ai", label: "Models & agents", icon: Bot },
    { id: "health", label: "Health & activity", icon: HeartPulse },
    { id: "mcp", label: "Connect MCP", icon: Plug },
    { id: "updates", label: "Updates & data", icon: ArrowUpCircle },
    { id: "usage", label: "Usage", icon: BarChart3 },
    { id: "settings", label: "Settings", icon: Settings2 },
  ] },
]
const ALL = GROUPS.flatMap((g) => g.items)
// /activity is the Activity tab of the Health page now.
const fromUrl = (): Page => (segs()[0] === "activity" ? "health" : ALL.find((p) => p.id === segs()[0])?.id ?? "overview")

function Dot({ on }: { on: boolean }) {
  return <span className={cn("relative inline-flex size-2 rounded-full", on ? "bg-emerald-500" : "bg-muted-foreground/40")}>{on && <span className="absolute inset-0 animate-ping rounded-full bg-emerald-500/60" />}</span>
}

// The control panel: every Sqiril control. Chat is not here; it lives in the extension's side panel.
export default function App() {
  const [page, setPage] = useState<Page>(fromUrl)
  const [conn, setConn] = useState({ core: core.connected, ext: core.extension })
  const go = (p: Page) => { setPage(p); history.pushState(null, "", p === "overview" ? "/" : `/${p}`) }
  useEffect(() => { const f = () => setPage(fromUrl()); window.addEventListener("popstate", f); return () => window.removeEventListener("popstate", f) }, [])
  useEffect(() => core.on(() => setConn({ core: core.connected, ext: core.extension })), [])

  return (
    <div className="flex h-screen bg-background text-sm text-foreground">
      <aside className="flex w-60 shrink-0 flex-col border-r bg-muted/30">
        <div className="flex items-center gap-2.5 px-5 pt-5 pb-4">
          <Logo className="size-7" />
          <div className="grid gap-1 leading-tight"><Wordmark className="h-[17px] w-auto self-start" /><span className="text-[11px] text-muted-foreground">Control panel</span></div>
        </div>
        <nav className="flex-1 overflow-auto px-3 pb-3">
          {GROUPS.map((g, gi) => (
            <div key={g.label || gi} className={cn("grid gap-0.5", gi > 0 && "mt-4")}>
              {g.label && <div className="px-3 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{g.label}</div>}
              {g.items.map((p) => {
                const on = page === p.id
                return (
                  <button key={p.id} type="button" onClick={() => go(p.id)} aria-current={on ? "page" : undefined}
                    className={cn("group flex items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors", on ? "bg-background font-medium shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-background/60 hover:text-foreground")}>
                    <p.icon className={cn("size-4 transition-colors", on && "text-primary")} />{p.label}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>
        <Separator />
        <div className="grid gap-2 p-4 text-xs">
          <div className="flex items-center justify-between"><span className="flex items-center gap-2"><Dot on={conn.core} />Core</span><Badge variant={conn.core ? "secondary" : "outline"}>{conn.core ? "running" : "offline"}</Badge></div>
          <div className="flex items-center justify-between"><span className="flex items-center gap-2"><Dot on={conn.ext} />Chrome</span><Badge variant={conn.ext ? "secondary" : "outline"}>{conn.ext ? "connected" : "not paired"}</Badge></div>
          <p className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground"><PanelRight className="size-3" />Chat is in Chrome's side panel</p>
        </div>
      </aside>

      <main className="aurora min-w-0 flex-1 overflow-auto">
      <Suspense fallback={null}>
        {page === "overview" && <Overview go={(p) => go(p as Page)} />}
        {page === "brain" && <KnowledgePanel />}
        {page === "packs" && <SiteKnowledgePage />}
        {page === "connectors" && <ConnectorsPage />}
        {page === "webtest" && <WebTestingPage />}
        {page === "files" && <PageShell icon={FolderOpen} title="My files" description="Files the copilot can attach when a page asks for one."><Card><CardContent><MyFilesSection /></CardContent></Card></PageShell>}
        {page === "setup" && <SetupPage />}
        {page === "health" && <HealthPage />}
        {page === "mcp" && <PageShell icon={Plug} title="Connect MCP" description="Let outside coding agents use your Chrome through Sqiril Copilot."><AgentsTab /></PageShell>}
        {page === "updates" && <PageShell icon={ArrowUpCircle} title="Updates and data" description="Check for a new version, move your Brain to another computer, and send problem reports."><MaintenancePanel /></PageShell>}
        {page === "usage" && <PageShell icon={BarChart3} title="Usage" description="What the copilot has used, and an estimate of what it cost."><Card><CardContent><UsagePanel /></CardContent></Card></PageShell>}
        {page === "reminders" && <RemindersPage />}
        {page === "memory" && <MemoryPage />}
        {page === "ai" && <SettingsPanel section="ai" onClose={() => go("overview")} onSaved={() => {}} onDirty={() => {}} />}
        {page === "settings" && <SettingsPanel section="general" onClose={() => go("overview")} onSaved={() => {}} onDirty={() => {}} />}
      </Suspense>
      </main>
    </div>
  )
}
