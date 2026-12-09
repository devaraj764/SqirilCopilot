import { Bot, CircleAlert, CircleCheck } from "lucide-react"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { InstallAgent } from "@/components/install-agent"
import type { Provider, PublicSettings } from "@/env"
import { HybridBrain } from "@/components/hybrid-brain"
import { cn } from "@/lib/utils"

type Found = Record<Provider, string | null> | null

export const PROVIDERS: { id: Provider; title: string; cmd: string; install: string; blurb: string; limits: string }[] = [
  { id: "claude-code", title: "Claude Code", cmd: "claude", install: "npm install -g @anthropic-ai/claude-code", blurb: "Uses the Claude Code app already on this computer and your existing sign-in.", limits: "Its files, terminal and web tools are switched off." },
  { id: "codex", title: "Codex", cmd: "codex", install: "npm install -g @openai/codex", blurb: "Uses the Codex app already on this computer and your existing sign-in.", limits: "Its terminal is limited to read-only." },
  { id: "antigravity", title: "Antigravity", cmd: "agy", install: "Install Antigravity from antigravity.google (it provides the agy command)", blurb: "Uses the Antigravity CLI (agy) already on this computer and your Google sign-in.", limits: "Anything except the browser tools is blocked while a task runs." },
  { id: "opencode", title: "OpenCode", cmd: "opencode", install: "curl -fsSL https://opencode.ai/install | bash", blurb: "Uses OpenCode with whichever model you set up there.", limits: "Its shell, file editing and web fetch are denied." },
]

const NAV = [
  { id: "ai", label: "Sqiril Copilot", icon: Bot, hint: "Who runs the assistant, and how." },
] as const
type Page = (typeof NAV)[number]["id"]
// The section lives in the address: /settings?tab=ai.
const pageFromUrl = (): Page => { const v = new URLSearchParams(location.search).get("tab") ?? location.hash.slice(1); return NAV.find((n) => n.id === v)?.id ?? "ai" }

const hint = "text-xs text-muted-foreground"

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  )
}

function Status({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  const Icon = ok ? CircleCheck : CircleAlert
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs", ok ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400")}>
      <Icon className="size-3.5" />{children}
    </span>
  )
}

export function SettingsPanel({ onClose, onSaved, onDirty }: { onClose: () => void; onSaved: (s: PublicSettings) => void; onDirty: (d: boolean) => void }) {
  const [saved, setSaved] = useState<PublicSettings | null>(null)
  const [s, setS] = useState<PublicSettings | null>(null)
  const [found, setFound] = useState<Found>(null)
  const [msg, setMsg] = useState("")
  const [page, setPage] = useState<Page>(() => pageFromUrl())
  useEffect(() => { const f = () => setPage(pageFromUrl()); window.addEventListener("popstate", f); return () => window.removeEventListener("popstate", f) }, [])

  useEffect(() => {
    window.sqiril.getSettings().then((x) => { setSaved(x); setS(x) })
    window.sqiril.detectAgents().then(setFound)
  }, [])
  const isDirty = !!s && !!saved && (Object.keys(saved) as (keyof PublicSettings)[]).some((k) => saved[k] !== s[k])
  useEffect(() => { onDirty(isDirty) }, [isDirty, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])
  if (!s || !saved) return null

  const set = (patch: Partial<PublicSettings>) => { setS({ ...s, ...patch }); setMsg("") }
  const dirty = (Object.keys(saved) as (keyof PublicSettings)[]).some((k) => saved[k] !== s[k])

  const save = async () => {
    const r = await window.sqiril.setSettings({
      provider: s.provider,
    })
    if (r.ok && r.settings) { setSaved(r.settings); setS(r.settings); onSaved(r.settings); setMsg("Saved") }
    else setMsg(r.error ?? "Could not save")
  }
  const revert = () => { setS(saved); setMsg("") }

  const cur_p = PROVIDERS.find((p) => p.id === s.provider)!
  const cliName = cur_p.title
  const cliCmd = cur_p.cmd
  const installed = found ? found[s.provider] : undefined

  const cur = NAV.find((n) => n.id === page)!
  return (
    <div className="flex h-full min-h-0 w-full text-sm">

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex-1 overflow-auto px-10 py-8">
          <div className="mx-auto grid max-w-4xl gap-8">
            <header className="flex items-start gap-4">
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15"><cur.icon className="size-5" /></span>
              <div className="grid gap-0.5"><h1 className="text-xl font-semibold tracking-tight">Settings</h1>
              <p className="text-sm text-muted-foreground">{cur.hint}</p></div>
            </header>

            {page === "ai" && (
              <div className="grid gap-8">
          <Section title="Who should run Sqiril Copilot?">
            <div className="grid gap-2" role="radiogroup">
              {PROVIDERS.map((p) => {
                const on = s.provider === p.id
                const ver = found?.[p.id]
                return (
                  <label key={p.id} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors", on ? "border-primary bg-primary/5" : "hover:bg-muted")}>
                    <input type="radio" name="provider" className="mt-1 accent-[var(--primary)]" checked={on} onChange={() => set({ provider: p.id })} />
                    <span className="grid flex-1 gap-0.5">
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">{p.title}</span>
                        {found && <Status ok={!!ver}>{ver ? "Installed" : "Not found"}</Status>}
                      </span>
                      <span className={hint}>{p.blurb}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          </Section>

          <Section title={`About ${cliName}`}>
            <div className="grid gap-2 rounded-xl bg-muted p-4 text-sm">
              {installed === null && (
                <p className="text-amber-700 dark:text-amber-400">
                  <b>{cliName} wasn't found on this computer.</b> Press Install below (or install it yourself), run <code className="rounded bg-background px-1">{cliCmd}</code> once in a terminal to sign in, then reopen this page.
                  <br />To install: <code className="rounded bg-background px-1">{cur_p.install}</code>
                </p>
              )}
              {installed === null && (
                <InstallAgent id={s.provider} title={cur_p.title} opensPage={cur_p.install.startsWith("Install ") || (s.provider === "opencode" && /Win/i.test(navigator.userAgent))} onDone={() => window.sqiril.detectAgents().then(setFound)} />
              )}
              {installed && <p>Found: <code className="rounded bg-background px-1">{installed}</code></p>}
              <p className={hint}>
                Sqiril Copilot lets {cliName} control the browser through a private connection that only works on this computer and only while a task is running. {cur_p.limits}
              </p>
              <p className={hint}>Sqiril Copilot never asks for an API key. The model, thinking depth and billing are managed by {cliName} itself.</p>
            </div>
          </Section>

                <Section title="On web pages">
                  <div className="grid divide-y rounded-xl border">
                    {([
                      ["selectionBar", "Selection bar", "Select text on any page to Ask, Explain, Summarize, Translate or Fact-check it in a small card, or send it to the chat. Also in the right-click menu.", s.selectionBar !== false],
                      ["siteGuides", "Use flows websites publish", "When the Copilot works on a site that publishes a guide and flows for Sqiril (/.well-known/sqiril.json), read it, at most once a day and without your cookies. Its flows show up in /flows, and you choose which to add.", s.siteGuides !== false],
                      ["learnFromChats", "Learn from tasks", "After a task, remember what you told it and how websites work, and save flows and shortcuts for next time.", s.learnFromChats !== false],
                    ] as const).map(([key, title, text, on]) => (
                      <label key={key} className="flex cursor-pointer items-center gap-4 p-3">
                        <span className="grid flex-1 gap-0.5"><span className="text-sm font-medium">{title}</span><span className={hint}>{text}</span></span>
                        <Switch checked={on} onCheckedChange={async (v) => { const r = await window.sqiril.setSettings({ [key]: v }); if (r.ok && r.settings) { setSaved(r.settings); setS(r.settings) } }} />
                      </label>
                    ))}
                  </div>
                </Section>

                <HybridBrain />

                <p className="rounded-xl border p-3 text-xs text-muted-foreground">
                  <b className="text-foreground">Always your call:</b> Sqiril Copilot asks for your approval before purchases, sending messages, posting or deleting. This can't be turned off.
                </p>
              </div>
            )}
          </div>
        </div>

        {(page === "ai" || dirty) && (
          <div className="flex items-center gap-2 border-t bg-background/80 px-10 py-3 backdrop-blur">
            <Button onClick={save} disabled={!dirty}>Save changes</Button>
            <Button variant="outline" onClick={revert} disabled={!dirty}>Discard</Button>
            <Button variant="ghost" onClick={onClose}>{dirty ? "Close without saving" : "Close"}</Button>
            <span className="ml-auto text-sm text-muted-foreground">{msg || (dirty ? "Unsaved changes" : "")}</span>
          </div>
        )}
      </div>
    </div>
  )
}
