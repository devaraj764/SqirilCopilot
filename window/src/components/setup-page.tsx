import { useCallback, useEffect, useMemo, useState } from "react"
import { Check, CircleAlert, CircleCheck, CircleX, Copy, Eye, EyeOff, HeartPulse, PanelRight, RefreshCw, Terminal } from "lucide-react"
import { PageShell } from "@/components/page-shell"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { ConnectAgents } from "@/components/connect-agents"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { Provider } from "@/env"
import { core } from "@/lib/core"
import { param } from "@/lib/route"
import { cn } from "@/lib/utils"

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

function Step({ n, title, children }: { n: number; title: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-4">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary ring-1 ring-primary/15">{n}</span>
      <div className="grid min-w-0 flex-1 gap-2 pb-6">
        <h3 className="text-sm leading-7 font-medium">{title}</h3>
        {children && <div className="grid gap-2 text-sm text-muted-foreground">{children}</div>}
      </div>
    </li>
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

function GuideTab({ h }: { h: Health | null }) {
  const dir = h?.extensionDir ?? "~/.sqiril-copilot/extension"
  return (
    <div className="grid gap-4">
      <Card><CardContent>
        <ol className="grid">
          <Step n={1} title="Install and start Sqiril Copilot">
            <p>You need Node 24 or newer. Install it once, then start it. This page is served by the running app, so you are already past this step.</p>
            <CopyBox text="npm install -g sqiril-copilot" label="Install command" />
            <CopyBox text="sqiril-copilot" label="Start command" />
            <p>Or run it without installing: <code className="rounded bg-muted px-1">npx sqiril-copilot</code>. Keep it running while you use the chat. <code className="rounded bg-muted px-1">sqiril-copilot extension</code> prints the extension folder again, <code className="rounded bg-muted px-1">sqiril-copilot setup</code> reopens this guide, and <code className="rounded bg-muted px-1">sqiril-copilot test</code> runs UI tests.</p>
            <p>Working from the source folder instead? Run <code className="rounded bg-muted px-1">npm install --legacy-peer-deps</code>, then <code className="rounded bg-muted px-1">npm run dev</code> (or <code className="rounded bg-muted px-1">npm run build</code> and <code className="rounded bg-muted px-1">npm start</code>).</p>
          </Step>
          <Step n={2} title="Open Chrome's extensions page">
            <p>Chrome does not let a web page open <code className="rounded bg-muted px-1">chrome://</code> links, so copy this into a new tab's address bar:</p>
            <CopyBox text="chrome://extensions" label="Extensions page" />
          </Step>
          <Step n={3} title="Turn on Developer mode">
            <p>Use the switch at the top right of the extensions page.</p>
          </Step>
          <Step n={4} title="Load the extension folder">
            <p>Press <b className="text-foreground">Load unpacked</b> and choose this folder. It is a stable copy that Sqiril Copilot refreshes every time it starts, so it survives upgrades:</p>
            <CopyBox text={dir} label="Extension folder" />
            <p>It appears as <b className="text-foreground">Sqiril Copilot</b>. If it was loaded before, press its reload button instead. After an update, restart Sqiril Copilot and press the reload button on the extension.</p>
          </Step>
          <Step n={5} title="Pin the icon and open the chat">
            <p>Click the puzzle icon in Chrome's toolbar and pin <b className="text-foreground">Sqiril Copilot</b>. Click it: the chat opens in the side panel.</p>
          </Step>
          <Step n={6} title="Pair it with this app">
            <p>The side panel asks for a pairing token the first time. Paste this and press Pair. The token only lets this computer's Chrome talk to this app.</p>
            <CopyBox text={token} label="Pairing token" secret />
          </Step>
          <Step n={7} title="Reload tabs you already had open">
            <p>Chrome adds the selection bar to a page only when it loads. Press F5 on open tabs to get it. Then open the <b className="text-foreground">Health checks</b> tab here and press Check again: every line should be green.</p>
          </Step>
        </ol>
      </CardContent></Card>

      <Card><CardContent className="grid gap-3">
        <div className="flex items-center gap-2 text-sm font-medium"><Terminal className="size-4 text-primary" />Using Chromium, or hiding the debugging bar</div>
        <p className="text-sm text-muted-foreground">While the copilot works, Chrome shows <i>"started debugging this browser"</i> on the tab. It goes away when the task ends. To hide it completely, start the browser with this flag (close all its windows first):</p>
        <CopyBox text="google-chrome --silent-debugger-extension-api" label="Chrome with the flag" />
        <p className="text-sm text-muted-foreground">Chromium can also load the extension straight from the command line, which recent Google Chrome builds no longer allow:</p>
        <CopyBox text={`chromium --silent-debugger-extension-api --load-extension=${dir}`} label="Chromium with the extension" />
      </CardContent></Card>

      <Card><CardContent className="grid gap-2">
        <div className="flex items-center gap-2 text-sm font-medium"><PanelRight className="size-4 text-primary" />If the side panel stays on "Pair" or shows nothing</div>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Check that <code className="rounded bg-muted px-1">sqiril-copilot</code> is running and prints <i>Sqiril core listening on http://127.0.0.1:17871</i>.</li>
          <li>A line starting <i>rejected</i> in that terminal says why: a wrong token, or a wrong origin.</li>
          <li>Port 17871 busy? Another copy of the core is probably running. Stop it first.</li>
          <li>Reload the extension, close the side panel, open it again.</li>
        </ul>
      </CardContent></Card>
    </div>
  )
}

export function SetupPage() {
  const fromUrl = () => (param("tab") === "guide" ? "guide" : "health")
  const [tab, setTab] = useState(fromUrl)
  useEffect(() => { const f = () => setTab(fromUrl()); window.addEventListener("popstate", f); return () => window.removeEventListener("popstate", f) }, [])
  const [h, setH] = useState<Health | null>(null)
  const [loading, setLoading] = useState(false)
  const run = useCallback(async () => {
    setLoading(true)
    try { setH((await core.rpc("health:check", [], true)) as Health) } catch { /* the core is down: the sidebar says so */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { void run(); const t = setInterval(run, 15000); return () => clearInterval(t) }, [run])
  const attention = (h?.fail ?? 0) + (h?.warn ?? 0)
  return (
    <PageShell icon={HeartPulse} title="Setup and health" description="Check that everything is working, and install the Chrome extension step by step.">
      <Tabs value={tab} onValueChange={(v) => { setTab(v as string); history.pushState(null, "", v === "guide" ? "?tab=guide" : location.pathname) }}>
        <TabsList>
          <TabsTrigger value="health">Health checks{attention ? <Badge variant="outline" className="ml-1.5">{attention}</Badge> : null}</TabsTrigger>
          <TabsTrigger value="guide">Install the extension</TabsTrigger>
        </TabsList>
        <TabsContent value="health" className="mt-4"><HealthTab h={h} loading={loading} run={run} /></TabsContent>
        <TabsContent value="guide" className="mt-4"><GuideTab h={h} /></TabsContent>
      </Tabs>
    </PageShell>
  )
}
