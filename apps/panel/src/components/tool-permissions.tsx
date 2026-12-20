import { useId } from "react"
import { cn } from "@/lib/utils"

export type Access = "always" | "ask"
export type PermTool = { name: string; label: string; kind: "reads" | "changes" | "unknown"; access: Access }

const KIND = {
  reads: ["only reads", "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"],
  changes: ["changes things", "bg-amber-500/15 text-amber-700 dark:text-amber-400"],
  unknown: ["", ""],
} as const

/**
 * What the Copilot may do with each tool, as a table the person can read at a glance: one row per tool and two choices, "Always allow" (it runs
 * without a card) and "Ask every time". Without `onChange` it only shows the choices (an app that is not installed yet).
 */
export function ToolPermissions({ tools, onChange, busy, label }: { tools: PermTool[]; onChange?: (changes: Record<string, Access>) => void; busy?: boolean; label: string }) {
  const id = useId(), live = !!onChange
  const all: Access | "" = tools.every((t) => t.access === "always") ? "always" : tools.every((t) => t.access === "ask") ? "ask" : ""
  const setAll = (how: Access) => onChange?.(Object.fromEntries(tools.map((t) => [t.name, how])))
  const cell = "flex items-center justify-center gap-1.5 px-3 py-2.5"
  const radio = (name: string, value: Access, checked: boolean, on: () => void, aria: string) => (
    <label className={cn(cell, "min-w-28 text-xs", live && !busy ? "cursor-pointer hover:bg-muted/50" : "cursor-default")}>
      <input type="radio" name={name} value={value} checked={checked} disabled={!live || busy} onChange={on} aria-label={aria} className="size-3.5 accent-primary" />
      <span className={cn(checked ? "font-medium" : "text-muted-foreground")}>{value === "always" ? "Always allow" : "Ask every time"}</span>
    </label>
  )
  return (
    <div role="table" aria-label={label} className="grid overflow-hidden rounded-xl border text-xs">
      <div role="row" className="grid grid-cols-[1fr_auto_auto] items-center border-b bg-muted/40">
        <span role="columnheader" className="px-3 py-2 font-medium">{tools.length > 1 ? "All tools" : "Tool"}</span>
        {live && tools.length > 1
          ? <>{radio(`${id}-all`, "always", all === "always", () => setAll("always"), "Always allow every tool")}{radio(`${id}-all`, "ask", all === "ask", () => setAll("ask"), "Ask every time for every tool")}</>
          : <><span role="columnheader" className="min-w-28 px-3 py-2 text-center text-muted-foreground">Always allow</span><span role="columnheader" className="min-w-28 px-3 py-2 text-center text-muted-foreground">Ask every time</span></>}
      </div>
      {tools.map((t) => {
        const [word, tone] = KIND[t.kind]
        return (
          <div key={t.name} role="row" className="grid grid-cols-[1fr_auto_auto] items-center border-b last:border-b-0">
            <span role="rowheader" className="flex min-w-0 items-center gap-2 px-3 py-2.5"><span className="min-w-0 flex-1">{t.label}</span>{word && <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px]", tone)}>{word}</span>}</span>
            {radio(`${id}-${t.name}`, "always", t.access === "always", () => onChange?.({ [t.name]: "always" }), `${t.label}: always allow`)}
            {radio(`${id}-${t.name}`, "ask", t.access === "ask", () => onChange?.({ [t.name]: "ask" }), `${t.label}: ask every time`)}
          </div>
        )
      })}
    </div>
  )
}
