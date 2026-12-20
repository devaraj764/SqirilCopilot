import { AlertTriangle, Info, X } from "lucide-react"
import { useEffect, useState } from "react"

import { core } from "@/lib/core"

const KEY = "sqiril-notices-dismissed"
type Notice = { id: string; text: string; level: "info" | "warn"; url: string }
export type Feed = { notices: Notice[]; tryAsking: string[] }

/** What the Sqiril site's feed says right now (notices and the example requests), from the core: its last good copy, or the one Sqiril ships. */
export function useFeed(): Feed | null {
  const [f, setF] = useState<Feed | null>(null)
  useEffect(() => {
    let live = true
    const load = () => core.rpc("feed:get", [], true).then((r) => { if (live) setF(r as Feed) }).catch(() => {})
    void load()
    const t = setInterval(load, 10 * 60 * 1000)
    return () => { live = false; clearInterval(t) }
  }, [])
  return f
}

/** Short messages from the Sqiril site (an outage, a security note) at the top of the control panel. "Got it" hides one for good on this computer. */
export function FeedNotices() {
  const feed = useFeed()
  const [gone, setGone] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(KEY) || "[]") } catch { return [] } })
  const shown = (feed?.notices ?? []).filter((n) => !gone.includes(n.id))
  if (!shown.length) return null
  const hide = (id: string) => { const next = [...gone, id].slice(-100); try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private mode */ } setGone(next) }
  return (
    <div className="grid">
      {shown.map((n) => {
        const warn = n.level === "warn", Icon = warn ? AlertTriangle : Info
        return (
          <div key={n.id} role="note" className={warn ? "flex items-start gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs" : "flex items-start gap-2 border-b bg-muted/60 px-4 py-2 text-xs"}>
            <Icon className={warn ? "mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" : "mt-0.5 size-4 shrink-0 text-primary"} />
            <span className="min-w-0 flex-1">{n.text}{n.url && <> <a href={n.url} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">Read more</a></>}</span>
            <button type="button" onClick={() => hide(n.id)} aria-label="Got it, hide this notice" title="Got it" className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-background"><X className="size-3.5" /></button>
          </div>
        )
      })}
    </div>
  )
}
