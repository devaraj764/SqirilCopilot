import { ArrowUpCircle, X } from "lucide-react"
import { useEffect, useState } from "react"

import type { UpdateState } from "@/env"

const KEY = "sqiril-update-dismissed"
const NOTES = "https://devaraj764.github.io/sqiril-copilot-site/updates/"
const EVERY = 6 * 3600_000

/** A bar that shows as soon as a newer version is out (checked when the panel opens, then every 6 hours). "Later" hides it for that version only. */
export function UpdateBanner({ compact = false, ready = true }: { compact?: boolean; ready?: boolean }) {
  const [u, setU] = useState<UpdateState | null>(null)
  const [skipped, setSkipped] = useState(() => { try { return localStorage.getItem(KEY) || "" } catch { return "" } })
  useEffect(() => {
    if (!ready) return
    let live = true
    const look = async () => {
      try {
        let s = await window.sqiril.updateGet()
        if (s && (!s.checked || Date.now() - s.checked > EVERY)) s = await window.sqiril.updateCheck()
        if (live) setU(s)
      } catch { /* offline or the core is not ready: no bar */ }
    }
    look(); const t = setInterval(look, EVERY)
    return () => { live = false; clearInterval(t) }
  }, [ready])
  const desktop = "__TAURI_INTERNALS__" in window // the desktop app updates itself (tray > Check for updates), not with a terminal command
  const v = desktop ? "" : u?.status === "available" ? u.latest?.version ?? "" : ""
  if (!v || v === skipped) return null
  const later = () => { try { localStorage.setItem(KEY, v) } catch { /* private mode */ } setSkipped(v) }
  return (
    <div className="sticky top-0 z-20 bg-background"><div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-primary/30 bg-primary/10 px-3 py-2 text-xs">
      <ArrowUpCircle className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1"><b>Version {v} is out</b>{compact ? "." : ` (you have ${u?.current}).`} </span>
      <a href={u?.latest?.page} target="_blank" rel="noreferrer" className="font-medium text-primary underline-offset-4 hover:underline">Download</a>
      <a href={NOTES} target="_blank" rel="noreferrer" className="font-medium text-primary underline-offset-4 hover:underline">What's new</a>
      <button type="button" onClick={later} aria-label="Hide until the next version" title="Later" className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-background/70 hover:text-foreground"><X className="size-3.5" /></button>
    </div></div>
  )
}
