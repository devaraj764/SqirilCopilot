import { FeedNotices } from "@/components/feed-notices"
import { lazy, Suspense, useEffect, useState } from "react"
import type { LucideIcon } from "lucide-react"
import { LayoutGrid, ArrowLeft, ArrowUpCircle, CalendarClock, Database, HeartPulse, Plug, Blocks, BarChart3, Bot, Brain, FlaskConical, Settings2, KeyRound, FolderOpen, LayoutDashboard, Package, PanelLeftClose, PanelLeftOpen, PanelRight } from "lucide-react"
import { core } from "@/lib/core"
import { segs } from "@/lib/route"
import "@/lib/sqiril" // sets window.sqiril, the same API the screens from SqirilBrowser expect
import { Logo, Wordmark } from "@/components/logo"
import { Overview } from "@/components/overview"
import { UpdateBanner } from "@/components/update-banner"
import { ExtensionBanner } from "@/components/extension-banner"
import { PageShell } from "@/components/page-shell"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"

// Each page is its own chunk, loaded when it is first opened; the overview (the landing page) stays in the main bundle.
const lazyPage = <T extends string>(load: () => Promise<Record<T, React.ComponentType<any>>>, name: T) => lazy(() => load().then((m) => ({ default: m[name] })))
const KnowledgePanel = lazyPage(() => import("@/components/knowledge-panel"), "KnowledgePanel")
const SiteKnowledgePage = lazyPage(() => import("@/components/site-packs-page"), "SiteKnowledgePage")
const ConnectorsPage = lazyPage(() => import("@/components/connectors-page"), "ConnectorsPage")
const McpServersPage = lazyPage(() => import("@/components/mcp-servers-section"), "McpServersPage")
const AppsPage = lazyPage(() => import("@/components/apps-page"), "AppsPage")
const WebTestingPage = lazyPage(() => import("@/components/web-testing-page"), "WebTestingPage")
const FilesRoute = lazyPage(() => import("@/components/file-page"), "FilesRoute")
const SettingsPanel = lazyPage(() => import("@/components/settings-panel"), "SettingsPanel")
const MemoryPage = lazyPage(() => import("@/components/memory-page"), "MemoryPage")
const RemindersPage = lazyPage(() => import("@/components/reminders-page"), "RemindersPage")
const UsagePanel = lazyPage(() => import("@/components/usage-panel"), "UsagePanel")
const MaintenancePanel = lazyPage(() => import("@/components/maintenance-panel"), "MaintenancePanel")
const setup = () => import("@/components/setup-page")
const Onboarding = lazyPage(() => import("@/components/onboarding"), "Onboarding"), HealthPage = lazyPage(setup, "HealthPage"), AgentsTab = lazyPage(setup, "AgentsTab")

type Page = "overview" | "brain" | "packs" | "connectors" | "webtest" | "files" | "usage" | "mcp" | "mcpservers" | "apps" | "updates" | "setup" | "health" | "settings" | "ai" | "memory" | "reminders"
const GROUPS: { label: string; items: { id: Page; label: string; icon: LucideIcon }[] }[] = [
  { label: "Workspace", items: [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "reminders", label: "Reminders & watchers", icon: CalendarClock },
  ] },
  { label: "Knowledge", items: [
    { id: "brain", label: "Brain & memory", icon: Brain },
    { id: "packs", label: "Site packs", icon: Package },
    { id: "files", label: "Files", icon: FolderOpen },
  ] },
  { label: "Tools", items: [
    { id: "connectors", label: "Connectors", icon: KeyRound },
    { id: "webtest", label: "Web testing", icon: FlaskConical },
    { id: "apps", label: "Apps", icon: LayoutGrid },
    { id: "mcpservers", label: "MCP servers", icon: Blocks },
  ] },
  { label: "System", items: [
    { id: "ai", label: "Models & agents", icon: Bot },
    { id: "health", label: "Health & activity", icon: HeartPulse },
    { id: "settings", label: "Settings", icon: Settings2 },
  ] },
]
// Pages that live as a tab inside another page: they keep their own address (/usage) but the menu shows the parent.
const TABS: Record<string, { id: Page; label: string }[]> = {
  brain: [{ id: "brain", label: "Brain" }, { id: "memory", label: "Memory" }],
  settings: [{ id: "settings", label: "General" }, { id: "usage", label: "Usage" }, { id: "updates", label: "Updates & data" }],
}
const PARENT: Partial<Record<Page, Page>> = { memory: "brain", usage: "settings", updates: "settings", mcp: "ai" } // the coding-agent setup is reached from Models & agents
const ALL = [...GROUPS.flatMap((g) => g.items), { id: "memory" as Page, label: "Memory", icon: Database }, { id: "mcp" as Page, label: "Use Sqiril from coding agents", icon: Plug }, { id: "usage" as Page, label: "Usage", icon: BarChart3 }, { id: "updates" as Page, label: "Updates & data", icon: ArrowUpCircle }, { id: "setup" as Page, label: "Set up", icon: Settings2 }] // memory, usage and updates are tabs; /setup is the first-run wizard: none are in the menu
// /activity is the Activity tab of the Health page now.
const fromUrl = (): Page => (segs()[0] === "activity" ? "health" : ALL.find((p) => p.id === segs()[0])?.id ?? "overview")

function Dot({ on }: { on: boolean }) {
  return <span className={cn("relative inline-flex size-2 rounded-full", on ? "bg-emerald-500" : "bg-muted-foreground/40")}>{on && <span className="absolute inset-0 animate-ping rounded-full bg-emerald-500/60" />}</span>
}

// The control panel: every Sqiril control. Chat is not here; it lives in the extension's side panel.
export default function App() {
  const [page, setPage] = useState<Page>(fromUrl)
  const [conn, setConn] = useState({ core: core.connected, ext: core.extension })
  // The side menu can fold down to a strip of icons; the choice is remembered. Ctrl/⌘ B does the same.
  const [slim, setSlim] = useState(() => localStorage.getItem("sqiril.sidebar") === "slim")
  const toggle = () => setSlim((v) => { localStorage.setItem("sqiril.sidebar", v ? "wide" : "slim"); return !v })
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b" && !e.shiftKey && !e.altKey) { e.preventDefault(); toggle() } }
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k)
  }, [])
  const go = (p: Page) => { setPage(p); history.pushState(null, "", p === "overview" ? "/" : `/${p}`) }
  useEffect(() => { const f = () => setPage(fromUrl()); window.addEventListener("popstate", f); return () => window.removeEventListener("popstate", f) }, [])
  useEffect(() => core.on(() => setConn({ core: core.connected, ext: core.extension })), [])
  // Tell people when a newer version is out: ask GitHub once when the panel opens (and again every 12 hours it stays open). Only the version number is fetched.
  const [newVer, setNewVer] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    const look = async () => {
      try {
        let u = await window.sqiril.updateGet()
        if (u && (!u.checked || Date.now() - u.checked > 12 * 3600_000)) u = await window.sqiril.updateCheck()
        if (live) setNewVer(u && u.status === "available" ? u.latest?.version ?? "new" : null)
      } catch { /* offline or core not ready: no badge */ }
    }
    look(); const t = setInterval(look, 12 * 3600_000)
    return () => { live = false; clearInterval(t) }
  }, [conn.core])

  // First run: the setup wizard, unless Chrome is already connected (someone who set it up before it existed).
  useEffect(() => {
    if (!conn.core) return
    let live = true
    const t = setTimeout(async () => {
      try {
        const st = await window.sqiril.getSettings()
        if (!live || st.onboarded) return
        if (core.extension) void window.sqiril.setSettings({ onboarded: true })
        else go("setup")
      } catch { /* the core is not ready: try again on the next connect */ }
    }, 1500)
    return () => { live = false; clearTimeout(t) }
  }, [conn.core])

  if (page === "setup") return <Suspense fallback={null}><Onboarding onDone={() => go("overview")} /></Suspense>

  return (
    <div className="flex h-screen bg-background text-sm text-foreground">
      <aside className={cn("flex shrink-0 flex-col border-r bg-muted/30 transition-[width] duration-200", slim ? "w-14" : "w-60")}>
        <div className={cn("flex items-center pt-5 pb-4", slim ? "flex-col gap-3 px-0" : "gap-2.5 px-5")}>
          <Logo className="size-7 shrink-0" />
          {!slim && <div className="grid min-w-0 flex-1 gap-1 leading-tight"><Wordmark className="h-[17px] w-auto self-start" /><span className="text-[11px] text-muted-foreground">Control panel</span></div>}
          <button type="button" onClick={toggle} aria-label={slim ? "Expand the menu" : "Collapse the menu"} aria-expanded={!slim} title={`${slim ? "Expand" : "Collapse"} the menu (Ctrl B)`}
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground">
            {slim ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
          </button>
        </div>
        <nav className={cn("flex-1 overflow-x-hidden overflow-y-auto pb-3", slim ? "px-2" : "px-3")}>
          {GROUPS.map((g, gi) => (
            <div key={g.label || gi} className={cn("grid gap-0.5", gi > 0 && (slim ? "mt-3 border-t pt-3" : "mt-4"))}>
              {g.label && !slim && <div className="px-3 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{g.label}</div>}
              {g.items.map((p) => {
                const on = (PARENT[page] ?? page) === p.id
                return (
                  <button key={p.id} type="button" onClick={() => go(p.id)} aria-current={on ? "page" : undefined} title={slim ? p.label : undefined} aria-label={p.label}
                    className={cn("group relative flex items-center rounded-lg py-2 text-left transition-colors", slim ? "justify-center px-0" : "gap-3 px-3", on ? "bg-background font-medium shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-background/60 hover:text-foreground")}>
                    <p.icon className={cn("size-4 shrink-0 transition-colors", on && "text-primary")} />{!slim && p.label}
                    {p.id === "settings" && newVer && (slim ? <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary" /> : <Badge className="ml-auto" title={`Version ${newVer} is available`}>New</Badge>)}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>
        <Separator />
        {slim ? (
          <div className="grid justify-items-center gap-3 py-4" aria-label="Status">
            <span title={conn.core ? "Core running" : "Core offline"}><Dot on={conn.core} /></span>
            <span title={conn.ext ? "Chrome connected" : "Chrome not paired"}><Dot on={conn.ext} /></span>
          </div>
        ) : (
          <div className="grid gap-2 p-4 text-xs">
            <div className="flex items-center justify-between"><span className="flex items-center gap-2"><Dot on={conn.core} />Core</span><Badge variant={conn.core ? "secondary" : "outline"}>{conn.core ? "running" : "offline"}</Badge></div>
            {!conn.core && core.problem && <p role="alert" className="rounded-md bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive">{core.problem}</p>}
            <div className="flex items-center justify-between"><span className="flex items-center gap-2"><Dot on={conn.ext} />Chrome</span><Badge variant={conn.ext ? "secondary" : "outline"}>{conn.ext ? "connected" : "not paired"}</Badge></div>
            <p className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground"><PanelRight className="size-3" />Chat is in Chrome's side panel</p>
          </div>
        )}
      </aside>

      <main className="aurora min-w-0 flex-1 overflow-auto">
      {/* one notice at a time: the Chrome extension one (it blocks things) wins over "a new version is out" */}
      <div className="[&>*:nth-child(n+2)]:hidden"><ExtensionBanner /><UpdateBanner ready={conn.core} /></div>
      <FeedNotices />
      {TABS[PARENT[page] ?? page] && (
        <div className="mx-auto flex w-full max-w-4xl gap-1 px-8 pt-6" role="tablist">
          {TABS[PARENT[page] ?? page].map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={page === t.id} onClick={() => go(t.id)}
              className={cn("relative rounded-md px-3 py-1.5 text-sm transition-colors", page === t.id ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {t.label}
              {t.id === "updates" && newVer && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />}
            </button>
          ))}
        </div>
      )}
      <Suspense fallback={null}>
        {page === "overview" && <Overview go={(p) => go(p as Page)} />}
        {page === "brain" && <KnowledgePanel />}
        {page === "packs" && <SiteKnowledgePage />}
        {page === "connectors" && <ConnectorsPage />}
        {page === "webtest" && <WebTestingPage />}
        {page === "files" && <FilesRoute />}
        {page === "health" && <HealthPage />}
        {page === "mcpservers" && <McpServersPage />}
        {page === "apps" && <AppsPage />}
        {page === "mcp" && <PageShell icon={Plug} title="Use Sqiril from your coding agent" description="Let Claude Code, Codex and other coding agents drive your Chrome through Sqiril Copilot. (To give the Copilot tools from other MCP servers, see MCP servers.)" actions={<Button size="sm" variant="ghost" onClick={() => go("ai")}><ArrowLeft className="size-3.5" />Models & agents</Button>}><AgentsTab /></PageShell>}
        {page === "updates" && <PageShell icon={ArrowUpCircle} title="Updates and data" description="Check for a new version, move your Brain to another computer, and send problem reports."><MaintenancePanel /></PageShell>}
        {page === "usage" && <PageShell icon={BarChart3} title="Usage" description="How many tokens the copilot has used, and how many of them counted."><Card><CardContent><UsagePanel /></CardContent></Card></PageShell>}
        {page === "reminders" && <RemindersPage />}
        {page === "memory" && <MemoryPage />}
        {page === "ai" && <SettingsPanel section="ai" onClose={() => go("overview")} onSaved={() => {}} onDirty={() => {}} />}
        {page === "settings" && <SettingsPanel section="general" onClose={() => go("overview")} onSaved={() => {}} onDirty={() => {}} />}
      </Suspense>
      </main>
    </div>
  )
}
