import { Bot, CircleAlert, CircleCheck, Cloud, HardDrive, Plug, SlidersHorizontal, Terminal } from "lucide-react"
import { useEffect, useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { InstallAgent } from "@/components/install-agent"
import type { ModelInfo, Provider, PublicSettings } from "@/env"
import { cn } from "@/lib/utils"
import { API_PRESETS, isLocalUrl } from "@/lib/api-presets"
import { AgentModelCard, ConnectionList, OllamaCard, RoleModels } from "@/components/model-connections"
export { isLocalUrl }
import { navigate } from "@/lib/route"

type Found = Record<Provider, string | null> | null

export const PROVIDERS: { id: Provider; title: string; cmd: string; install: string; blurb: string; limits: string }[] = [
  { id: "claude-code", title: "Claude Code", cmd: "claude", install: "npm install -g @anthropic-ai/claude-code", blurb: "Uses the Claude Code app already on this computer and your existing sign-in.", limits: "Its files, terminal and web tools are switched off." },
  { id: "codex", title: "Codex", cmd: "codex", install: "npm install -g @openai/codex", blurb: "Uses the Codex app already on this computer and your existing sign-in.", limits: "Its terminal is limited to read-only." },
  { id: "antigravity", title: "Antigravity", cmd: "agy", install: "Install Antigravity from antigravity.google (it provides the agy command)", blurb: "Uses the Antigravity CLI (agy) already on this computer and your Google sign-in.", limits: "Anything except the browser tools is blocked while a task runs." },
  { id: "api", title: "Model API", cmd: "", install: "", blurb: "Any model through an OpenAI-compatible API: OpenAI, OpenRouter, Groq, DeepSeek, or a local model with Ollama or LM Studio.", limits: "Sqiril runs the loop itself, so it needs a model that supports tool calling. It has no shell, file or web tools of its own." },
  { id: "gemini", title: "Gemini CLI", cmd: "gemini", install: "npm install -g @google/gemini-cli", blurb: "Uses Google's Gemini CLI with your Google sign-in or a Gemini API key.", limits: "Only the Sqiril tools are offered to it: its own shell, file and web tools are switched off." },
  { id: "opencode", title: "OpenCode", cmd: "opencode", install: "curl -fsSL https://opencode.ai/install | bash", blurb: "Uses OpenCode with whichever model you set up there.", limits: "Its shell, file editing and web fetch are denied." },
]

/** Address, key and model for the Model API provider. Saved on its own; the key is kept by the core and never shown again. */

export function ModelApiCard({ s, mode, onSaved }: { s: PublicSettings; mode: "hosted" | "local"; onSaved: (x: PublicSettings) => void }) {
  const presets = API_PRESETS.filter((p) => (mode === "local") === !p.key)
  const [url, setUrl] = useState(s.apiUrl && isLocalUrl(s.apiUrl) === (mode === "local") ? s.apiUrl : presets[0].url) // shown, not saved, until you press Save
  const [model, setModel] = useState(s.apiModel)
  const [key, setKey] = useState("")
  const [models, setModels] = useState<ModelInfo[]>([])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const preset = presets.find((p) => p.url === url)
  const save = async (extra: { apiKey?: string } = {}) => {
    setBusy(true)
    const r = await window.sqiril.setSettings({ apiUrl: url.trim(), apiModel: model.trim(), ...extra })
    setBusy(false)
    if (r.ok && r.settings) { onSaved(r.settings); setUrl(r.settings.apiUrl); setKey(""); setMsg({ ok: true, text: "Saved" }); return true }
    setMsg({ ok: false, text: r.error ?? "Could not save" }); return false
  }
  const load = async () => {
    if (!(await save(key ? { apiKey: key } : {}))) return
    const l = await window.sqiril.agentModels("api")
    setModels(l)
    setMsg(l.length ? { ok: true, text: `${l.length} models found. Pick one from the list.` } : { ok: false, text: "No model list came back. Check the address and key, or type the model name yourself." })
  }
  return (
    <Card><CardContent className="grid gap-4 text-sm">
      <div className="grid gap-1.5"><Label>Service</Label>
        <Select aria-label="Service" className="w-full" value={preset ? preset.url : "custom"} onValueChange={(v) => { if (v !== "custom") { setUrl(v); setModels([]); setMsg(null) } }}
          options={[...presets.map((p) => ({ value: p.url, label: p.name })), { value: "custom", label: "Other (type the address below)" }]} />
      </div>
      <div className="grid gap-1.5"><Label htmlFor="api-url">Address</Label>
        <Input id="api-url" value={url} placeholder="https://api.openai.com/v1" onChange={(e) => { setUrl(e.target.value); setMsg(null) }} spellCheck={false} />
        <p className={hint}>{mode === "local" ? "A server on this computer. Start it first (Ollama or LM Studio), and make sure it is running." : "Must start with https://."}</p></div>
      {(mode === "hosted" || s.apiKeySet) && <div className="grid gap-1.5"><Label htmlFor="api-key">API key {s.apiKeySet && <Badge variant="secondary">saved</Badge>}</Label>
        <Input id="api-key" type="password" autoComplete="off" value={key} placeholder={s.apiKeySet ? "Leave empty to keep the saved key" : "sk-…"} onChange={(e) => { setKey(e.target.value); setMsg(null) }} />
        <p className={hint}>Kept on this computer and sent only to the address above. Sqiril never shows it again.</p></div>}
      <div className="grid gap-1.5"><Label htmlFor="api-model">Model</Label>
        <Input id="api-model" value={model} placeholder={mode === "local" ? "for example qwen3:8b (ollama pull qwen3:8b)" : "for example gpt-4.1"} onChange={(e) => { setModel(e.target.value); setMsg(null) }} spellCheck={false} />
        {models.length > 0 && (
          <div className="grid max-h-48 gap-0.5 overflow-y-auto rounded-lg border p-1" role="listbox" aria-label="Models found">
            {models.map((m) => (
              <button type="button" key={m.id} role="option" aria-selected={m.id === model} onClick={() => { setModel(m.id); setMsg(null) }}
                className={cn("flex items-baseline justify-between gap-3 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-muted", m.id === model && "bg-primary/10")}>
                <span className="truncate">{m.id}</span><span className={cn("shrink-0", m.tools === false ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>{m.note}</span>
              </button>))}
          </div>)}
        {models.find((m) => m.id === model.trim())?.tools === false && <p className="text-xs text-amber-700 dark:text-amber-400">{model.trim()} can't call tools, so it can't drive the browser. Pick another for the main choice; it still works for background work.</p>}</div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy || !url.trim() || !model.trim()} onClick={() => save(key ? { apiKey: key } : {})}>Save</Button>
        <Button size="sm" variant="outline" disabled={busy || !url.trim()} onClick={load}>Find models</Button>
        {s.apiKeySet && <Button size="sm" variant="ghost" disabled={busy} onClick={() => save({ apiKey: "" })}>Remove saved key</Button>}
        {msg && <span className={cn("text-xs", msg.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive")}>{msg.text}</span>}
      </div>
      <p className={hint}>{mode === "local" ? "Nothing leaves this computer. Pick a model that supports tool calling; small ones often click the wrong thing, so try an 8B model or larger. " : "Pick a model that supports tool calling. "}Every approval and safety check still happens in Sqiril, whichever model you use.</p>
    </CardContent></Card>
  )
}

const NAV = [
  { id: "ai", title: "Models & agents", icon: Bot, hint: "Choose what does the thinking, and how Sqiril Copilot reaches it." },
  { id: "general", title: "Settings", icon: SlidersHorizontal, hint: "What Sqiril Copilot does on web pages." },
] as const
type Page = (typeof NAV)[number]["id"]
const hint = "text-xs text-muted-foreground"

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="grid gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
        {action}
      </div>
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

export function SettingsPanel({ section, onClose, onSaved, onDirty }: { section: Page; onClose: () => void; onSaved: (s: PublicSettings) => void; onDirty: (d: boolean) => void }) {
  const [saved, setSaved] = useState<PublicSettings | null>(null)
  const [s, setS] = useState<PublicSettings | null>(null)
  const [found, setFound] = useState<Found>(null)
  const [msg, setMsg] = useState("")
  const page = section
  const [lastAgent, setLastAgent] = useState<Provider>("claude-code")
  const [kindSel, setKindSel] = useState<"agent" | "hosted" | "local" | null>(null)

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

  const kind = kindSel ?? (s.provider !== "api" ? "agent" : isLocalUrl(s.apiUrl) ? "local" : "hosted")
  const agentId: Provider = s.provider !== "api" ? s.provider : lastAgent
  const cur_p = PROVIDERS.find((p) => p.id === agentId)!
  const cliName = cur_p.title
  const cliCmd = cur_p.cmd
  const installed = found ? found[agentId] : undefined

  const cur = NAV.find((n) => n.id === page)!
  return (
    <div className="flex h-full min-h-0 w-full text-sm">

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex-1 overflow-auto px-10 py-8">
          <div className="mx-auto grid max-w-4xl gap-8">
            <header className="flex items-start gap-4">
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15"><cur.icon className="size-5" /></span>
              <div className="grid gap-0.5"><h1 className="text-xl font-semibold tracking-tight">{cur.title}</h1>
              <p className="text-sm text-muted-foreground">{cur.hint}</p></div>
            </header>

            {page === "ai" && (
              <div className="grid gap-8">
          <Section title="How should it think?">
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup">
              {([
                { id: "agent", icon: Terminal, title: "A coding agent", text: "Claude Code, Codex, Gemini CLI, Antigravity or OpenCode, already on this computer. Uses its sign-in and plan; no API key.", tag: "Easiest" },
                { id: "hosted", icon: Cloud, title: "A model API", text: "OpenAI, OpenRouter, Groq, DeepSeek and more, with your own key. Choose any model they offer.", tag: "Most choice" },
                { id: "local", icon: HardDrive, title: "A model on this computer", text: "Ollama or LM Studio. Nothing leaves your machine and there is nothing to pay.", tag: "Private" },
              ] as const).map((k) => {
                const on = kind === k.id
                return (
                  <Card key={k.id} role="radio" aria-checked={on} tabIndex={0} size="sm"
                    onClick={() => { setKindSel(k.id); set({ provider: k.id === "agent" ? lastAgent : "api" }) }}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setKindSel(k.id); set({ provider: k.id === "agent" ? lastAgent : "api" }) } }}
                    className={cn("cursor-pointer transition-colors", on ? "ring-2 ring-primary bg-primary/5" : "hover:bg-muted")}>
                    <CardContent className="grid content-start gap-1.5">
                      <span className="flex items-center justify-between gap-2"><k.icon className={cn("size-5", on ? "text-primary" : "text-muted-foreground")} /><Badge variant="secondary">{k.tag}</Badge></span>
                      <span className="text-sm font-medium">{k.title}</span>
                      <span className={hint}>{k.text}</span>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          </Section>

          {kind === "agent" && (
          <Section title="Which coding agent?" action={<Button size="sm" variant="outline" title="Copy the command that lets Claude Code, Codex or another coding agent drive your Chrome through Sqiril" onClick={() => window.sqiril.openApp("mcp")}><Plug className="size-3.5" />Use Sqiril from your coding agent</Button>}>
            <div className="grid gap-2" role="radiogroup">
              {PROVIDERS.filter((p) => p.id !== "api").map((p) => {
                const on = agentId === p.id
                const ver = found?.[p.id]
                return (
                  <label key={p.id} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors", on ? "border-primary bg-primary/5" : "hover:bg-muted")}>
                    <input type="radio" name="provider" className="mt-1 accent-[var(--primary)]" checked={on} onChange={() => { setLastAgent(p.id); set({ provider: p.id }) }} />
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
          )}

          {kind === "agent" && agentId !== "api" && (
            <Section title={`Which ${cliName} model?`}>
              <AgentModelCard provider={agentId as Exclude<Provider, "api">} s={s} onSaved={(x) => { setSaved(x); setS(x); onSaved(x) }} />
            </Section>
          )}

          {kind !== "agent" ? (
            <Section title={kind === "local" ? "Your local model" : "Your model API"}>
              {kind === "local" && <OllamaCard s={s} onUsed={() => setKindSel(null)} onSaved={(x) => { setSaved(x); setS(x); onSaved(x) }} />}
              <ConnectionList s={s} mode={kind} onUsed={() => setKindSel(null)} onSaved={(x) => { setSaved(x); setS(x); onSaved(x) }} />
              {!s.apiActive || isLocalUrl(s.apiUrl) === (kind === "local")
                ? <ModelApiCard key={`${kind}-${s.apiActive}`} s={s} mode={kind} onSaved={(x) => { setSaved(x); setS(x); onSaved(x) }} />
                : <p className={hint}>The connection in use is {s.apiConnections.find((c) => c.id === s.apiActive)?.name ?? "another one"}. Choose or add one above to set up its {kind === "local" ? "model" : "key and model"} here.</p>}
              {!!s.apiActive && isLocalUrl(s.apiUrl) === (kind === "local") && <p className={hint}>The card above edits the connection in use: its address, key and model.</p>}
              <p className={hint}>{PROVIDERS.find((p) => p.id === "api")!.limits}</p>
            </Section>
          ) : (
          <Section title={`About ${cliName}`}>
            <Card><CardContent className="grid gap-2 text-sm">
              {installed === null && (
                <p className="text-amber-700 dark:text-amber-400">
                  <b>{cliName} wasn't found on this computer.</b> Press Install below (or install it yourself), run <code className="rounded bg-background px-1">{cliCmd}</code> once in a terminal to sign in, then reopen this page.
                  <br />To install: <code className="rounded bg-background px-1">{cur_p.install}</code>
                </p>
              )}
              {installed === null && (
                <InstallAgent id={agentId} title={cur_p.title} opensPage={cur_p.install.startsWith("Install ") || (agentId === "opencode" && /Win/i.test(navigator.userAgent))} onDone={() => window.sqiril.detectAgents().then(setFound)} />
              )}
              {installed && <p>Found: <code className="rounded bg-background px-1">{installed}</code></p>}
              <p className={hint}>
                Sqiril Copilot lets {cliName} control the browser through a private connection that only works on this computer and only while a task is running. {cur_p.limits}
              </p>
              <p className={hint}>With a coding agent, Sqiril Copilot never asks for an API key. The model, thinking depth and billing are managed by {cliName} itself.</p>
            </CardContent></Card>
          </Section>
          )}

          <Section title="A different model for a different job">
            <RoleModels s={s} found={found} onSaved={(x) => { setSaved(x); setS(x); onSaved(x) }} />
          </Section>
              </div>
            )}

            {page === "general" && (
              <div className="grid gap-8">
                <Section title="Terminal commands">
                  <p className={cn(hint, "-mt-1")}>Only the General agent can run commands in your terminal. Choose how it asks.</p>
                  <div role="radiogroup" aria-label="Terminal commands" className="grid divide-y rounded-xl border">
                    {([
                      ["ask", "Ask me for each command", "A card shows the command first. On the card you can allow that kind of command for good, or everything for the session."],
                      ["auto", "Allow ordinary commands without asking", "Reading, listing, running tests and builds just run. It still asks first for risky ones: deleting files, sudo, force-pushing, installing from a download, or anything that touches keys and passwords."],
                    ] as const).map(([value, title, text]) => (
                      <label key={value} className="flex cursor-pointer items-start gap-3 p-3 hover:bg-muted/40">
                        <input type="radio" name="terminal-mode" value={value} checked={(s.terminalMode ?? "ask") === value} className="mt-0.5 size-4 accent-primary"
                          onChange={async () => { const r = await window.sqiril.setSettings({ terminalMode: value }); if (r.ok && r.settings) { setSaved(r.settings); setS(r.settings) } }} />
                        <span className="grid gap-0.5"><span className="text-sm font-medium">{title}</span><span className={hint}>{text}</span></span>
                      </label>
                    ))}
                  </div>
                  {(s.commandRules ?? []).length > 0 && (
                    <div className="grid gap-1.5">
                      <p className="text-xs font-medium">Commands you always allow</p>
                      <div className="flex flex-wrap gap-1.5">
                        {(s.commandRules ?? []).map((rule) => (
                          <span key={rule} className="inline-flex items-center gap-1 rounded-full border bg-muted/40 py-0.5 pr-1 pl-2.5 text-xs">
                            <code className="font-mono">{rule}</code>
                            <button type="button" aria-label={`Ask again before ${rule}`} title="Ask again before this command" className="grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                              onClick={async () => { const r = await window.sqiril.setSettings({ commandRules: (s.commandRules ?? []).filter((x) => x !== rule) }); if (r.ok && r.settings) { setSaved(r.settings); setS(r.settings) } }}>×</button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </Section>

                <Section title="On web pages">
                  <div className="grid divide-y rounded-xl border">
                    {([
                      ["selectionBar", "Selection bar", "Select text on any page to Ask, Explain, Summarize, Translate or Fact-check it in a small card, or send it to the chat. Also in the right-click menu.", s.selectionBar !== false],
                      ["siteGuides", "Use guides websites publish", "When the Copilot works on a site that publishes a guide for Sqiril (/.well-known/sqiril.json), read it, at most once a day and without your cookies. Its operations are listed with the ones in your own guide for that site.", s.siteGuides !== false],
                      ["checkSiteRules", "Check each site's rules for automation limits", "The first time the Copilot works on a site, it reads that site's robots.txt and Terms page (the same two pages you could open yourself, without your cookies) and warns you if they forbid bots or automation. It is plain text matching on your computer; the result is kept for 14 days. X, LinkedIn, Reddit and other big social networks always get a warning.", s.checkSiteRules !== false],
                      ["allowScripts", "Let the Copilot run short scripts", "For tasks that repeat over many pages or items, the Copilot may write a short script that clicks and reads in a loop, so it finishes in one step instead of many. It runs in a sealed sandbox with no access to your files or network, every action still goes through the usual approvals, and a post, send, buy or delete asks you each time. Off by default.", s.allowScripts === true],
                    ] as const).map(([key, title, text, on]) => (
                      <label key={key} className="flex cursor-pointer items-center gap-4 p-3">
                        <span className="grid flex-1 gap-0.5"><span className="text-sm font-medium">{title}</span><span className={hint}>{text}</span></span>
                        <Switch checked={on} onCheckedChange={async (v) => { const r = await window.sqiril.setSettings({ [key]: v }); if (r.ok && r.settings) { setSaved(r.settings); setS(r.settings) } }} />
                      </label>
                    ))}
                  </div>
                </Section>

                <Section title="Setup">
                  <div className="flex items-center gap-4 rounded-xl border p-3">
                    <span className="grid flex-1 gap-0.5"><span className="text-sm font-medium">Run setup again</span><span className={hint}>The short guide that connects Chrome and picks your agent. Nothing is reset.</span></span>
                    <Button variant="outline" size="sm" onClick={() => navigate("/setup")}>Open setup</Button>
                  </div>
                </Section>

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
