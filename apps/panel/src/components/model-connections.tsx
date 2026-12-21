import { Check, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import type { ApiConnection, ModelInfo, OllamaStatus, Provider, PublicSettings, RoleChoice, RoleId } from "@/env"
import { Select } from "@/components/ui/select"
import { API_PRESETS, isLocalUrl } from "@/lib/api-presets"
import { cn } from "@/lib/utils"

const hint = "text-xs text-muted-foreground"
const asPatch = (list: ApiConnection[]) => list.map(({ id, name, url, model }) => ({ id, name, url, model }))
const newId = () => `c${Date.now().toString(36)}`
const shortName = (n: string) => n.replace(/\s*\(.*\)\s*$/, "")

/** Saves a settings change and hands back the saved settings, or says why not. */
function useSave(onSaved: (s: PublicSettings) => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const save = useCallback(async (patch: Parameters<typeof window.sqiril.setSettings>[0]) => {
    setBusy(true); setError("")
    const r = await window.sqiril.setSettings(patch)
    setBusy(false)
    if (r.ok && r.settings) { onSaved(r.settings); return true }
    setError(r.error ?? "Could not save"); return false
  }, [onSaved])
  return { busy, error, save }
}

/** Every saved Model API connection (OpenAI, OpenRouter, Ollama on this computer...). One is in use; each keeps its own address, key and model. */
export function ConnectionList({ s, mode, onSaved, onUsed }: { s: PublicSettings; mode: "hosted" | "local"; onSaved: (s: PublicSettings) => void; onUsed?: () => void }) {
  const { busy, error, save } = useSave(onSaved)
  const all = s.apiConnections
  const conns = all.filter((c) => isLocalUrl(c.url) === (mode === "local")) // the ones on this computer and the ones on the internet are shown apart
  const presets = API_PRESETS.filter((p) => (mode === "local") === !p.key)
  const use = async (id: string) => { if (await save({ provider: "api", apiActive: id })) onUsed?.() }
  const remove = async (c: ApiConnection) => {
    if (!window.confirm(`Remove the connection "${c.name}"? Its saved key is deleted too.`)) return
    await save({ apiConnections: asPatch(all.filter((x) => x.id !== c.id)) })
  }
  const add = async (p: { name: string; url: string }) => {
    const id = newId()
    if (await save({ provider: "api", apiConnections: [...asPatch(all), { id, name: shortName(p.name), url: p.url }], apiActive: id })) onUsed?.()
  }
  return (
    <div className="grid gap-2">
      {conns.length === 0 && <p className={hint}>{mode === "local" ? "No connection to a model on this computer yet." : "No connection saved yet."} Add one, then fill in its {mode === "local" ? "model" : "key and model"} below.</p>}
      {conns.map((c) => {
        const on = s.provider === "api" && s.apiActive === c.id
        return (
          <div key={c.id} className={cn("flex items-center gap-3 rounded-xl border p-3 transition-colors", on ? "border-primary bg-primary/5" : "hover:bg-muted")}>
            <input type="radio" name="api-connection" aria-label={`Use ${c.name}`} className="accent-[var(--primary)]" checked={on} disabled={busy} onChange={() => void use(c.id)} />
            <button type="button" className="grid min-w-0 flex-1 text-left" onClick={() => void use(c.id)}>
              <span className="flex items-center gap-2 text-sm font-medium">{c.name}
                {isLocalUrl(c.url) ? <Badge variant="secondary">This computer</Badge> : c.keySet ? <Badge variant="secondary">Key saved</Badge> : <Badge variant="outline">No key</Badge>}
              </span>
              <span className="truncate text-xs text-muted-foreground">{c.url} · {c.model || "no model chosen"}</span>
            </button>
            <Button variant="ghost" size="icon-sm" aria-label={`Remove ${c.name}`} disabled={busy} onClick={() => void remove(c)}><Trash2 /></Button>
          </div>
        )
      })}
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger disabled={busy || all.length >= 12} render={<Button size="sm" variant="outline" />}>{busy ? <Loader2 className="animate-spin" /> : <Plus />}Add a connection</DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
            {presets.map((p) => <DropdownMenuItem key={p.url} onClick={() => void add(p)}>{p.name}</DropdownMenuItem>)}
            {mode === "hosted" && <DropdownMenuItem onClick={() => void add({ name: "Custom", url: "https://api.example.com/v1" })}>Another service (set its address below)</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
        {error && <span className="text-xs text-destructive">{error}</span>}
      </div>
    </div>
  )
}

/** Is Ollama running on this computer? Lists what it has downloaded with the size of each, and uses one with a click. */
export function OllamaCard({ s, onSaved, onUsed }: { s: PublicSettings; onSaved: (s: PublicSettings) => void; onUsed?: () => void }) {
  const [st, setSt] = useState<OllamaStatus | null>(null)
  const [looking, setLooking] = useState(false)
  const { busy, error, save } = useSave(onSaved)
  const look = useCallback(() => { setLooking(true); window.sqiril.detectOllama().then(setSt).catch(() => setSt({ running: false, url: "", models: [] })).finally(() => setLooking(false)) }, [])
  useEffect(() => { look() }, [look])
  if (!st) return <Card><CardContent className={cn(hint, "flex items-center gap-2")}><Loader2 className="size-3.5 animate-spin" />Looking for Ollama on this computer…</CardContent></Card>
  const mine = s.apiConnections.find((c) => c.url === st.url)
  const usingModel = s.provider === "api" && mine && s.apiActive === mine.id ? mine.model : ""
  const use = async (model: string) => {
    const list = asPatch(s.apiConnections)
    let id = mine?.id
    if (mine) { const e = list.find((c) => c.id === mine.id); if (e) e.model = model } else { id = newId(); list.push({ id, name: "Ollama", url: st.url, model }) }
    if (await save({ provider: "api", apiConnections: list, apiActive: id })) onUsed?.()
  }
  return (
    <Card><CardContent className="grid gap-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 font-medium">Ollama
          {st.running ? <Badge variant="secondary">Running · {st.models.length} {st.models.length === 1 ? "model" : "models"}</Badge> : <Badge variant="outline">Not running</Badge>}
        </span>
        <Button size="icon-sm" variant="ghost" aria-label="Look again" disabled={looking} onClick={look}><RefreshCw className={looking ? "animate-spin" : ""} /></Button>
      </div>
      {!st.running && <p className={hint}>Ollama isn't answering on this computer. Open the Ollama app or run <code className="rounded bg-background px-1">ollama serve</code>, then look again. Not installed? It's a free download from ollama.com.</p>}
      {st.running && st.models.length === 0 && <p className={hint}>Nothing downloaded yet. In a terminal, run <code className="rounded bg-background px-1">ollama pull qwen3:8b</code>, then look again.</p>}
      {st.models.length > 0 && (
        <div className="grid max-h-56 gap-0.5 overflow-y-auto rounded-lg border p-1" role="radiogroup" aria-label="Ollama models">
          {st.models.map((m: ModelInfo) => (
            <button key={m.id} type="button" disabled={busy || m.chat === false} onClick={() => void use(m.id)}
              className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted disabled:opacity-60 disabled:hover:bg-transparent", m.id === usingModel && "bg-primary/10")}>
              <span className="grid size-4 place-items-center">{m.id === usingModel && <Check className="size-3.5 text-primary" />}</span>
              <span className="min-w-0 flex-1 truncate text-sm">{m.name}</span>
              <span className={cn("shrink-0", m.tools === false ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>{m.chat === false ? `For search, not chat · ${m.note}` : m.note}</span>
            </button>
          ))}
        </div>
      )}
      {st.models.find((m) => m.id === usingModel)?.tools === false && <p className="text-xs text-amber-700 dark:text-amber-400">{usingModel} can't call tools, so it can't drive the browser. Pick another for the main choice; it still works for background work.</p>}
      {error && <span className="text-xs text-destructive">{error}</span>}
      <p className={hint}>Everything stays on this computer. Pick a model that supports tool calling; small ones often click the wrong thing, so try an 8B model or larger.</p>
    </CardContent></Card>
  )
}

/** The models a coding agent can use, to pick one or to type one that isn't on the list. */
export function AgentModelCard({ provider, s, onSaved }: { provider: Exclude<Provider, "api">; s: PublicSettings; onSaved: (s: PublicSettings) => void }) {
  const [list, setList] = useState<ModelInfo[] | null>(null)
  const [custom, setCustom] = useState("")
  const { busy, error, save } = useSave(onSaved)
  useEffect(() => {
    setList(null); setCustom("")
    if (provider === "antigravity") { setList([]); return }
    let live = true
    window.sqiril.agentModels(provider).then((l) => { if (live) setList(l) }).catch(() => { if (live) setList([]) })
    return () => { live = false }
  }, [provider])
  const cur = s.models[provider] ?? ""
  const pick = (id: string) => save({ models: { ...s.models, [provider]: id } })
  const valid = /^[A-Za-z0-9][\w.:/[\]-]{0,79}$/.test(custom.trim())
  if (provider === "antigravity") return <Card><CardContent className={hint}>Antigravity picks its own model; there is nothing to choose here.</CardContent></Card>
  const rows: { id: string; name: string; note: string }[] = [{ id: "", name: "Default", note: "Whatever the agent is set to use" }, ...(list ?? [])]
  return (
    <Card><CardContent className="grid gap-3 text-sm">
      <div className="grid max-h-64 gap-0.5 overflow-y-auto rounded-lg border p-1" role="radiogroup" aria-label="Model">
        {rows.map((m) => (
          <button key={m.id || "default"} type="button" disabled={busy} onClick={() => void pick(m.id)}
            className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted", m.id === cur && "bg-primary/10")}>
            <span className="grid size-4 place-items-center">{m.id === cur && <Check className="size-3.5 text-primary" />}</span>
            <span className="min-w-0 flex-1 truncate">{m.name}</span>
            <span className="max-w-[55%] shrink-0 truncate text-xs text-muted-foreground">{m.note}</span>
          </button>
        ))}
        {list === null && <span className={cn(hint, "flex items-center gap-2 px-2 py-1.5")}><Loader2 className="size-3.5 animate-spin" />Reading the agent's model list…</span>}
        {list !== null && list.length === 0 && <span className={cn(hint, "px-2 py-1.5")}>This agent's own list could not be read. You can still type a model name below.</span>}
        {cur && list && !list.some((m) => m.id === cur) && <span className="flex items-center gap-2 rounded-md bg-primary/10 px-2 py-1.5"><Check className="size-3.5 text-primary" />{cur}<span className={hint}>typed by you</span></span>}
      </div>
      <div className="flex gap-2">
        <Input aria-label="Another model name" value={custom} placeholder="Another model, for example claude-opus-5-5" spellCheck={false} onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && valid) void pick(custom.trim()).then((ok) => ok && setCustom("")) }} />
        <Button size="sm" disabled={busy || !valid} onClick={() => void pick(custom.trim()).then((ok) => ok && setCustom(""))}>Use</Button>
      </div>
      {error && <span className="text-xs text-destructive">{error}</span>}
      <p className={hint}>The name is passed to the agent as it is, so it must be one the agent knows. Default lets the agent decide.</p>
    </CardContent></Card>
  )
}

const ROLE_ROWS: { id: RoleId; title: string; text: string }[] = [
  { id: "research", title: "Research", text: "Reads several sources, compares and cites them." },
  { id: "work", title: "Work", text: "Email, docs, sheets and dashboards." },
  { id: "teach", title: "Teach", text: "Learns how a site works and saves a guide." },
  { id: "background", title: "Background work", text: "Learning from tasks, summaries of saved pages and tidying the memory. A small, cheap model is enough." },
]
const AGENT_NAMES: Record<Provider, string> = { "claude-code": "Claude Code", codex: "Codex", antigravity: "Antigravity", gemini: "Gemini CLI", opencode: "OpenCode", api: "Model API" }
const targetOf = (c?: RoleChoice) => (!c ? "main" : c.provider === "api" ? `api:${c.connection}` : `agent:${c.provider}`)

function RoleRow({ role, s, found, busy, onChange }: { role: (typeof ROLE_ROWS)[number]; s: PublicSettings; found: Partial<Record<Provider, string | null>> | null; busy: boolean; onChange: (c: RoleChoice | null) => void }) {
  const cur = s.roleModels[role.id]
  const target = targetOf(cur)
  const [draft, setDraft] = useState(cur?.model ?? "")
  const [list, setList] = useState<ModelInfo[]>([])
  useEffect(() => { setDraft(cur?.model ?? "") }, [cur?.model, target])
  useEffect(() => {
    setList([])
    if (target === "main" || target === "agent:antigravity") return
    let live = true
    const get = target.startsWith("api:") ? window.sqiril.connectionModels(target.slice(4)) : window.sqiril.agentModels(target.slice(6) as Provider)
    get.then((l) => { if (live) setList(l) }).catch(() => {})
    return () => { live = false }
  }, [target])
  const agents = (Object.keys(AGENT_NAMES) as Provider[]).filter((p) => p !== "api" && (found?.[p] || p === cur?.provider))
  const options = [{ value: "main", label: "Same as the main choice" },
    ...agents.map((p) => ({ value: `agent:${p}`, label: AGENT_NAMES[p] })),
    ...s.apiConnections.map((c) => ({ value: `api:${c.id}`, label: `${c.name} (Model API)` }))]
  if (!options.some((o) => o.value === target)) options.push({ value: target, label: "A connection that was removed" })
  const choose = (v: string) => {
    if (v === "main") return onChange(null)
    if (v.startsWith("api:")) return onChange({ provider: "api", model: "", connection: v.slice(4) })
    onChange({ provider: v.slice(6) as Provider, model: "", connection: "" })
  }
  const commit = () => { if (cur && draft.trim() !== cur.model) onChange({ ...cur, model: draft.trim() }) }
  return (
    <div className="grid gap-2 rounded-xl border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)] sm:items-center">
      <div className="grid gap-0.5"><span className="text-sm font-medium">{role.title}</span><span className={hint}>{role.text}</span></div>
      <Select aria-label={`${role.title}: which one answers`} className="w-full" value={target} disabled={busy} onValueChange={choose} options={options} />
      <div>
        <Input aria-label={`${role.title}: model`} list={`role-models-${role.id}`} value={draft} disabled={busy || target === "main" || target === "agent:antigravity"} spellCheck={false}
          placeholder={target === "main" ? "The main choice's model" : target.startsWith("api:") ? "The connection's own model" : target === "agent:antigravity" ? "Picks its own" : "Default"}
          onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit() }} />
        <datalist id={`role-models-${role.id}`}>{list.map((m) => <option key={m.id} value={m.id}>{m.note}</option>)}</datalist>
      </div>
    </div>
  )
}

/** A different model for Research, Work, Teach and the background work. Anything left on "Same as the main choice" uses the choice made above. */
export function RoleModels({ s, found, onSaved }: { s: PublicSettings; found: Partial<Record<Provider, string | null>> | null; onSaved: (s: PublicSettings) => void }) {
  const { busy, error, save } = useSave(onSaved)
  const change = (id: RoleId, c: RoleChoice | null) => {
    const next = { ...s.roleModels }
    if (c) next[id] = c; else delete next[id]
    return save({ roleModels: next })
  }
  return (
    <div className="grid gap-2">
      {ROLE_ROWS.map((r) => <RoleRow key={r.id} role={r} s={s} found={found} busy={busy} onChange={(c) => void change(r.id, c)} />)}
      {error && <span className="text-xs text-destructive">{error}</span>}
      <p className={hint}>Optional. The model name is passed on as typed, so it must be one that agent or service knows; leave it empty for its default.</p>
    </div>
  )
}
