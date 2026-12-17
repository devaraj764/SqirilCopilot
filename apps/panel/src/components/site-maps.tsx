import { ChevronDown, ChevronRight, Trash2 } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { core } from "@/lib/core"
import type { SitePack } from "@/env"

// The Maps tab of a site: tasks Sqiril wrote down as steps it runs by itself (see packages/core/lib/sites/map-store.js). This page reads and decides; it never runs a map.
type Step = { n: number; id: string; text: string; who: string; risk: string; optional: boolean; expect: string; how: string; backups: number }
type Change = { step: string; text: string; at?: string | null }
type MapView = {
  name: string; goal: string; source: "user" | "generated"; health: "new" | "healthy" | "drifting" | "failing"
  runs: number; ok: number; failStreak: number; lastRun: string | null
  inputs: { name: string; ask: string; required: boolean; default?: string }[]
  steps: Step[]; history: Change[]; suggestion: { at: string | null; note: string; changes: Change[] } | null; canUndo: boolean
}
type Reply = { ok: boolean; error?: string; maps?: MapView[] }
type Flash = (m: string, bad?: boolean) => void

const RISK: Record<string, string> = { sends: "sends something", buys: "buys something", deletes: "deletes something", posts: "posts something", changes: "changes something" }

const ago = (iso: string | null) => {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return ""
  const m = Math.round((Date.now() - t) / 60000)
  const d = Math.round(m / 1440)
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${d} day${d === 1 ? "" : "s"} ago`
}

function Health({ m }: { m: MapView }) {
  const [label, cls] = m.health === "failing" ? ["failing", "bg-destructive/15 text-destructive"]
    : m.health === "drifting" ? ["repaired lately", "bg-amber-500/15 text-amber-700 dark:text-amber-400"]
    : m.health === "healthy" ? ["working", "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"]
    : ["not run yet", "bg-muted"]
  return <span className={`rounded-full px-2 py-0.5 text-[11px] ${cls}`}>{label}</span>
}

export function Maps({ x, flash }: { x: SitePack; flash: Flash }) {
  const [maps, setMaps] = useState<MapView[] | null>(null)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState("")
  const load = useCallback(async () => {
    const r = (await core.rpc("maps:list", [x.path], true)) as Reply
    if (r.ok) setMaps(r.maps ?? []); else { setMaps([]); flash(r.error || "Could not read the maps.", true) }
  }, [x.path, flash])
  useEffect(() => { void load() }, [load])

  const act = async (what: string, ch: string, name: string, done: string) => {
    setBusy(`${what}:${name}`)
    const r = (await core.rpc(ch, [x.path, name], true)) as Reply
    setBusy("")
    if (r.ok) flash(done); else flash(r.error || "That did not work.", true)
    await load()
  }
  const fromGuide = async () => {
    setBusy("guide")
    const r = (await core.rpc("packs:mapsFromGuide", [x.path], true)) as Reply & { mapNote?: string }
    setBusy("")
    if (r.ok) flash(r.mapNote ? `${r.mapNote[0].toUpperCase()}${r.mapNote.slice(1)}.` : "Nothing to make."); else flash(r.error || "Could not make maps from the guide.", true)
    await load()
  }
  const del = (m: MapView) => { if (window.confirm(`Delete the map ${m.name}? Its run history goes with it. Sqiril can make a new one if you ask the Copilot to save the task again.`)) void act("del", "maps:remove", m.name, `Deleted ${m.name}.`) }

  if (maps === null) return <p className="text-sm text-muted-foreground">Loading…</p>
  if (!maps.length) {
    return (
      <section className="grid gap-2 rounded-lg border border-dashed p-4 text-sm">
        <p className="font-medium">No maps for this site yet</p>
        <div><Button size="sm" variant="outline" disabled={busy === "guide"} onClick={() => void fromGuide()}>Make maps from the guide</Button></div>
        <p className="text-muted-foreground">A map is a whole task written down as steps, so Sqiril can do it by itself without asking the AI at each step. After you do a task with the Copilot on this site, ask it to save the task as a map. It checks the map by running it once.</p>
      </section>
    )
  }
  return (
    <section className="grid gap-3">
      <div><Button size="sm" variant="outline" disabled={busy === "guide"} title="Writes a map for every operation of the guide that has none. A map that exists is never touched." onClick={() => void fromGuide()}>Make maps from the guide</Button></div>
      {maps.map((m) => {
        const isOpen = !!open[m.name]
        const yours = m.source === "user"
        return (
          <div key={m.name} className="grid gap-2 rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="flex items-center gap-1 font-medium" aria-expanded={isOpen} onClick={() => setOpen({ ...open, [m.name]: !isOpen })}>
                {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}{m.name}
              </button>
              <Health m={m} />
              <span className={`rounded-full px-2 py-0.5 text-[11px] ${yours ? "bg-muted" : "bg-sky-500/10 text-sky-700 dark:text-sky-400"}`}>{yours ? "yours" : "made by Sqiril"}</span>
              <span className="flex-1" />
              <Button variant="ghost" size="icon-sm" aria-label="Delete" title="Delete this map" disabled={!!busy} onClick={() => del(m)}><Trash2 /></Button>
            </div>
            {m.goal && <p className="text-xs text-muted-foreground">{m.goal}</p>}
            <p className="text-xs text-muted-foreground">
              {m.steps.length} steps · {m.runs ? `run ${m.runs} time${m.runs === 1 ? "" : "s"}, ${m.ok} finished${m.lastRun ? `, last ${ago(m.lastRun)}` : ""}` : "not run yet"}
              {m.steps.some((s) => s.who === "ai") ? " · has AI steps" : ""}{m.steps.some((s) => s.risk) ? " · asks before it does something that changes things" : ""}
            </p>
            {m.inputs.length > 0 && <p className="text-xs">Needs: {m.inputs.map((i) => <code key={i.name} className="mr-1 rounded bg-muted px-1" title={i.ask}>{`{${i.name}}`}</code>)}</p>}
            {m.health === "failing" && <p className="text-xs text-destructive">It failed in its last {m.failStreak} runs because it could not find what it needs on the page. {yours ? "Open the steps to see what it looks for, or delete it and ask the Copilot to save the task again." : "Ask the Copilot to save the task again, or delete this map."}</p>}
            {m.health === "drifting" && <p className="text-xs text-amber-600 dark:text-amber-400">The site changed and Sqiril found another way. The change is listed below.</p>}
            {m.suggestion && (
              <div className="grid gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5 text-xs">
                <span className="font-medium">Sqiril learned a change for this map{m.suggestion.at ? ` ${ago(m.suggestion.at)}` : ""}</span>
                <span className="text-muted-foreground">It is your map, so Sqiril did not change it. {m.suggestion.note}</span>
                <ul className="grid gap-1 pl-4">{m.suggestion.changes.map((c, i) => <li key={i} className="list-disc">{c.text}</li>)}</ul>
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void act("dismiss", "maps:suggestionDismiss", m.name, "Dismissed.")}>Dismiss</Button>
                  <Button size="sm" disabled={!!busy} onClick={() => void act("accept", "maps:suggestionAccept", m.name, `Updated ${m.name}. You can undo it.`)}>Accept</Button>
                </div>
              </div>
            )}
            {m.canUndo && <p className="text-xs text-muted-foreground">Updated from a suggestion. <button type="button" className="underline" disabled={!!busy} onClick={() => void act("undo", "maps:restore", m.name, `Went back to the earlier ${m.name}.`)}>Undo</button></p>}
            {isOpen && (
              <div className="grid gap-2">
                <ol className="grid gap-1.5">
                  {m.steps.map((s) => (
                    <li key={s.id} className="grid gap-0.5 rounded-md bg-muted/40 px-2.5 py-1.5">
                      <span><span className="mr-1.5 text-muted-foreground">{s.n}.</span>{s.text}{s.optional ? <span className="ml-1 text-muted-foreground">(optional)</span> : null}</span>
                      {s.risk && <span className="text-[11px] text-amber-700 dark:text-amber-400">Asks you first: this step {RISK[s.risk] ?? "changes something"}.</span>}
                      {s.who === "code" && s.how && <span className="text-[11px] text-muted-foreground">Finds it by: {s.how}{s.backups ? `, with ${s.backups} backup${s.backups === 1 ? "" : "s"}` : ""}</span>}
                      {s.expect && <span className="text-[11px] text-muted-foreground">Then checks that {s.expect}.</span>}
                    </li>
                  ))}
                </ol>
                {m.history.length > 0 && (
                  <div className="grid gap-1 text-xs">
                    <span className="font-medium">What Sqiril changed</span>
                    <ul className="grid gap-0.5 pl-4">{m.history.map((h, i) => <li key={i} className="list-disc text-muted-foreground">{h.text}{h.at ? ` (${ago(h.at)})` : ""}</li>)}</ul>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">To change the steps, edit <code className="rounded bg-muted px-1">maps/{m.name}.map.json</code> in the Files tab. A map you edit becomes yours, and Sqiril then only suggests changes.</p>
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}
