import { CloudOff, RefreshCw } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { core } from "@/lib/core"
import { cn } from "@/lib/utils"

// Whether the Sqiril site (where the lists of apps, tool packs, MCP servers and site guides come from) answers. A small live / offline pill, and when it
// is offline a note saying what that affects and what keeps working.

export type CloudStatus = { url: string; live: boolean; ms: number; error: string; at: number; affects: string[] }

export function useCloudStatus() {
  const [s, setS] = useState<CloudStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const check = useCallback((fresh = false) => {
    setChecking(true)
    return (core.rpc("cloud:status", [fresh], true) as Promise<CloudStatus>).then(setS).catch(() => {}).finally(() => setChecking(false))
  }, [])
  useEffect(() => { void check(); const t = setInterval(() => void check(), 60_000); return () => clearInterval(t) }, [check])
  return { s, checking, check }
}

const host = (u: string) => { try { return new URL(u).host } catch { return u } }

export function CloudPill({ s, checking, check }: ReturnType<typeof useCloudStatus>) {
  if (!s) return null
  return (
    <button type="button" onClick={() => void check(true)} disabled={checking} title={`${s.live ? "Live" : "Offline"}: ${s.url}${s.live ? ` · ${s.ms} ms` : ` · ${s.error}`}. Click to check again.`}
      className={cn("inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium", s.live ? "text-muted-foreground" : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400")}>
      <span className={cn("size-2 rounded-full", checking ? "animate-pulse bg-muted-foreground" : s.live ? "bg-emerald-500" : "bg-amber-500")} />
      Sqiril site {checking ? "…" : s.live ? "live" : "offline"}
    </button>
  )
}

export function CloudOfflineNote({ s, checking, check }: ReturnType<typeof useCloudStatus>) {
  if (!s || s.live) return null
  return (
    <div role="status" className="grid gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm">
      <p className="flex items-center gap-2 font-semibold"><CloudOff className="size-4 text-amber-600" />The Sqiril site is offline</p>
      <p className="text-xs text-muted-foreground">{host(s.url)}: {s.error}</p>
      <ul className="grid gap-1 pl-5 text-xs [list-style:disc]">{s.affects.map((a) => <li key={a}>{a}</li>)}</ul>
      <button type="button" onClick={() => void check(true)} disabled={checking} className="inline-flex w-fit items-center gap-1.5 rounded-full border bg-background px-3 py-1 text-xs font-medium"><RefreshCw className={cn("size-3", checking && "animate-spin")} />Check again</button>
    </div>
  )
}
