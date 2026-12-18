import { ChevronRight } from "lucide-react"
import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"
import type { Msg, Item } from "./types"
import { parseApproval, wrap } from "./types"
import { ApprovalCard } from "./approval-card"

export function group(msgs: Msg[]): Item[] {
  const out: Item[] = []
  for (const m of msgs) {
    if (m.kind === "user" || m.kind === "assistant" || m.kind === "error") { out.push({ type: "msg", kind: m.kind, text: m.text, ...(m.files?.length ? { files: m.files } : {}), ...(m.id ? { id: m.id, state: m.state, how: m.how, task: m.task } : {}) }); continue }
    let last = out[out.length - 1]
    if (!last || last.type !== "work") { last = { type: "work", steps: [] }; out.push(last) }
    last.steps.push({ kind: m.kind, text: m.text }) // kept in the order it happened, like a coding agent's transcript
  }
  return out
}

// Plain-English labels for the browser steps.
export const VERBS: Record<string, string> = { navigate: "Opening", new_tab: "Opening a new tab", click: "Clicking", type: "Typing", press_key: "Pressing", scroll: "Scrolling", snapshot: "Reading the page", find: "Looking for", select: "Choosing", back: "Going back", wait: "Waiting", screenshot: "Taking a screenshot", switch_tab: "Switching tab", upload_file: "Attaching a file", document_tools: "Checking the document tools", check_file: "Checking the saved file", show_file: "Showing a file", write_file: "Writing a file", edit_file: "Editing a file", edit_mode: "Checking how to edit a file", list_tabs: "Checking your tabs" }

// "navigate(\"https://x\")" -> { name: "Navigate", arg: "https://x" }
export function parseAction(t: string) {
  const m = /^([\w.-]+)\(([\s\S]*)\)$/.exec(t.trim())
  if (!m) return { name: t, arg: "" }
  const raw = m[1].replace(/^mcp__\w+__/, "")
  const name = VERBS[raw] ?? raw.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())
  let arg = m[2]
  try { const v = JSON.parse(`[${arg}]`) as unknown[]; arg = v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(", ") } catch { /* keep it raw */ }
  return { name, arg }
}

export const Dots = () => <span className="flex shrink-0 gap-0.5">{[0, 150, 300].map((d) => <span key={d} className="size-1 animate-bounce rounded-full bg-primary" style={{ animationDelay: `${d}ms` }} />)}</span>

// Long thinking is clamped to a few lines; click to read it all.
export function Thought({ text }: { text: string }) {
  const [full, setFull] = useState(false)
  const long = text.length > 280 || text.split("\n").length > 4
  return (
    <button type="button" disabled={!long} onClick={() => setFull(!full)} title={long ? (full ? "Show less" : "Show all") : undefined}
      className={cn(wrap, "block w-full text-left text-xs leading-relaxed text-muted-foreground italic", long && "cursor-pointer hover:text-foreground", !full && long && "line-clamp-4")}>
      {text}
    </button>
  )
}

export function Elapsed({ from }: { from: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const s = Math.max(0, Math.floor((now - from) / 1000))
  return <span className="tabular-nums">{s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`}</span>
}

// One turn of work as a continuous transcript: thinking, each browser step and any question, in the order they happened.
export function Work({ item, live, onAnswer, onReply }: { item: Extract<Item, { type: "work" }>; live: boolean; onAnswer: (id: string, d: "once" | "always" | "session" | "deny") => void; onReply: (id: string, t: string) => void }) {
  const [open, setOpen] = useState<boolean | null>(null) // null = follow: open while running, folded after
  const [started] = useState(() => Date.now())
  const isOpen = open ?? live
  const actions = item.steps.filter((s) => s.kind === "action").length
  const waiting = item.steps.some((s) => s.kind === "approval" && !parseApproval(s.text)?.decision)
  // When folded, questions stay visible so nothing that needs an answer gets hidden.
  const shown = isOpen ? item.steps : item.steps.filter((s) => s.kind === "approval")
  const lastAction = item.steps.reduce((n, s, i) => (s.kind === "action" ? i : n), -1)
  return (
    <div className="grid min-w-0 gap-1">
      {!live && item.steps.some((s) => s.kind !== "approval") && (
        <button type="button" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}
          className="flex w-fit items-center gap-1.5 rounded-md px-1 py-0.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground">
          <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", isOpen && "rotate-90")} />
          <span>{actions ? `Worked through ${actions} step${actions === 1 ? "" : "s"}` : "Thought it through"}</span>
        </button>
      )}
      {shown.length > 0 && (
        <ol className="relative grid min-w-0 gap-1.5 pl-5 before:absolute before:top-2 before:bottom-2 before:left-[7px] before:w-px before:bg-border">
          {shown.map((s, i) => {
            const idx = isOpen ? i : item.steps.indexOf(s)
            if (s.kind === "approval") {
              const a = parseApproval(s.text)
              return a ? (
                <li key={a.id || i} className="relative min-w-0">
                  <span className={cn("absolute top-3 -left-[17px] size-2.5 rounded-full ring-4 ring-sidebar", a.decision ? "bg-muted-foreground/40" : "animate-pulse bg-amber-500")} />
                  <ApprovalCard a={a} onAnswer={onAnswer} onReply={onReply} />
                </li>
              ) : null
            }
            if (s.kind === "thinking") return (
              <li key={i} className="animate-in fade-in relative min-w-0 duration-200">
                <span className="absolute top-1.5 -left-[16px] size-2 rounded-full bg-muted-foreground/30 ring-4 ring-sidebar" />
                <Thought text={s.text} />
              </li>
            )
            if (s.kind === "status") return (
              <li key={i} className="animate-in fade-in relative min-w-0 duration-200">
                <span className="absolute top-1.5 -left-[16px] size-2 rounded-full bg-muted-foreground/30 ring-4 ring-sidebar" />
                <p className={cn(wrap, "text-xs text-muted-foreground")}>{s.text}</p>
              </li>
            )
            const { name, arg } = parseAction(s.text)
            const current = live && idx === lastAction && !waiting
            return (
              <li key={i} className="animate-in fade-in slide-in-from-left-1 relative flex min-w-0 items-baseline gap-1.5 duration-200" title={s.text}>
                <span className={cn("absolute top-1.5 -left-[16px] size-2 rounded-full ring-4 ring-sidebar", current ? "animate-pulse bg-primary" : "bg-emerald-500")} />
                <span className="shrink-0 text-xs font-medium">{name}</span>
                {arg && <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">{arg}</span>}
              </li>
            )
          })}
        </ol>
      )}
      {live && (
        <div className="flex items-center gap-2 pl-1 text-xs text-muted-foreground" role="status">
          <Dots />
          <span className="bg-gradient-to-r from-muted-foreground via-foreground to-muted-foreground bg-[length:200%_100%] bg-clip-text font-medium text-transparent motion-safe:animate-[shimmer_2s_linear_infinite]">
            {waiting ? "Waiting for you" : item.steps[item.steps.length - 1]?.kind === "action" ? "Working" : "Thinking"}…
          </span>
          <span className="text-muted-foreground/70">· <Elapsed from={started} /> · Esc in the box to stop</span>
        </div>
      )}
    </div>
  )
}