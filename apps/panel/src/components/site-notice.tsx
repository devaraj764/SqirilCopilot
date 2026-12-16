import { AlertTriangle, X } from "lucide-react"
import { useEffect, useState } from "react"

import { core } from "@/lib/core"

const KEY = "sqiril-site-notice-dismissed"
type Rule = { name: string; note: string; url: string }

/** A heads-up at the top of the side panel when the tab you are on belongs to a site whose rules limit automation (X, LinkedIn, Reddit and other big social networks).
 *  The address of your tab is matched against a built-in list on this computer; no request is made. "Got it" hides it for that site. */
export function SiteNotice({ url, ready }: { url: string; ready: boolean }) {
  const [rule, setRule] = useState<Rule | null>(null)
  const host = (() => { try { return new URL(url).hostname.replace(/^www\./, "") } catch { return "" } })()
  const [gone, setGone] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(KEY) || "[]") } catch { return [] } })
  useEffect(() => {
    if (!ready || !/^https?:/i.test(url)) { setRule(null); return }
    let live = true
    core.rpc("nav:rule", [url], true).then((r) => { if (live) setRule((r as Rule | null) ?? null) }).catch(() => { if (live) setRule(null) })
    return () => { live = false }
  }, [ready, url])
  if (!rule || gone.includes(host)) return null
  const hide = () => { const next = [...gone, host].slice(-50); try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private mode */ } setGone(next) }
  return (
    <div role="note" className="flex items-start gap-2 border-b border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
      <span className="min-w-0 flex-1"><b>Heads-up for {rule.name}.</b> {rule.note}{rule.url && <> <a href={rule.url} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">Their rules</a></>}</span>
      <button type="button" onClick={hide} aria-label="Got it, hide this for this site" title="Got it" className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-background/70 hover:text-foreground"><X className="size-3.5" /></button>
    </div>
  )
}
