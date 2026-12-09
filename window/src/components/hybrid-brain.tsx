import { CheckCircle2, ChevronDown, ChevronRight, CircleDashed, Loader2, TriangleAlert } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Select } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import type { SemanticStatus } from "@/env"
import { cn } from "@/lib/utils"

const hint = "text-xs text-muted-foreground"

/** Hybrid Brain: keyword search plus search by meaning, using a small local model. Optional; installing it is one click. */
export function HybridBrain() {
  const [st, setSt] = useState<SemanticStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState(false)
  const [showLog, setShowLog] = useState(true)
  const [details, setDetails] = useState<boolean | null>(null) // null: open until it is installed, then folded away
  const logRef = useRef<HTMLPreElement>(null)
  useEffect(() => { const e = logRef.current; if (e) e.scrollTop = e.scrollHeight }, [st?.log.length, showLog])
  const load = () => window.sqiril.brainSemantic().then(setSt).catch(() => {})
  useEffect(() => { load() }, [])
  useEffect(() => {
    if (!st || !(st.installing || st.enabled)) return
    const t = setInterval(load, st.installing ? 1000 : st.done < st.total ? 2500 : 6000) // keep the green status fresh

    return () => clearInterval(t)
  }, [st?.installing, st?.enabled, st?.done, st?.total])
  const set = async (a: { enabled?: boolean; model?: string; unloadMin?: number }) => {
    setBusy(true)
    const r = await window.sqiril.brainSemanticSet(a).catch(() => null)
    if (r?.status) setSt(r.status); else load()
    setBusy(false)
  }
  const remove = async () => {
    setBusy(true)
    const r = await window.sqiril.brainSemanticRemove().catch(() => null)
    if (r?.status) setSt(r.status); else load()
    setBusy(false)
  }
  if (!st) return null
  const open = details ?? !st.installed
  const model = st.models.find((m) => m.id === st.model)
  const state = st.enabled && st.installed ? (st.done < st.total ? `Indexing your memory: ${st.done} of ${st.total}…` : `Active. ${st.done} items searchable by meaning. ${st.unloadMin === 0 ? "The model stays loaded in memory, so searches are instant." : `The model loads when you search and unloads after ${st.unloadMin} idle minute${st.unloadMin === 1 ? "" : "s"}.`}`)
    : "Off. The Brain matches words only."
  return (
    <section className="grid gap-3">
      <div className="flex items-center gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Brain search</h3>
        <Pill st={st} />
      </div>
      <div className="grid gap-3 rounded-xl border p-3">
        <div className="flex items-center gap-4">
          <span className="grid flex-1 gap-0.5">
            <span className="text-sm font-medium">Hybrid Brain <span className="font-normal text-muted-foreground">(optional)</span></span>
            <span className={hint}>Adds search by meaning to the Brain's keyword search. It finds earlier tasks, pages and documents even when you word it differently ("bills from the vendor" finds "supplier invoices"). Runs a small open model from Hugging Face on this computer: nothing you save is sent anywhere. The first time it downloads about {model?.mb ?? 34} MB, and it uses roughly 200 MB of memory only while searching or indexing.</span>
          </span>
          <Switch checked={st.enabled} disabled={busy || st.installing} onCheckedChange={(v) => (v && !st.installed ? setAsk(true) : set({ enabled: v }))} />
        </div>
        {ask && (
          <div className="grid gap-2 rounded-lg bg-muted/50 p-3 text-sm">
            <p>Hybrid Brain installs everything it needs in one step: a small search engine (about 130 MB) and the {model?.mb ?? 34} MB model, downloaded once and kept in your Sqiril data folder. It then indexes what the Brain already holds. You can remove it here at any time. Nothing you have saved is uploaded.</p>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => { setAsk(false); set({ enabled: true }) }}>Install and turn on</Button>
              <Button size="sm" variant="ghost" onClick={() => setAsk(false)}>Not now</Button>
            </div>
          </div>
        )}
        {(st.installing || st.error || st.log.length > 0) && <InstallProgress st={st} show={showLog} toggle={() => setShowLog(!showLog)} logRef={logRef} />}
        {!st.installing && !st.error && <p className={hint}>{state}</p>}
        {st.installed && !st.installing && <div><Button size="sm" variant="outline" disabled={busy} onClick={remove}>Remove it and free the disk space</Button></div>}
        {st.installed && (
          <div className="flex items-center gap-4">
            <span className="grid flex-1 gap-0.5">
              <span className="text-sm font-medium">Keep the model in memory</span>
              <span className={hint}>Unloading frees memory when you are not searching, but the first search afterwards takes a few seconds. "Always loaded" keeps about {model?.ramMb ?? 200} MB in use all the time and makes every search instant.</span>
            </span>
            <Select aria-label="Unload the model" className="w-44 text-xs" value={String(st.unloadMin)} onValueChange={(v) => set({ unloadMin: Number(v) })}
              options={[{ value: "1", label: "Unload after 1 minute" }, { value: "5", label: "Unload after 5 minutes" }, { value: "15", label: "Unload after 15 minutes" }, { value: "30", label: "Unload after 30 minutes" }, { value: "60", label: "Unload after 1 hour" }, { value: "0", label: "Always loaded" }]} />
          </div>
        )}
        {st.installed && (
          <button type="button" onClick={() => setDetails(!open)} className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
            {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            {open ? "Hide models and requirements" : `Models and requirements (using ${model?.name ?? "BGE small"})`}
          </button>
        )}
        {open && <Requirements model={model} unloadMin={st.unloadMin} />}
        {open && <div className="grid gap-2">
          <span className="text-xs font-medium text-muted-foreground">Choose a model</span>
          {st.models.map((m) => {
            const current = st.model === m.id
            return (
              <div key={m.id} className={cn("grid gap-1.5 rounded-lg border p-3", current && "border-primary/60 bg-primary/5")}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{m.name}</span>
                  {current && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{st.enabled && st.installed ? "In use" : "Selected"}</span>}
                  {m.downloaded && <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">Downloaded</span>}
                  <Button size="sm" variant={current ? "ghost" : "outline"} className="ml-auto h-7" disabled={busy || st.installing || current}
                    onClick={() => set({ model: m.id })}>
                    {current ? "Current" : st.enabled && st.installed && !m.downloaded ? `Download ${m.mb} MB and use` : "Use this model"}
                  </Button>
                </div>
                <p className={hint}>{m.about}</p>
                <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-muted-foreground">
                  <span>Languages: <b className="font-medium text-foreground/80">{m.langs}</b></span>
                  <span>Download: <b className="font-medium text-foreground/80">{m.mb} MB</b></span>
                  <span>Memory while working: <b className="font-medium text-foreground/80">about {m.ramMb} MB</b></span>
                  <span>Speed: <b className="font-medium text-foreground/80">{m.speed}</b></span>
                </div>
              </div>
            )
          })}
        </div>}
      </div>
    </section>
  )
}

type Step = "wait" | "run" | "done" | "fail"

function Dot({ s }: { s: Step }) {
  if (s === "done") return <CheckCircle2 className="size-4 text-emerald-500" />
  if (s === "run") return <Loader2 className="size-4 animate-spin text-primary" />
  if (s === "fail") return <TriangleAlert className="size-4 text-destructive" />
  return <CircleDashed className="size-4 text-muted-foreground/50" />
}

/** The three steps of turning Hybrid Brain on (runtime, model, indexing), a progress bar for the current one, and the live log. */
function InstallProgress({ st, show, toggle, logRef }: { st: SemanticStatus; show: boolean; toggle: () => void; logRef: React.RefObject<HTMLPreElement | null> }) {
  const failed = !!st.error
  const indexing = !st.installing && st.enabled && st.installed && st.done < st.total
  const runtime: Step = st.installed ? "done" : failed ? "fail" : st.installing ? "run" : "wait"
  const model: Step = !st.installed ? "wait" : st.installing ? (st.phase === "model" || !failed ? "run" : "wait") : failed ? "fail" : "done"
  const index: Step = indexing ? "run" : !st.installing && st.installed && !failed && st.enabled ? "done" : "wait"
  const pct = indexing ? Math.round((100 * st.done) / Math.max(1, st.total)) : st.phase === "model" ? st.pct : null
  const steps: [Step, string, string][] = [
    [runtime, "Install the search engine", "about 130 MB, once"],
    [model, "Download the model", st.phase === "model" && st.file ? st.file.split("/").pop() ?? "" : "about 34 MB, once"],
    [index, "Index your memory", indexing ? `${st.done} of ${st.total} items` : st.total ? `${st.total} items` : "nothing saved yet"],
  ]
  return (
    <div className="grid gap-3 rounded-lg border bg-card p-3">
      <ol className="grid gap-2">
        {steps.map(([s, label, note]) => (
          <li key={label} className="flex items-center gap-2.5 text-sm">
            <Dot s={s} />
            <span className={cn(s === "wait" && "text-muted-foreground")}>{label}</span>
            <span className="ml-auto truncate text-xs text-muted-foreground">{note}</span>
          </li>
        ))}
      </ol>
      {(st.installing || indexing) && (
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          {pct === null || (st.installing && !st.installed)
            ? <div className="h-full w-1/3 animate-pulse rounded-full bg-primary" />
            : <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.max(3, pct)}%` }} />}
        </div>
      )}
      {failed && <p className="text-xs text-destructive">Could not install: {st.error}</p>}
      {st.log.length > 0 && (
        <div className="grid gap-1.5">
          <button type="button" onClick={toggle} className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            {show ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />} {show ? "Hide log" : "Show log"}
          </button>
          {show && <pre ref={logRef} className="max-h-40 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-muted-foreground">{st.log.join("\n")}</pre>}
        </div>
      )}
    </div>
  )
}

/** A coloured status: green when Hybrid Brain is on and ready, blue while it works, red on failure. */
function Pill({ st }: { st: SemanticStatus }) {
  const indexing = !st.installing && st.enabled && st.installed && st.done < st.total
  const [tone, text] = st.error ? ["red", "Failed"]
    : st.installing ? ["blue", "Installing"]
    : !st.enabled || !st.installed ? ["grey", "Off"]
    : indexing ? ["blue", "Indexing"]
    : st.running ? ["green", "Active · model loaded"]
    : ["green", "Active · ready"]
  const color = { green: "bg-emerald-500", blue: "bg-sky-500", red: "bg-destructive", grey: "bg-muted-foreground/40" }[tone]
  const box = { green: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400", blue: "bg-sky-500/10 text-sky-600 dark:text-sky-400", red: "bg-destructive/10 text-destructive", grey: "bg-muted text-muted-foreground" }[tone]
  const live = tone === "green" || tone === "blue"
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium", box)}>
      <span className="relative flex size-2">
        {live && <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-60", color)} />}
        <span className={cn("relative inline-flex size-2 rounded-full", color)} />
      </span>
      {text}
    </span>
  )
}

/** What a computer needs for Hybrid Brain. */
function Requirements({ model, unloadMin }: { model?: { mb: number; ramMb: number }; unloadMin: number }) {
  const rows: [string, string][] = [
    ["Disk space", `about ${130 + (model?.mb ?? 34)} MB (130 MB search engine + the model). Removing it frees all of it.`],
    ["Memory", `about ${model?.ramMb ?? 200} MB, ${unloadMin === 0 ? "all the time, because you chose Always loaded." : `only while it is searching or indexing. It unloads after ${unloadMin} idle minute${unloadMin === 1 ? "" : "s"}.`}`],
    ["Internet", "only once, to download the search engine and the model. Searching works offline."],
    ["Software", "Node.js 24 or newer with npm (you already have it if you installed Sqiril Copilot with npm)."],
    ["Computer", "Windows, macOS or Linux, 64-bit (Intel/AMD or Apple/ARM). No graphics card needed."],
  ]
  return (
    <div className="grid gap-1.5 rounded-lg bg-muted/40 p-3">
      <span className="text-xs font-medium text-muted-foreground">Requirements</span>
      <dl className="grid gap-1 text-xs sm:grid-cols-[7rem_1fr]">
        {rows.map(([k, v]) => (<div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>))}
      </dl>
    </div>
  )
}
