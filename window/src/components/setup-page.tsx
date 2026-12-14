import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { Activity, ArrowLeft, ArrowRight, Check, ChevronDown, CircleAlert, CircleCheck, CircleX, Copy, Eye, EyeOff, FolderOpen, HeartPulse, KeyRound, Plug, RefreshCw, Rocket, Sparkles, Terminal } from "lucide-react"
import { PageShell } from "@/components/page-shell"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { ConnectAgents } from "@/components/connect-agents"
import type { Provider, PublicSettings } from "@/env"
import { Switch } from "@/components/ui/switch"
import { InstallAgent } from "@/components/install-agent"
import { HybridBrain } from "@/components/hybrid-brain"
import { PROVIDERS, ModelApiCard, isLocalUrl } from "@/components/settings-panel"
import { core } from "@/lib/core"
import { navigate, param, segs } from "@/lib/route"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ActivityView } from "@/components/activity-page"
import { cn } from "@/lib/utils"
import { ExtensionsPageArt, FolderPickerArt, PinArt, guessOS, type OS } from "@/components/setup-visuals"

type Check = { id: string; group: string; label: string; status: "ok" | "warn" | "fail"; detail?: string; fix?: string; muted?: boolean }
type Health = { checks: Check[]; ok: number; warn: number; fail: number; extensionDir: string; at: number }

const token = document.querySelector<HTMLMetaElement>('meta[name="sqiril-token"]')?.content ?? ""
const ICON = { ok: CircleCheck, warn: CircleAlert, fail: CircleX } as const
const TONE = { ok: "text-emerald-600 dark:text-emerald-400", warn: "text-amber-600 dark:text-amber-400", fail: "text-red-600 dark:text-red-400" } as const

function CopyBox({ text, label, secret }: { text: string; label?: string; secret?: boolean }) {
  const [done, setDone] = useState(false)
  const [show, setShow] = useState(!secret)
  return (
    <div className="flex items-center gap-2">
      <Input readOnly aria-label={label} type={show ? "text" : "password"} value={text} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
      {secret && <Button variant="outline" size="icon" aria-label={show ? "Hide" : "Show"} onClick={() => setShow(!show)}>{show ? <EyeOff /> : <Eye />}</Button>}
      <Button variant="outline" size="icon" aria-label="Copy" onClick={() => { navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500) }}>{done ? <Check /> : <Copy />}</Button>
    </div>
  )
}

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

// The extension's pair.js reads the token from this page and pairs by itself; it reports back through attributes on <html>.
function usePairState() {
  const read = () => ({ ext: document.documentElement.dataset.sqirilExtension === "ready", paired: document.documentElement.dataset.sqirilPaired === "1" })
  const [st, setSt] = useState(read)
  useEffect(() => {
    const o = new MutationObserver(() => setSt(read()))
    o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-sqiril-extension", "data-sqiril-paired"] })
    return () => o.disconnect()
  }, [])
  return st
}

function PairStatus() {
  const { ext, paired } = usePairState()
  const [manual, setManual] = useState(false)
  if (paired) return <p className="flex items-center gap-2 font-medium text-emerald-600 dark:text-emerald-400"><CircleCheck className="size-4" />Paired. Chrome is connected to this app, so you can skip this step.</p>
  return (
    <>
      {ext
        ? <><p>The extension is loaded but paired with something else (an older token, or another copy of Sqiril). Pair it with this app instead:</p>
            <div><Button size="sm" onClick={() => window.postMessage({ type: "sqiril-pair" }, location.origin)}>Pair this Chrome</Button></div></>
        : <p>Nothing to do: once the extension is loaded, it finds this page and pairs by itself. This line turns green when it has. If it does not, reload this page.</p>}
      {manual
        ? <><p>Or paste this pairing token into the side panel and press Pair. It only lets this computer's Chrome talk to this app.</p><CopyBox text={token} label="Pairing token" secret /></>
        : <button type="button" className="w-fit text-xs underline underline-offset-4" onClick={() => setManual(true)}>Pair by hand instead</button>}
    </>
  )
}

const code = "rounded bg-muted px-1 font-mono text-[0.85em]"

// The setup is a short list of steps, one open at a time. A step reports whether it is done; the steps bar shows where you are, and each
// step ends with Back and Continue. Any step can be opened from the bar or its header, so nothing is locked.
const STEPS = ["Running", "Chrome", "Agent", "Brain", "More"]
type Steps = { current: number; go: (n: number) => void; report: (n: number, done: boolean) => void; done: Record<number, boolean> }
const StepsCtx = createContext<Steps>({ current: 1, go: () => {}, report: () => {}, done: {} })

function Stage({ n, title, done, optional, summary, children }: { n: number; title: string; done?: boolean; optional?: boolean; summary?: React.ReactNode; children: React.ReactNode }) {
  const { current, go, report } = useContext(StepsCtx)
  useEffect(() => { report(n, !!done) }, [n, done, report])
  const shown = current === n
  return (
    <Card className={cn("gap-0 py-0", shown && "border-primary/40 shadow-sm", !shown && done && "border-emerald-500/30")}><CardContent className="grid gap-3 py-4">
      <button type="button" className="flex items-center gap-3 text-left" aria-expanded={shown} onClick={() => go(shown ? 0 : n)}>
        <span className={cn("grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold ring-1", done ? "bg-emerald-500/15 text-emerald-600 ring-emerald-500/30 dark:text-emerald-400" : "bg-primary/10 text-primary ring-primary/15")}>
          {done ? <Check className="size-3.5" /> : n}
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex items-center gap-2 text-sm font-medium">{title}{optional && <Badge variant="outline" className="font-normal">Optional</Badge>}</span>
          {summary && <span className="text-xs text-muted-foreground">{summary}</span>}
        </span>
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", shown && "rotate-180")} />
      </button>
      {shown && (
        <div className="grid gap-3 pl-10 text-sm text-muted-foreground">
          {children}
          <div className="flex items-center gap-2 border-t pt-3">
            {n > 1 && <Button size="sm" variant="ghost" onClick={() => go(n - 1)}><ArrowLeft />Back</Button>}
            <span className="flex-1" />
            {n < STEPS.length
              ? <Button size="sm" variant={done || optional ? "default" : "outline"} onClick={() => go(n + 1)}>{done || optional ? "Continue" : "Skip for now"}<ArrowRight /></Button>
              : <Button size="sm" onClick={() => go(0)}><Check />Finish</Button>}
          </div>
        </div>
      )}
    </CardContent></Card>
  )
}

/** The steps bar: where you are, and what is done. */
function StepsBar() {
  const { current, go, done } = useContext(StepsCtx)
  const finished = STEPS.slice(0, 4).filter((_, i) => done[i + 1]).length
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{current ? <>Step <b className="text-foreground">{current}</b> of {STEPS.length}: {STEPS[current - 1]}</> : finished === 4 ? "Everything is set up" : "Pick a step to continue"}</span>
        <span>{finished} of 4 done</span>
      </div>
      <ol className="grid grid-cols-5 gap-1.5">
        {STEPS.map((t, i) => {
          const n = i + 1, d = !!done[n], on = current === n
          return (
            <li key={t}><button type="button" onClick={() => go(n)} aria-current={on ? "step" : undefined} className="group grid w-full gap-1 text-left">
              <span className={cn("h-1.5 rounded-full transition-colors", d ? "bg-emerald-500" : on ? "bg-primary" : "bg-muted group-hover:bg-muted-foreground/30")} />
              <span className={cn("truncate text-[11px]", on ? "font-medium text-foreground" : "text-muted-foreground")}>{n}. {t}</span>
            </button></li>
          )
        })}
      </ol>
    </div>
  )
}

function Sub({ n, title, children }: { n: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <p className="text-sm font-medium text-foreground"><span className="mr-2 text-xs text-primary">{n}</span>{title}</p>
      {children}
    </div>
  )
}

function RunningStage() {
  const [svc, setSvc] = useState<{ autostart: string; background: boolean; npx: boolean; platform: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState("")
  useEffect(() => { core.rpc("service:get", [], true).then((x) => setSvc(x as never)).catch(() => {}) }, [])
  const on = !!svc?.autostart.startsWith("on")
  const toggle = async (v: boolean) => {
    setBusy(true); setNote("")
    const r = (await core.rpc("service:autostart", [v], true).catch((e) => ({ ok: false, error: String(e) }))) as { ok: boolean; note?: string; error?: string; autostart?: string }
    if (r.autostart) setSvc((x) => (x ? { ...x, autostart: r.autostart! } : x))
    setNote(r.ok ? r.note ?? "" : r.error ?? "Could not change it"); setBusy(false)
  }
  return (
    <Stage n={1} title="Sqiril Copilot is running" done summary={on ? "Starts by itself when you log in" : svc?.background ? "Running in the background" : "Running in a terminal: closing it stops Sqiril"}>
      <p>Installing is done: this page comes from the app running on your computer. The chat in Chrome works while it runs.</p>
      <label className="flex items-center gap-4 rounded-xl border p-3">
        <span className="grid flex-1 gap-0.5">
          <span className="text-sm font-medium text-foreground">Start Sqiril Copilot when I log in</span>
          <span className="text-xs">Runs quietly in the background, so the chat is always ready. You can turn this off here or with <code className={code}>sqiril-copilot autostart off</code>.</span>
        </span>
        <Switch checked={on} disabled={!svc || busy || svc.npx} onCheckedChange={toggle} />
      </label>
      {svc?.npx && <p className="text-xs text-amber-700 dark:text-amber-400">Started with npx, which runs from a temporary cache. To start at login, install it: <code className={code}>npm install -g sqiril-copilot</code></p>}
      {note && <p className="text-xs">{note}</p>}
      <details className="text-xs">
        <summary className="cursor-pointer select-none">Terminal commands</summary>
        <ul className="mt-2 grid gap-1">
          <li><code className={code}>sqiril-copilot start</code> runs it in the background, <code className={code}>stop</code> stops it, <code className={code}>status</code> shows if it is running</li>
          <li><code className={code}>sqiril-copilot</code> runs it in the terminal instead (Ctrl+C stops it)</li>
          <li><code className={code}>sqiril-copilot setup</code> reopens this guide, <code className={code}>logs</code> shows its output</li>
        </ul>
      </details>
    </Stage>
  )
}

const OS_NAME: Record<OS, string> = { windows: "Windows", mac: "macOS", linux: "Linux" }

function ExtensionStage({ dir }: { dir: string }) {
  const { ext, paired } = usePairState()
  const [shown, setShown] = useState<"" | "ok" | "fail">("")
  const [os, setOs] = useState<OS>(guessOS)
  return (
    <Stage n={2} title="Add the extension to Chrome" done={paired} summary={paired ? "Loaded and paired" : ext ? "Loaded, not paired yet" : "About a minute"}>
      <Sub n="a" title="Open Chrome's extensions page">
        <p>Web pages can't open <code className={code}>chrome://</code> addresses, so do it yourself: open a new tab (<kbd className={code}>{os === "mac" ? "⌘ T" : "Ctrl T"}</kbd>), copy the address below, paste it into the address bar and press Enter.</p>
        <CopyBox text="chrome://extensions" label="Extensions page address" />
      </Sub>
      <Sub n="b" title="Turn on Developer mode">
        <p>Use the switch at the top right of the extensions page. A row of buttons appears under the title.</p>
        <ExtensionsPageArt focus="toggle" />
      </Sub>
      <Sub n="c" title="Press Load unpacked and pick this folder">
        <ExtensionsPageArt focus="load" />
        <CopyBox text={dir} label="Extension folder" />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={async () => { const r = (await core.rpc("service:showExtension", [], true).catch(() => ({ ok: false }))) as { ok: boolean }; setShown(r.ok ? "ok" : "fail") }}><FolderOpen />Show the folder</Button>
          {shown === "ok" && <span className="text-xs">Opened in your file manager.</span>}
          {shown === "fail" && <span className="text-xs">Could not open it; copy the path instead.</span>}
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-muted p-1 text-xs" role="tablist" aria-label="Your system">
          {(Object.keys(OS_NAME) as OS[]).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={os === k} onClick={() => setOs(k)} className={cn("flex-1 rounded-md px-3 py-1.5 font-medium transition-colors", os === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>{OS_NAME[k]}</button>
          ))}
        </div>
        <FolderPickerArt os={os} />
        <ol className="grid list-decimal gap-1 pl-5 text-xs">
          {os === "windows" && <>
            <li>In the picker, click the address bar at the top (or press <kbd className={code}>Ctrl L</kbd>), paste the path and press Enter.</li>
            <li>You should now be inside the <code className={code}>extension</code> folder, with <code className={code}>manifest.json</code> in the list. Press <b className="text-foreground">Select Folder</b>.</li>
            <li>To browse instead of pasting, open your user folder (<code className={code}>C:\\Users\\you</code>) and go into <code className={code}>.sqiril-copilot</code>, then <code className={code}>extension</code>.</li>
          </>}
          {os === "mac" && <>
            <li>In the picker press <kbd className={code}>⌘ ⇧ G</kbd>, paste the path and press Enter (or Go).</li>
            <li>Folders starting with a dot are hidden on a Mac. Pasting the path works anyway. To browse to it instead, press <kbd className={code}>⌘ ⇧ .</kbd> to show hidden folders.</li>
            <li>With the <code className={code}>extension</code> folder open, press <b className="text-foreground">Open</b>.</li>
          </>}
          {os === "linux" && <>
            <li>In the picker press <kbd className={code}>Ctrl L</kbd>, paste the path and press Enter.</li>
            <li>Folders starting with a dot are hidden. Pasting the path works anyway; to browse there, press <kbd className={code}>Ctrl H</kbd> to show hidden folders.</li>
            <li>With the <code className={code}>extension</code> folder open, press <b className="text-foreground">Open</b> (some systems say Select).</li>
          </>}
        </ol>
        <p className="text-xs">Chrome should now list <b className="text-foreground">Sqiril Copilot</b>. If it shows an error about the manifest, you picked a folder above or below <code className={code}>extension</code>.</p>
      </Sub>
      <Sub n="d" title="Pin it, and pair">
        <p>Click the puzzle piece in Chrome's toolbar and pin <b className="text-foreground">Sqiril Copilot</b>. Pairing happens by itself:</p>
        <PinArt />
        <PairStatus />
      </Sub>
      <Sub n="e" title="Reload tabs you already had open"><p>Press F5 on them: the selection bar is added to a page when it loads.</p></Sub>
    </Stage>
  )
}

function AgentStage() {
  const [s, setS] = useState<PublicSettings | null>(null)
  const [found, setFound] = useState<Record<Provider, string | null> | null>(null)
  useEffect(() => { window.sqiril.getSettings().then(setS).catch(() => {}); window.sqiril.detectAgents().then(setFound).catch(() => {}) }, [])
  const pick = async (id: Provider) => { const r = await window.sqiril.setSettings({ provider: id }); if (r.ok && r.settings) setS(r.settings) }
  const cur = PROVIDERS.find((p) => p.id === s?.provider)
  const ok = !!(s && found?.[s.provider])
  return (
    <Stage n={3} title="Choose the coding agent that does the work" done={ok} summary={cur ? `${cur.title}${found ? (found[cur.id] ? " · installed" : " · not installed") : ""}` : "Checking…"}>
      <p>Sqiril Copilot uses an AI coding agent you already have, with its own sign-in and plan, so no API key is needed. Or choose Model API to use any OpenAI-compatible model with your own key, or a local one.</p>
      <div className="grid gap-2" role="radiogroup">
        {PROVIDERS.map((p) => {
          const on = s?.provider === p.id, ver = found?.[p.id]
          return (
            <label key={p.id} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors", on ? "border-primary bg-primary/5" : "hover:bg-muted")}>
              <input type="radio" name="onboard-provider" className="mt-1 accent-[var(--primary)]" checked={on} onChange={() => pick(p.id)} />
              <span className="grid flex-1 gap-0.5">
                <span className="flex items-center justify-between gap-2"><span className="text-sm font-medium text-foreground">{p.title}</span>
                  {found && <Badge variant={ver ? "secondary" : "outline"}>{ver ? "Installed" : "Not found"}</Badge>}</span>
                <span className="text-xs">{p.blurb}</span>
              </span>
            </label>
          )
        })}
      </div>
      {s && cur?.id === "api" && <ModelApiCard s={s} mode={isLocalUrl(s.apiUrl) ? "local" : "hosted"} onSaved={setS} />}
      {cur && cur.id !== "api" && found && !found[cur.id] && (
        <div className="grid gap-2 rounded-xl bg-muted p-3">
          <p className="text-xs">Install {cur.title}, then run <code className="rounded bg-background px-1">{cur.cmd}</code> once in a terminal to sign in.</p>
          <InstallAgent id={cur.id} title={cur.title} opensPage={cur.install.startsWith("Install ") || (cur.id === "opencode" && /Win/i.test(navigator.userAgent))} onDone={() => window.sqiril.detectAgents().then(setFound)} />
        </div>
      )}
    </Stage>
  )
}

function BrainStage() {
  const [s, setS] = useState<PublicSettings | null>(null)
  const [more, setMore] = useState(false)
  useEffect(() => { window.sqiril.getSettings().then(setS).catch(() => {}) }, [])
  const set = async (p: Partial<PublicSettings>) => { const r = await window.sqiril.setSettings(p); if (r.ok && r.settings) setS(r.settings) }
  return (
    <Stage n={4} title="The Brain: what it remembers" done summary={s ? (s.learnFromChats !== false ? "Learns from tasks" : "Does not learn from tasks") + (s.semanticSearch ? " · Hybrid Brain on" : "") : undefined}>
      <p>The Brain is a private file on this computer: facts you tell it, how websites work, and flows it can repeat. Nothing is uploaded. You can see and edit everything in <a className="underline underline-offset-4" href="/brain" onClick={(e) => { e.preventDefault(); navigate("/brain") }}>Brain</a>.</p>
      <label className="flex items-center gap-4 rounded-xl border p-3">
        <span className="grid flex-1 gap-0.5"><span className="text-sm font-medium text-foreground">Learn from tasks</span>
          <span className="text-xs">After a task, remember what you told it and how sites work, and save flows for next time.</span></span>
        <Switch checked={s?.learnFromChats !== false} disabled={!s} onCheckedChange={(v) => set({ learnFromChats: v })} />
      </label>
      {more ? <HybridBrain /> : <button type="button" className="w-fit text-xs underline underline-offset-4" onClick={() => setMore(true)}>Hybrid Brain: search by meaning with a small local model (optional)</button>}
    </Stage>
  )
}

function ExtrasStage() {
  const [provider, setProvider] = useState<Provider | null>(null)
  const [mcp, setMcp] = useState(false)
  useEffect(() => { window.sqiril.getSettings().then((x) => setProvider(x.provider)).catch(() => {}) }, [])
  return (
    <Stage n={5} title="Connect more" optional done={false} summary="Services, and your coding agent in the terminal">
      <div className="grid gap-2 sm:grid-cols-2">
        <a href="/connectors" onClick={(e) => { e.preventDefault(); navigate("/connectors") }} className="grid gap-1 rounded-xl border p-3 hover:bg-muted">
          <span className="flex items-center gap-2 text-sm font-medium text-foreground"><KeyRound className="size-4 text-primary" />Connectors</span>
          <span className="text-xs">GitHub, Notion, Slack and more through their APIs: faster and steadier than clicking through the website.</span>
        </a>
        <button type="button" onClick={() => setMcp(!mcp)} className="grid gap-1 rounded-xl border p-3 text-left hover:bg-muted">
          <span className="flex items-center gap-2 text-sm font-medium text-foreground"><Plug className="size-4 text-primary" />Connect MCP</span>
          <span className="text-xs">Let Claude Code, Codex and others open and test pages in your Chrome while you code.</span>
        </button>
      </div>
      {mcp && provider && <ConnectAgents provider={provider} />}
    </Stage>
  )
}

function GuideTab({ h }: { h: Health | null }) {
  const dir = h?.extensionDir ?? "~/.sqiril-copilot/extension"
  const [current, setCurrent] = useState(-1) // -1: not chosen yet, so open the first step that is not done once they report
  const [done, setDone] = useState<Record<number, boolean>>({})
  const report = useCallback((n: number, d: boolean) => setDone((x) => (x[n] === d ? x : { ...x, [n]: d })), [])
  const go = useCallback((n: number) => setCurrent(n), [])
  useEffect(() => { // wait until the checks (paired? agent installed?) have settled, so it does not open the wrong step first
    if (current !== -1 || Object.keys(done).length < STEPS.length) return
    const t = setTimeout(() => setCurrent((c) => (c !== -1 ? c : [1, 2, 3, 4].find((n) => !done[n]) ?? 5)), 800)
    return () => clearTimeout(t)
  }, [current, done])
  const steps = useMemo(() => ({ current: Math.max(current, 0), go, report, done }), [current, go, report, done])
  return (
    <StepsCtx.Provider value={steps}>
    <div className="grid gap-3">
      <StepsBar />
      <RunningStage />
      <ExtensionStage dir={dir} />
      <AgentStage />
      <BrainStage />
      <ExtrasStage />

      <Card><CardContent className="grid gap-2">
        <div className="flex items-center gap-2 text-sm font-medium"><Sparkles className="size-4 text-primary" />Try it</div>
        <p className="text-sm text-muted-foreground">Click the Sqiril icon in Chrome to open the chat, then ask something like:</p>
        <ul className="grid gap-1 text-sm">
          {["Summarize this page", "Find a vegetarian recipe for 4 and save the ingredients", "Every Monday, check my GitHub notifications", "/help"].map((t) => <li key={t} className="w-fit rounded-lg bg-muted px-2.5 py-1 font-mono text-xs">{t}</li>)}
        </ul>
      </CardContent></Card>

      <details className="rounded-xl border p-4 text-sm">
        <summary className="flex cursor-pointer items-center gap-2 font-medium select-none"><Terminal className="size-4 text-primary" />Chromium, the debugging bar, and when pairing fails</summary>
        <div className="mt-3 grid gap-2 text-muted-foreground">
          <p>While the copilot works, Chrome shows <i>"started debugging this browser"</i>. It goes away when the task ends. To hide it, start Chrome with this flag (close all its windows first):</p>
          <CopyBox text="google-chrome --silent-debugger-extension-api" label="Chrome with the flag" />
          <p>Chromium can load the extension from the command line:</p>
          <CopyBox text={`chromium --silent-debugger-extension-api --load-extension=${dir}`} label="Chromium with the extension" />
          <p>Side panel stuck on "Pair"? Look at <a className="underline underline-offset-4" href="/health" onClick={(e) => { e.preventDefault(); navigate("/health") }}>Health</a> and <code className={code}>sqiril-copilot status</code>, reload the extension, then reload this page. A line starting <i>rejected</i> in <code className={code}>sqiril-copilot logs</code> says why.</p>
        </div>
      </details>
    </div>
    </StepsCtx.Provider>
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

/** /setup: first-run onboarding, from a running app to a paired Chrome, a coding agent and the Brain. */
export function SetupPage() {
  const { h } = useHealth()
  return (
    <PageShell icon={Rocket} title="Get started" description="Five short steps. Each one turns green when it is done, and you can come back to any of them.">
      <GuideTab h={h} />
    </PageShell>
  )
}

/** /health: the live checks (core, Chrome, coding agent, Brain, connectors...), refreshed every 15 seconds. */
export function HealthPage() {
  const { h, loading, run } = useHealth(15000)
  const fromUrl = () => (param("tab") === "activity" || segs()[0] === "activity" ? "activity" : "health")
  const [tab, setTab] = useState<"health" | "activity">(fromUrl)
  useEffect(() => { const f = () => setTab(fromUrl()); window.addEventListener("popstate", f); return () => window.removeEventListener("popstate", f) }, [])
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
