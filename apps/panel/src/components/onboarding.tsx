import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowLeft, ArrowRight, Blocks, Brain, Check, CircleCheck, Copy, ExternalLink, FolderOpen, Globe, HardDrive, LayoutGrid, Loader2, ShieldCheck, Sparkles } from "lucide-react"
import { Logo, Wordmark } from "@/components/logo"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useFeed } from "@/components/feed-notices"
import { InstallAgent } from "@/components/install-agent"
import { PROVIDERS, ModelApiCard, isLocalUrl } from "@/components/settings-panel"
import { ExtensionsPageArt, FolderPickerArt, PinArt, ToolbarMenuArt, guessOS } from "@/components/setup-visuals"
import type { Provider, PublicSettings } from "@/env"
import { core } from "@/lib/core"
import { navigate } from "@/lib/route"
import { cn } from "@/lib/utils"

const kbd = "rounded border bg-muted px-1.5 py-0.5 font-mono text-[0.8em] text-foreground"

function useConnected() {
  const [c, setC] = useState({ core: core.connected, ext: core.extension })
  useEffect(() => core.on(() => setC({ core: core.connected, ext: core.extension })), [])
  return c
}

function CopyLine({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="flex items-center gap-2">
      <Input readOnly aria-label={label} value={text} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
      <Button variant="outline" size="icon" aria-label={`Copy ${label}`} onClick={() => { void navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500) }}>{done ? <Check /> : <Copy />}</Button>
    </div>
  )
}

function Welcome() {
  return (
    <div className="grid gap-7">
      <div className="grid gap-3">
        <span className="w-fit rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">Setup takes about two minutes</span>
        <h1 className="text-gradient w-fit text-4xl leading-tight font-semibold tracking-tight">Your copilot,<br />on your Chrome.</h1>
        <p className="max-w-md text-base text-muted-foreground">Add a small extension to Chrome and pick the AI that does the work. Then ask in Chrome's side panel, and add apps and tools whenever you want more.</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-3">
        {([
          [Globe, "Your own Chrome", "Works in the tab you are looking at, already signed in."],
          [ShieldCheck, "You stay in charge", "Sending, buying or deleting always waits for your yes."],
          [HardDrive, "Stays on this computer", "Memory, files and settings are stored here."],
        ] as const).map(([Icon, t, d]) => (
          <li key={t} className="grid content-start gap-2 rounded-2xl border bg-background/60 p-4">
            <span className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary"><Icon className="size-4" /></span>
            <span className="text-sm font-medium">{t}</span>
            <span className="text-xs leading-relaxed text-muted-foreground">{d}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

const CHROME_TITLES = ["Open Chrome", "Open the extensions page", "Turn on Developer mode", "Click Load unpacked", "Choose the Sqiril folder"] as const

/** One click at a time: what to click, with a drawing that rings it. `index` is which of the five; Onboarding moves between them and
 *  moves on by itself when the extension connects. */
function ChromeStep({ index, connected }: { index: number; connected: boolean }) {
  const [dir, setDir] = useState("~/.sqiril-copilot/extension")
  const [opened, setOpened] = useState<"" | "ok" | "fail">("")
  const [shown, setShown] = useState<"" | "ok" | "fail">("")
  const os = guessOS()
  useEffect(() => { core.rpc("health:check", [], true).then((h) => { const d = (h as { extensionDir?: string }).extensionDir; if (d) setDir(d) }).catch(() => {}) }, [])
  const openChrome = async () => {
    const r = (await core.rpc("service:openChrome", [], true).catch(() => ({ ok: false }))) as { ok: boolean }
    setOpened(r.ok ? "ok" : "fail")
  }
  const show = async () => { const r = (await core.rpc("service:showExtension", [], true).catch(() => ({ ok: false }))) as { ok: boolean }; setShown(r.ok ? "ok" : "fail") }
  const pick = os === "mac" ? <>press <span className={kbd}>⌘ ⇧ G</span>, paste, press Return, then click <b>Open</b></> : <>press <span className={kbd}>Ctrl L</span>, paste, press Enter, then click <b>{os === "windows" ? "Select Folder" : "Open"}</b></>

  if (connected) return (
    <div className="grid gap-5">
      <div className="flex items-center gap-4 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5" role="status" aria-live="polite">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-emerald-500/20"><CircleCheck className="size-6 text-emerald-500" /></span>
        <span className="grid gap-0.5"><span className="text-lg font-semibold">Chrome is connected</span><span className="text-sm text-muted-foreground">Pin it so it is one click away: click the puzzle piece in Chrome's toolbar, then the pin next to Sqiril Copilot.</span></span>
      </div>
      <PinArt />
    </div>
  )
  const TEXT: React.ReactNode[] = [
    "Click the button, or switch to Chrome if it is already open.",
    <>Click the <b>puzzle-piece button</b> at the top right of Chrome, then <b>Manage extensions</b>.</>,
    <>Click the <b>Developer mode</b> switch at the top right of the page.</>,
    <>A row of buttons appears at the top left. Click <b>Load unpacked</b>.</>,
    <>In the window that opens, {pick}.</>,
  ]
  const BODY: React.ReactNode[] = [
    <div key="0" className="flex flex-wrap items-center gap-3 rounded-2xl border bg-background/60 p-5">
      <Button size="lg" onClick={openChrome}><ExternalLink />Open Chrome</Button>
      {opened === "ok" && <span className="text-sm text-muted-foreground">Chrome is open. Click Done, next.</span>}
      {opened === "fail" && <span className="text-sm text-muted-foreground">Could not start it from here. Open Chrome yourself, then click Done, next.</span>}
    </div>,
    <div key="1" className="grid gap-2"><ToolbarMenuArt /><p className="text-xs text-muted-foreground">No puzzle piece? Click the <b>⋮</b> menu, then <b>Extensions</b>, then <b>Manage extensions</b>.</p></div>,
    <ExtensionsPageArt key="2" focus="toggle" />,
    <ExtensionsPageArt key="3" focus="load" />,
    <div key="4" className="grid gap-3">
      <CopyLine text={dir} label="extension folder" />
      <FolderPickerArt os={os} />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={show}><FolderOpen />Show the folder</Button>
        {shown === "ok" && <span className="text-xs text-muted-foreground">Opened. You can also drag it onto the extensions page.</span>}
        {shown === "fail" && <span className="text-xs text-muted-foreground">Could not open it. Copy the path instead.</span>}
      </div>
    </div>,
  ]
  return (
    <div className="grid gap-5">
      <div className="grid gap-1.5">
        <span className="text-xs font-medium tracking-wide text-primary uppercase">Click {index + 1} of {CHROME_TITLES.length}</span>
        <h2 className="text-2xl font-semibold tracking-tight">{CHROME_TITLES[index]}</h2>
        <p className="text-sm text-muted-foreground">{TEXT[index]}</p>
      </div>
      {BODY[index]}
    </div>
  )
}

// The coding agents Sqiril can register itself with (the same four as Connect agents): found on this computer -> added automatically.
const AUTO_AGENTS: { id: Provider; name: string }[] = [
  { id: "claude-code", name: "Claude Code" }, { id: "codex", name: "Codex" }, { id: "antigravity", name: "Antigravity" }, { id: "opencode", name: "OpenCode" },
]
type McpRow = { id: Provider; name: string; state: "adding" | "added" | "failed"; msg?: string }

/** Adds Sqiril's browser tools to every coding agent found on this computer, once, while the person sets up. Lives in Onboarding so
 *  going Back and Next does not run it again. Turning it off removes what it added. */
function useAutoMcp() {
  const [on, setOn] = useState(true)
  const [rows, setRows] = useState<McpRow[]>([])
  const started = useRef(false)
  const start = useCallback((found: Record<Provider, string | null>) => {
    if (started.current) return
    const todo = AUTO_AGENTS.filter((a) => found[a.id])
    if (!todo.length) return
    started.current = true
    setRows(todo.map((a) => ({ ...a, state: "adding" as const })))
    void (async () => {
      for (const a of todo) {
        const r = await window.sqiril.mcpInstall(a.id).catch((e: unknown) => ({ ok: false, error: String((e as Error)?.message ?? e) }))
        setRows((rs) => rs.map((x) => (x.id === a.id ? { ...x, state: r.ok ? "added" : "failed", msg: r.ok ? undefined : r.error } : x)))
      }
    })()
  }, [])
  const toggle = async (v: boolean, found: Record<Provider, string | null> | null) => {
    setOn(v)
    if (v) { if (found) start(found); return }
    const added = rows.filter((r) => r.state === "added")
    started.current = false; setRows([])
    for (const a of added) await window.sqiril.mcpRemove(a.id).catch(() => {})
  }
  return { on, rows, start, toggle, linked: rows.filter((r) => r.state === "added").map((r) => r.name) }
}
type AutoMcp = ReturnType<typeof useAutoMcp>

function AgentStep({ onReady, auto }: { onReady: (ok: boolean) => void; auto: AutoMcp }) {
  const [s, setS] = useState<PublicSettings | null>(null)
  const [found, setFound] = useState<Record<Provider, string | null> | null>(null)
  useEffect(() => { window.sqiril.getSettings().then(setS).catch(() => {}); window.sqiril.detectAgents().then(setFound).catch(() => {}) }, [])
  useEffect(() => { if (found && auto.on) auto.start(found) }, [found, auto])
  const pick = async (id: Provider) => { const r = await window.sqiril.setSettings({ provider: id }); if (r.ok && r.settings) setS(r.settings) }
  const cur = PROVIDERS.find((p) => p.id === s?.provider)
  const ok = !!(s && (s.provider === "api" ? s.apiKeySet || isLocalUrl(s.apiUrl) : found?.[s.provider]))
  useEffect(() => { onReady(ok) }, [ok, onReady])
  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <h2 className="text-2xl font-semibold tracking-tight">Choose the AI that does the work</h2>
        <p className="text-sm text-muted-foreground">Sqiril uses a coding agent you already have, with its own sign-in, so no API key is needed. Or use any model with your own key.</p>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Coding agent">
        {PROVIDERS.map((p) => {
          const on = s?.provider === p.id, ver = found?.[p.id]
          return (
            <label key={p.id} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors", on ? "border-primary bg-primary/5" : "hover:bg-muted")}>
              <input type="radio" name="onboard-provider" className="mt-1 accent-[var(--primary)]" checked={on} onChange={() => pick(p.id)} />
              <span className="grid flex-1 gap-0.5">
                <span className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{p.title}</span>
                  {found && p.id !== "api" && <Badge variant={ver ? "secondary" : "outline"}>{ver ? "Installed" : "Not found"}</Badge>}</span>
                <span className="text-xs text-muted-foreground">{p.blurb}</span>
              </span>
            </label>
          )
        })}
      </div>
      {found && AUTO_AGENTS.some((a) => found[a.id]) && (
        <div className="grid gap-2.5 rounded-xl border p-3">
          <label className="flex items-start gap-3">
            <span className="grid flex-1 gap-0.5">
              <span className="text-sm font-medium">Let my coding agents use Sqiril too</span>
              <span className="text-xs text-muted-foreground">Adds Sqiril's browser tools to the agents found on this computer, so they can open pages, click and test a web app in your Chrome. Sending, buying and deleting still wait for your yes. Restart an agent that is already running. Turn this off to take it back.</span>
            </span>
            <Switch aria-label="Add Sqiril to my coding agents" checked={auto.on} onCheckedChange={(v) => void auto.toggle(v, found)} />
          </label>
          {auto.rows.length > 0 && (
            <ul className="grid gap-1.5" aria-label="Coding agents">
              {auto.rows.map((r) => (
                <li key={r.id} className="flex items-center gap-2 text-xs">
                  {r.state === "adding" ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : r.state === "added" ? <CircleCheck className="size-3.5 text-emerald-500" /> : <span className="size-3.5 rounded-full border-2 border-destructive/60" />}
                  <span className="font-medium">{r.name}</span>
                  <span className={cn("min-w-0 flex-1 truncate", r.state === "failed" ? "text-destructive" : "text-muted-foreground")} title={r.msg}>
                    {r.state === "adding" ? "Adding…" : r.state === "added" ? "Added" : `Could not add: ${r.msg || "unknown error"}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {s && cur?.id === "api" && <ModelApiCard s={s} mode={isLocalUrl(s.apiUrl) ? "local" : "hosted"} onSaved={setS} />}
      {cur && cur.id !== "api" && found && !found[cur.id] && (
        <div className="grid gap-2 rounded-xl bg-muted p-3">
          <p className="text-xs">Install {cur.title}, then run <span className={kbd}>{cur.cmd}</span> once in a terminal to sign in.</p>
          <InstallAgent id={cur.id} title={cur.title} opensPage={cur.install.startsWith("Install ") || (cur.id === "opencode" && /Win/i.test(navigator.userAgent))} onDone={() => window.sqiril.detectAgents().then(setFound)} />
        </div>
      )}
    </div>
  )
}

function Ready({ chrome, agent, linked, open }: { chrome: boolean; agent: boolean; linked: string[]; open: (path: string) => void }) {
  const feed = useFeed()
  const desktop = "__TAURI_INTERNALS__" in window
  const [login, setLogin] = useState<boolean | null>(null)
  useEffect(() => { if (desktop) import("@/lib/desktop").then((d) => d.autostart.get()).then(setLogin).catch(() => {}) }, [desktop])
  const toggle = async (v: boolean) => { try { await (await import("@/lib/desktop")).autostart.set(v); setLogin(v) } catch { /* keep the old value */ } }
  const rows: [string, boolean, string][] = [
    ["Sqiril Copilot is running", true, ""],
    ["Chrome is connected", chrome, "Do it later from Overview"],
    ["Coding agent chosen", agent, "Pick one in Models & agents"],
    ...(linked.length ? [[`Sqiril added to ${linked.join(", ")}`, true, ""] as [string, boolean, string]] : []),
  ]
  return (
    <div className="grid gap-5">
      <div className="grid gap-1.5">
        <h2 className="text-2xl font-semibold tracking-tight">{chrome && agent ? "You are ready" : "Almost there"}</h2>
        <p className="text-sm text-muted-foreground">{chrome ? "Click the Sqiril icon in Chrome to open the chat." : "Connect Chrome when you are ready, then click the Sqiril icon to open the chat."}</p>
      </div>
      <ul className="grid gap-2">
        {rows.map(([t, ok, later]) => (
          <li key={t} className="flex items-center gap-3 rounded-xl border p-3 text-sm">
            {ok ? <CircleCheck className="size-4 text-emerald-500" /> : <span className="size-4 rounded-full border-2 border-muted-foreground/40" />}
            <span className="flex-1">{t}</span>{!ok && <span className="text-xs text-muted-foreground">{later}</span>}
          </li>
        ))}
      </ul>
      {login !== null && (
        <label className="flex items-center gap-4 rounded-xl border p-3">
          <span className="grid flex-1 gap-0.5"><span className="text-sm font-medium">Start Sqiril Copilot when I log in</span><span className="text-xs text-muted-foreground">Runs quietly in the tray, so the chat is always ready.</span></span>
          <Switch checked={login} onCheckedChange={toggle} />
        </label>
      )}
      <div className="grid gap-2">
        <div className="text-sm font-medium">Make it more useful</div>
        <ul className="grid gap-2 sm:grid-cols-3">
          {([
            [LayoutGrid, "Add an app", "Edit sheets, documents and slides", "/apps"],
            [Blocks, "Add an MCP server", "Extra tools: search, fetch pages", "/mcpservers"],
            [Brain, "See your Brain", "What it learns about you, and what you can pin", "/brain"],
          ] as const).map(([Icon, t, d, to]) => (
            <li key={t}>
              <button type="button" onClick={() => open(to)} className="group grid h-full w-full content-start gap-1.5 rounded-xl border p-3 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/40">
                <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary"><Icon className="size-4" /></span>
                <span className="text-sm font-medium">{t}</span>
                <span className="text-xs text-muted-foreground">{d}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="grid gap-2">
        <div className="flex items-center gap-2 text-sm font-medium"><Sparkles className="size-4 text-primary" />Try asking</div>
        <ul className="flex flex-wrap gap-2">
          {(feed?.tryAsking?.length ? feed.tryAsking : ["Summarize this page", "Find a vegetarian recipe for 4 and save the ingredients", "Every Monday, check my GitHub notifications"]).map((t) => <li key={t} className="rounded-lg bg-muted px-2.5 py-1 text-xs">{t}</li>)}
        </ul>
      </div>
    </div>
  )
}

// The pages in order. The five Chrome clicks are pages of their own, so one Back and one Next walk the whole flow.
const GROUPS = ["Welcome", "Add to Chrome", "Choose your AI", "Ready"] as const
const PAGES = [0, 1, 1, 1, 1, 1, 2, 3] as const            // page -> group
const FIRST_CHROME = 1, LAST_CHROME = 5, AGENT = 6, READY = 7

/** First-run setup, full screen: a rail of steps on the left, one card on the right. Marks itself done in settings. */
export function Onboarding({ onDone }: { onDone: () => void }) {
  const [p, setP] = useState(0)
  const [agentOk, setAgentOk] = useState(false)
  const auto = useAutoMcp()
  const { ext } = useConnected()
  const was = useRef(ext)
  // Moves on by itself when Chrome connects while a Chrome page is showing (not when it was already connected).
  useEffect(() => {
    const inChrome = p >= FIRST_CHROME && p <= LAST_CHROME
    if (ext && !was.current && inChrome) { const t = setTimeout(() => setP((x) => (x >= FIRST_CHROME && x <= LAST_CHROME ? AGENT : x)), 1800); was.current = ext; return () => clearTimeout(t) }
    was.current = ext
  }, [ext, p])
  const finish = () => { void window.sqiril.setSettings({ onboarded: true }); onDone() }
  const finishAt = (path: string) => { finish(); setTimeout(() => navigate(path), 0) }
  const g = PAGES[p], last = p === READY
  const waiting = p === LAST_CHROME && !ext
  return (
    <div className="aurora flex h-screen bg-background text-sm text-foreground">
      <aside className="hidden w-72 shrink-0 flex-col justify-between p-8 md:flex">
        <div className="grid gap-10">
          <div className="flex items-center gap-2.5"><Logo className="size-8" /><Wordmark className="h-[18px] w-auto" /></div>
          <ol className="grid gap-1" aria-label="Setup steps">
            {GROUPS.map((t, k) => {
              const passed = k < g, done = k === 1 ? ext && g >= 1 : passed, skipped = k === 1 && passed && !ext, now = k === g
              return (
                <li key={t} className="grid" aria-current={now ? "step" : undefined}>
                  <div className={cn("flex items-center gap-3 rounded-xl px-2 py-2", now && "bg-card shadow-sm")}>
                    <span className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold", done ? "bg-emerald-500 text-white" : now ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{done ? <Check className="size-3.5" /> : skipped ? "–" : k + 1}</span>
                    <span className={cn("text-sm", now ? "font-semibold" : done ? "text-foreground" : "text-muted-foreground")}>{t}</span>
                    {skipped && <span className="ml-auto text-[11px] text-muted-foreground">skipped</span>}
                  </div>
                  {k === 1 && now && !ext && (
                    <ul className="mt-1 mb-1 ml-5 grid gap-0.5 border-l pl-4">
                      {CHROME_TITLES.map((c, n) => (
                        <li key={c}><button type="button" onClick={() => setP(FIRST_CHROME + n)} className={cn("w-full rounded-md px-2 py-1 text-left text-xs transition-colors", p === FIRST_CHROME + n ? "bg-primary/10 font-medium text-primary" : p > FIRST_CHROME + n ? "text-muted-foreground line-through decoration-muted-foreground/40" : "text-muted-foreground hover:text-foreground")}>{c}</button></li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ol>
        </div>
        {!last && <button type="button" onClick={finish} className="w-fit text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">Skip setup</button>}
      </aside>

      <main className="flex min-w-0 flex-1 flex-col p-4 md:py-8 md:pr-8 md:pl-0">
        <div className="mb-3 flex items-center gap-2 md:hidden">
          <Logo className="size-6" /><Wordmark className="h-[15px] w-auto" /><span className="flex-1" />
          <span className="text-xs text-muted-foreground">{GROUPS[g]}</span>
          {!last && <Button variant="ghost" size="sm" onClick={finish}>Skip</Button>}
        </div>
        <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col overflow-hidden rounded-3xl border bg-card shadow-sm">
          <div className="rise flex min-h-0 flex-1 flex-col overflow-auto px-8 py-8" key={p}>
            {p === 0 && <div className="my-auto"><Welcome /></div>}
            {p >= FIRST_CHROME && p <= LAST_CHROME && <ChromeStep index={p - FIRST_CHROME} connected={ext} />}
            {p === AGENT && <AgentStep onReady={setAgentOk} auto={auto} />}
            {p === READY && <div className="my-auto"><Ready chrome={ext} agent={agentOk} linked={auto.linked} open={finishAt} /></div>}
          </div>
          <footer className="flex items-center gap-2 border-t bg-muted/30 px-8 py-4">
            {p > 0 && <Button variant="ghost" onClick={() => setP(p - 1)}><ArrowLeft />Back</Button>}
            <span className="flex-1" />
            {waiting && <span className="mr-2 flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Waiting for the extension…</span>}
            {last
              ? <Button size="lg" onClick={finish}><Check />Open the control panel</Button>
              : p === 0 ? <Button size="lg" onClick={() => setP(1)}>Get started<ArrowRight /></Button>
              : waiting ? <Button variant="outline" onClick={() => setP(AGENT)}>Skip for now<ArrowRight /></Button>
              : <Button size="lg" onClick={() => setP(ext && p <= LAST_CHROME ? AGENT : p + 1)}>{p >= FIRST_CHROME && p < LAST_CHROME ? "Done, next" : "Continue"}<ArrowRight /></Button>}
          </footer>
        </div>
      </main>
    </div>
  )
}
