import { Code2, Eye, Maximize2, Minimize2, Zap } from "lucide-react"
import { useEffect, useState } from "react"

import { cn } from "@/lib/utils"

// A web page drawn from its HTML, in a sandboxed frame. The frame has an opaque origin (no allow-same-origin), so the page cannot
// reach Sqiril, its storage or the core; it cannot open windows, submit forms or move the panel. Scripts are off until the person
// turns them on for this page. Files the page links to by a relative address (its CSS, pictures) are not loaded: only the HTML is here.

/** Whether some text is a whole web page (or a large piece of one) rather than a short HTML snippet in an answer. */
export const looksLikePage = (s: string) => /^\s*(<!doctype html|<html[\s>])/i.test(s) || (/<(body|head|style|div|section|main)[\s>]/i.test(s) && s.length > 200)

export function HtmlFrame({ html, title, className, scripts }: { html: string; title: string; className?: string; scripts: boolean }) {
  return (
    <iframe title={title} srcDoc={html} sandbox={scripts ? "allow-scripts" : ""} referrerPolicy="no-referrer"
      className={cn("w-full border-0 bg-white", className)} />
  )
}

/** The scripts switch: off by default, and says what turning it on means. */
export function ScriptsToggle({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={() => set(!on)} title={on ? "Scripts on: the page's JavaScript runs, still cut off from Sqiril" : "Scripts are off. Turn them on to see interactive parts (the page stays cut off from Sqiril)."}
      className={cn("inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium", on ? "bg-amber-500/15 text-amber-700 dark:text-amber-400" : "text-muted-foreground hover:text-foreground")}>
      <Zap className="size-3" />{on ? "Scripts on" : "Scripts off"}
    </button>
  )
}

/** An HTML code block in the chat: the page itself by default, with a switch to the code. */
export function HtmlBlock({ code, children }: { code: string; children: React.ReactNode }) {
  const [view, setView] = useState(true)
  const [tall, setTall] = useState(false)
  const [scripts, setScripts] = useState(false)
  // While the answer is still arriving the code changes with every few words: redraw the page only once it has been still a moment.
  const [shown, setShown] = useState(code)
  useEffect(() => { const t = setTimeout(() => setShown(code), 500); return () => clearTimeout(t) }, [code])
  const tab = (on: boolean, label: string, Icon: typeof Eye) => (
    <button type="button" role="tab" aria-selected={view === on} onClick={() => setView(on)}
      className={cn("inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium", view === on ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}><Icon className="size-3" />{label}</button>
  )
  return (
    <div className="my-2 overflow-hidden rounded-lg border bg-card">
      <div className="flex items-center gap-1 border-b bg-muted/50 px-1.5 py-1 text-xs">
        <div className="flex rounded-lg bg-muted p-0.5" role="tablist" aria-label="Show">{tab(true, "Preview", Eye)}{tab(false, "Code", Code2)}</div>
        <span className="flex-1" />
        {view && <ScriptsToggle on={scripts} set={setScripts} />}
        {view && <button type="button" onClick={() => setTall((t) => !t)} aria-label={tall ? "Make the preview smaller" : "Make the preview taller"} className="rounded-md p-1 text-muted-foreground hover:text-foreground">{tall ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}</button>}
      </div>
      {view ? <HtmlFrame key={String(scripts)} html={shown} title="Preview of the HTML" scripts={scripts} className={tall ? "h-[36rem]" : "h-72"} /> : <div className="[&_pre]:my-0 [&_pre]:rounded-none">{children}</div>}
    </div>
  )
}
