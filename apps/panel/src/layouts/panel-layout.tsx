import { FeedNotices } from "@/components/feed-notices"
import { Suspense, useEffect, useState } from "react"
import { Link, Outlet, useLocation, useNavigate } from "react-router"
import type { LucideIcon } from "lucide-react"
import { LayoutGrid, CalendarClock, Database, HeartPulse, Plug, Blocks, BarChart3, Bot, Brain, FlaskConical, Settings2, KeyRound, FolderOpen, LayoutDashboard, Package, PanelLeftClose, PanelLeftOpen, PanelRight, ArrowUpCircle } from "lucide-react"
import { core } from "@/lib/core"
import "@/lib/sqiril" // sets window.sqiril, the same API the screens from SqirilBrowser expect
import { Logo, Wordmark } from "@/components/logo"
import { UpdateBanner } from "@/components/update-banner"
import { ExtensionBanner } from "@/components/extension-banner"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"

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
// The menu entry that is lit for an address: the page's own, or its parent's when it is a tab inside another page. /activity is the Activity tab of the Health page.
const pageOf = (pathname: string): Page => { const first = pathname.split("/").filter(Boolean)[0]; return first === "activity" ? "health" : ALL.find((p) => p.id === first)?.id ?? "overview" }
const pathOf = (p: Page) => (p === "overview" ? "/" : `/${p}`)

function Dot({ on }: { on: boolean }) {
  return <span className={cn("relative inline-flex size-2 rounded-full", on ? "bg-emerald-500" : "bg-muted-foreground/40")}>{on && <span className="absolute inset-0 animate-ping rounded-full bg-emerald-500/60" />}</span>
}

// The control panel: every Sqiril control. Chat is not here; it lives in the extension's side panel.
export default function PanelLayout() {
  const { pathname } = useLocation()
  const go = useNavigate()
  const page = pageOf(pathname)
  const [conn, setConn] = useState({ core: core.connected, ext: core.extension })
  // The side menu can fold down to a strip of icons; the choice is remembered. Ctrl/⌘ B does the same.
  const [slim, setSlim] = useState(() => localStorage.getItem("sqiril.sidebar") === "slim")
  const toggle = () => setSlim((v) => { localStorage.setItem("sqiril.sidebar", v ? "wide" : "slim"); return !v })
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b" && !e.shiftKey && !e.altKey) { e.preventDefault(); toggle() } }
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k)
  }, [])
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
        else go("/setup")
      } catch { /* the core is not ready: try again on the next connect */ }
    }, 1500)
    return () => { live = false; clearTimeout(t) }
  }, [conn.core])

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
                  <Link key={p.id} to={pathOf(p.id)} aria-current={on ? "page" : undefined} title={slim ? p.label : undefined} aria-label={p.label}
                    className={cn("group relative flex items-center rounded-lg py-2 text-left transition-colors", slim ? "justify-center px-0" : "gap-3 px-3", on ? "bg-background font-medium shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-background/60 hover:text-foreground")}>
                    <p.icon className={cn("size-4 shrink-0 transition-colors", on && "text-primary")} />{!slim && p.label}
                    {p.id === "settings" && newVer && (slim ? <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary" /> : <Badge className="ml-auto" title={`Version ${newVer} is available`}>New</Badge>)}
                  </Link>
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
            <Link key={t.id} to={pathOf(t.id)} role="tab" aria-selected={page === t.id}
              className={cn("relative rounded-md px-3 py-1.5 text-sm transition-colors", page === t.id ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {t.label}
              {t.id === "updates" && newVer && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />}
            </Link>
          ))}
        </div>
      )}
      <Suspense fallback={null}><Outlet /></Suspense>
      </main>
    </div>
  )
}
