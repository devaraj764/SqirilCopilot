import { Check, Sparkles, ChevronDown } from "lucide-react"
import { useEffect, useState } from "react"
import type { Provider, PublicSettings } from "@/env"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

export const AGENT_LIST: { id: string; name: string; note: string }[] = [
  { id: "general", name: "General", note: "Everyday browsing and questions. The only agent that can run terminal commands; each command and each sensitive action asks you first." },
  { id: "research", name: "Research", note: "Reads several sources, compares them and cites each. Read-only: it has no terminal, file uploads, keyboard form-filling or reminders, and never buys, posts, sends or changes anything." },
  { id: "work", name: "Work", note: "For email, docs, sheets, tickets and dashboards. Double-checks names, dates and amounts, and always asks you before sending, sharing, deleting or changing shared data. No terminal." },
  { id: "teach", name: "Teach", note: "You teach it a task on a site by showing it once (or it explores), and it saves a guide so next time needs no help. No terminal, uploads or reminders." },
]
export const PROVIDERS: { id: Provider; name: string; note: string }[] = [
  { id: "claude-code", name: "Claude Code", note: "Anthropic" },
  { id: "codex", name: "Codex", note: "OpenAI" },
  { id: "antigravity", name: "Antigravity", note: "Google" },
  { id: "gemini", name: "Gemini CLI", note: "Google" },
  { id: "opencode", name: "OpenCode", note: "Open source" },
  { id: "api", name: "Model API", note: "Any OpenAI-compatible model" },
]

// Which AI agent answers. Only agents installed on this computer can be picked; changing it applies to the next message.
export function ModelPick({ provider, found, disabled }: { provider?: Provider; found: Partial<Record<Provider, string | null>>; disabled: boolean }) {
  const cur = PROVIDERS.find((x) => x.id === provider)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} render={<button type="button" aria-label="Choose the AI model" title={disabled ? "Wait for the current task to finish" : "Choose which AI answers"}
        className="flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50" />}>
        <Sparkles className="size-3.5 shrink-0 text-primary" /><span className="truncate">{cur?.name ?? "Model"}</span><ChevronDown className="size-3 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start">
        <DropdownMenuLabel>AI model</DropdownMenuLabel>
        {PROVIDERS.map((x) => { const ok = found[x.id] !== null; return (
          <DropdownMenuItem key={x.id} disabled={!ok} onClick={() => { if (x.id !== provider) void window.sqiril.setSettings({ provider: x.id }) }}>
            <span className="grid size-4 place-items-center">{x.id === provider && <Check className="size-3.5 text-primary" />}</span>
            <span className="grid"><span>{x.name}</span><span className="text-[11px] text-muted-foreground">{ok ? (x.id === "api" ? `${x.note} · set up in Settings` : `${x.note} · runs locally`) : x.id === "api" ? "Not set up yet: add an address and model in Settings" : "Not installed on this computer"}</span></span>
          </DropdownMenuItem>) })}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => window.sqiril.openApp("settings")}><span className="size-4" />Set up agents…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// Which model the chosen agent uses. "Default" passes nothing, so the agent's own setting applies.
/** When the agent chosen for this chat (Research, Work or Teach) has a model of its own, say so, so the dropdown beside it is not taken for what will answer. */
export function RoleNote({ agent, disabled }: { agent: string; disabled: boolean }) {
  const [s, setS] = useState<PublicSettings | null>(null)
  useEffect(() => { void window.sqiril.getSettings().then(setS); return window.sqiril.onSettingsPush(setS) }, [])
  const own = agent === "research" || agent === "work" || agent === "teach" ? s?.roleModels?.[agent] : undefined
  if (!own || !s) return null
  const via = own.provider === "api" ? s.apiConnections.find((c) => c.id === own.connection)?.name ?? "Model API" : PROVIDERS.find((p) => p.id === own.provider)?.name ?? own.provider
  const model = own.model || (own.provider === "api" ? s.apiConnections.find((c) => c.id === own.connection)?.model : "") || "default model"
  return (
    <button type="button" disabled={disabled} onClick={() => void window.sqiril.openApp("ai")} title={`This agent answers with ${via} (${model}), set on Models & agents. Press to change it.`}
      className="flex h-6 max-w-[12rem] min-w-0 items-center rounded-md bg-primary/10 px-2 text-[11px] font-medium text-primary disabled:opacity-60">
      <span className="truncate">{via} · {model}</span>
    </button>
  )
}

/** The model dropdown beside the agent picker: the Model API gets its connections and their models, the coding agents their own list. */
export function SubModelPick({ provider, models, disabled }: { provider?: Provider; models?: Partial<Record<Provider, string>>; disabled: boolean }) {
  return provider === "api" ? <ApiModelPick disabled={disabled} /> : <AgentModelPick provider={provider} models={models} disabled={disabled} />
}

/** Model API: pick the connection in use (OpenAI, Ollama...) and one of the models it offers. Saved connections come from Settings. */
function ApiModelPick({ disabled }: { disabled: boolean }) {
  const [s, setS] = useState<PublicSettings | null>(null)
  const [list, setList] = useState<{ id: string; name: string; note: string }[] | null>(null)
  const load = () => { void window.sqiril.getSettings().then((x) => { setS(x); setList(null); window.sqiril.agentModels("api").then(setList).catch(() => setList([])) }) }
  useEffect(() => { void window.sqiril.getSettings().then(setS) }, [])
  const conns = s?.apiConnections ?? []
  const act = conns.find((c) => c.id === s?.apiActive)
  const label = act ? act.model ? act.model : "Choose a model" : "Set up a model"
  const change = async (patch: Parameters<typeof window.sqiril.setSettings>[0]) => { const r = await window.sqiril.setSettings(patch); if (r.ok && r.settings) { setS(r.settings); setList(null); window.sqiril.agentModels("api").then(setList).catch(() => setList([])) } }
  return (
    <DropdownMenu onOpenChange={(o) => { if (o) load() }}>
      <DropdownMenuTrigger disabled={disabled} render={<button type="button" aria-label="Choose the model" title={disabled ? "Wait for the current task to finish" : act ? `${act.name}: ${act.url}` : "Add a model connection in Settings"}
        className="flex h-7 max-w-[11rem] min-w-0 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50" />}>
        <span className="truncate">{act && conns.length > 1 ? `${act.name} · ${label}` : label}</span><ChevronDown className="size-3 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="max-h-96 overflow-y-auto">
        {conns.length === 0 && <DropdownMenuItem onClick={() => void window.sqiril.openApp("ai")}><span className="size-4" />Add a model connection in Settings</DropdownMenuItem>}
        {conns.length > 1 && <DropdownMenuLabel>Connection</DropdownMenuLabel>}
        {conns.length > 1 && conns.map((c) => (
          <DropdownMenuItem key={c.id} onClick={() => { if (c.id !== s?.apiActive) void change({ apiActive: c.id }) }}>
            <span className="grid size-4 place-items-center">{c.id === s?.apiActive && <Check className="size-3.5 text-primary" />}</span>
            <span className="grid"><span>{c.name}</span><span className="max-w-[16rem] truncate text-[11px] text-muted-foreground">{c.model || c.url}</span></span>
          </DropdownMenuItem>))}
        {act && <DropdownMenuLabel>Model{conns.length > 1 ? ` · ${act.name}` : ""}</DropdownMenuLabel>}
        {act && (list ?? []).map((m) => (
          <DropdownMenuItem key={m.id} onClick={() => { if (m.id !== act.model) void change({ apiModel: m.id }) }}>
            <span className="grid size-4 place-items-center">{m.id === act.model && <Check className="size-3.5 text-primary" />}</span>
            <span className="grid"><span>{m.name}</span>{m.note && <span className="max-w-[16rem] truncate text-[11px] text-muted-foreground">{m.note}</span>}</span>
          </DropdownMenuItem>))}
        {act && act.model && list && !list.some((m) => m.id === act.model) && <DropdownMenuItem disabled><span className="size-4" />{act.model}</DropdownMenuItem>}
        {act && list === null && <DropdownMenuItem disabled><span className="size-4" />Reading the model list…</DropdownMenuItem>}
        {act && list?.length === 0 && <DropdownMenuItem disabled><span className="size-4" />This connection gave no model list. Set the model in Settings.</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function AgentModelPick({ provider, models, disabled }: { provider?: Provider; models?: Partial<Record<Provider, string>>; disabled: boolean }) {
  const [list, setList] = useState<{ id: string; name: string; note: string }[]>([])
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    setList([])
    if (!provider || provider === "antigravity" || provider === "api") return
    let live = true
    setLoading(true)
    window.sqiril.agentModels(provider).then((l) => { if (live) setList(l) }).catch(() => {}).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [provider])
  if (!provider || provider === "antigravity" || provider === "api") return null // the Model API's model is set in Settings
  const cur = models?.[provider] ?? ""
  const label = !cur ? "Default" : list.find((m) => m.id === cur)?.name ?? cur
  const pick = (id: string) => { if (id !== cur) void window.sqiril.setSettings({ models: { ...models, [provider]: id } }) }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} render={<button type="button" aria-label="Choose the model" title={disabled ? "Wait for the current task to finish" : "Choose which model the agent uses"}
        className="flex h-7 max-w-[9rem] min-w-0 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50" />}>
        <span className="truncate">{label}</span><ChevronDown className="size-3 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="max-h-80 overflow-y-auto">
        <DropdownMenuLabel>Model</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => pick("")}>
          <span className="grid size-4 place-items-center">{!cur && <Check className="size-3.5 text-primary" />}</span>
          <span className="grid"><span>Default</span><span className="text-[11px] text-muted-foreground">Whatever the agent is set to use</span></span>
        </DropdownMenuItem>
        {list.map((m) => (
          <DropdownMenuItem key={m.id} onClick={() => pick(m.id)}>
            <span className="grid size-4 place-items-center">{m.id === cur && <Check className="size-3.5 text-primary" />}</span>
            <span className="grid"><span>{m.name}</span>{m.note && <span className="max-w-[16rem] truncate text-[11px] text-muted-foreground">{m.note}</span>}</span>
          </DropdownMenuItem>))}
        {cur && !list.some((m) => m.id === cur) && <DropdownMenuItem disabled><span className="size-4" />{cur}</DropdownMenuItem>}
        {!loading && list.length === 0 && <DropdownMenuItem disabled><span className="size-4" />Could not read this agent's model list</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}