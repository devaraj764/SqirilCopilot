import { Check, CircleDashed, Hand, Hourglass, ListChecks, ShieldQuestion, Terminal, TriangleAlert, X } from "lucide-react"
import { useState } from "react"
import { cn } from "@/lib/utils"
import type { Approval } from "./types"
import { wrap } from "./types"

export const DECISION: Record<string, string> = { skipped: "Skipped", once: "Allowed once", always: "Always allowed", session: "Allowed for this session", deny: "Denied", expired: "No answer: not run" }

// Typed handoff cards (see the Sqiril task flow design): each has its own title, look and main button.
const CARD = {
  plan: { icon: ListChecks, title: "Here is my plan", tone: "border-primary/40 bg-primary/5" },
  turn: { icon: Hand, title: "Your turn", tone: "border-sky-500/40 bg-sky-500/5" },
  stuck: { icon: TriangleAlert, title: "I'm stuck", tone: "border-amber-500/50 bg-amber-500/5" },
  wait: { icon: Hourglass, title: "Still waiting", tone: "border-muted-foreground/30 bg-muted/40" },
} as const
const MAIN = new Set(["Go", "Continue", "Keep waiting", "Try another way"])

/** The steps of a plan, ticked off as the Copilot reports them done. */
function PlanSteps({ steps, progress = 0, doneWhen }: { steps: string[]; progress?: number; doneWhen?: string }) {
  return (
    <div className="grid gap-1">
      <ol className="grid gap-0.5 text-xs">
        {steps.map((s, i) => (
          <li key={i} className={cn("flex items-start gap-1.5", i < progress && "text-muted-foreground line-through decoration-muted-foreground/40")}>
            {i < progress ? <Check className="mt-0.5 size-3 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <CircleDashed className={cn("mt-0.5 size-3 shrink-0", i === progress ? "text-primary" : "text-muted-foreground/60")} />}
            <span className={wrap}><span className="tabular-nums">{i + 1}.</span> {s}</span>
          </li>
        ))}
      </ol>
      {doneWhen && <p className={cn(wrap, "text-[11px] text-muted-foreground")}>Done when: {doneWhen}</p>}
    </div>
  )
}

// The agent asks permission here, in the chat. Terminal commands can also be remembered so it does not ask every time.
export function ApprovalCard({ a, onAnswer, onReply }: { a: Approval; onAnswer: (id: string, d: "once" | "always" | "session" | "deny") => void; onReply: (id: string, t: string) => void }) {
  const done = !!a.decision
  const [txt, setTxt] = useState("")
  const [picked, setPicked] = useState<string[]>([])
  const full = [...picked, txt.trim()].filter(Boolean).join("; ")
  const btn = "rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50"
  const kind = a.card ? CARD[a.card] : undefined
  return (
    <div className={cn("grid min-w-0 gap-2 rounded-lg border px-3 py-2.5 text-[13px]", a.risky ? "border-destructive/40 bg-destructive/5" : kind ? kind.tone : "bg-background")}>
      <div className="flex items-center gap-2 font-medium">
        {kind ? <kind.icon className="size-4 shrink-0" /> : a.command ? <Terminal className={cn("size-4 shrink-0", a.risky && "text-destructive")} /> : <ShieldQuestion className="size-4 shrink-0 text-muted-foreground" />}
        <span className={wrap}>{kind ? kind.title : a.secret ? "Private box: nothing typed here is shown or sent to the AI" : a.question ? "Sqiril has a question" : a.command ? "Sqiril wants to run a command" : a.preview ? "Sqiril wants to save what it learned about this site" : "Sqiril needs your approval"}</span>
      </div>
      {a.card !== "plan" && <p className={cn(wrap, a.card === "turn" ? "text-[13px]" : "text-xs text-muted-foreground")}>{a.action}</p>}
      {a.card === "plan" && a.steps?.length ? <PlanSteps steps={a.steps} progress={a.progress} doneWhen={a.doneWhen} /> : null}
      {a.preview && <pre className="max-h-64 max-w-full overflow-auto rounded-lg bg-background px-2.5 py-2 font-mono text-[12px] whitespace-pre-wrap [overflow-wrap:anywhere]">{a.preview}</pre>}
      {a.command && <pre className="max-w-full overflow-x-auto rounded-lg bg-background px-2.5 py-2 font-mono text-[12px] whitespace-pre-wrap [overflow-wrap:anywhere]">{a.command}</pre>}
      {a.risky && <p className="text-xs text-destructive">This looks risky, so it can't be remembered. Check it carefully.</p>}
      {a.question && !done ? (
        <div className="grid gap-1.5">
          {a.options?.length ? (a.multiple ? (
            <div className="grid gap-1">{a.options.map((o) => (
              <label key={o} className="flex cursor-pointer items-center gap-2 text-xs">
                <input type="checkbox" checked={picked.includes(o)} onChange={() => setPicked((p) => (p.includes(o) ? p.filter((x) => x !== o) : [...p, o]))} className="size-3.5 accent-primary" />
                <span className={wrap}>{o}</span>
              </label>))}
            </div>
          ) : <div className="flex flex-wrap gap-1.5">{a.options.map((o) => <button key={o} type="button" className={cn(btn, MAIN.has(o) ? "border-primary bg-primary text-primary-foreground hover:opacity-90" : "hover:bg-muted")} onClick={() => onReply(a.id, o)}>{o}</button>)}</div>) : null}
          <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (full) onReply(a.id, full) }}>
            <input value={txt} onChange={(e) => setTxt(e.target.value)} {...(a.secret ? { type: "password", autoComplete: "off", spellCheck: false, name: "sqiril-secret" } : {})} placeholder={a.card === "plan" ? "Or type a change to the plan" : a.card ? "Or tell me something else" : a.secret ? "Paste the key here" : a.multiple && a.options?.length ? "Something else (optional)..." : "Or say something else..."} className="min-w-0 flex-1 rounded-full border bg-background px-3 py-1 text-xs outline-none focus:border-primary" />
            <button type="submit" className={cn(btn, "border-primary bg-primary text-primary-foreground")} disabled={!full}>Send</button>
            {!a.card && <button type="button" className={cn(btn, "hover:bg-muted")} onClick={() => onReply(a.id, "")}>Skip</button>}
          </form>
        </div>
      ) : done ? (
        <p className={cn("text-xs font-medium", a.decision === "deny" || a.decision === "expired" ? "text-destructive" : "text-emerald-600 dark:text-emerald-400")}>{DECISION[a.decision!] ?? a.decision}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={cn(btn, "border-primary bg-primary text-primary-foreground hover:opacity-90")} onClick={() => onAnswer(a.id, "once")}><Check className="mr-1 inline size-3" />Allow once</button>
          {a.canRemember && <button type="button" className={cn(btn, "hover:bg-muted")} onClick={() => onAnswer(a.id, "always")}>Always allow <code className="font-mono">{a.key}</code></button>}
          {a.canAll && a.command && <button type="button" className={cn(btn, "hover:bg-muted")} onClick={() => onAnswer(a.id, "session")}>Allow all this session</button>}
          {a.perm && <button type="button" className={cn(btn, "hover:bg-muted")} onClick={() => onAnswer(a.id, "session")} title={a.perm.kind === "confirm" ? "Until Sqiril is closed. Also covers sending, posting and deleting on this site (never spending)." : "Until Sqiril is closed"}>Allow for this session{a.perm.scope !== "*" ? ` on ${a.perm.scope}` : ""}</button>}
          {a.perm && <button type="button" className={cn(btn, "hover:bg-muted")} onClick={() => onAnswer(a.id, "always")} title={(a.perm.kind === "confirm" ? "Also covers sending, posting and deleting on this site (never spending). " : "") + "Change it any time in Site packs, under Permissions, or ask the Copilot"}>Always allow{a.perm.scope !== "*" ? ` on ${a.perm.scope}` : ""}</button>}
          <button type="button" className={cn(btn, "hover:bg-destructive/10 hover:text-destructive")} onClick={() => onAnswer(a.id, "deny")}><X className="mr-1 inline size-3" />Deny</button>
        </div>
      )}
    </div>
  )
}