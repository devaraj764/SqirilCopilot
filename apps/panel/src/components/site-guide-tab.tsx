import { Check, FilePlus, Save, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { core } from "@/lib/core"
import type { GuideChecks, SitePack } from "@/env"

type Flash = (m: string, bad?: boolean) => void
const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>
const GUIDE_MAX = 8000

/**
 * The site's GUIDE.md: how this site works and how to do each task on it (its operations). Sqiril reads the guide before it acts, and
 * picks the operation that fits what you asked. It is plain markdown; the checks below say what the format needs.
 */
export function Guide({ x, flash }: { x: SitePack; flash: Flash }) {
  const [text, setText] = useState(x.guide)
  const [saved, setSaved] = useState(x.guide)
  const [checks, setChecks] = useState<GuideChecks>({ errors: x.guideChecks.errors, warnings: x.guideChecks.warnings, operations: x.operations })
  const [busy, setBusy] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const dirty = text !== saved

  // A new version from the core (a task taught Sqiril something, or the file was edited elsewhere) replaces the text only when nothing is being edited.
  useEffect(() => { if (!dirty && x.guide !== saved) { setText(x.guide); setSaved(x.guide) } }, [x.guide]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void rpc<GuideChecks>("packs:guideCheck", text, x.host).then(setChecks).catch(() => {}) }, 300)
    return () => clearTimeout(timer.current)
  }, [text, x.host])

  const save = async () => {
    setBusy(true)
    const r = await window.sqiril.packsFileSave(x.path, "GUIDE.md", text)
    setBusy(false)
    if (r.ok) { setSaved(text); flash(`Saved the guide. Sqiril reads it from the next task.${r.mapNote ? ` It ${r.mapNote}.` : ""}`) } else flash(r.error || "Could not save the guide.", true)
  }
  const insertTemplate = async () => {
    if (text.trim() && !window.confirm("Replace what is in the editor with the template? Nothing is saved until you press Save.")) return
    setText(await rpc<string>("packs:guideTemplate", x.host, x.name))
  }
  const ops = checks.operations ?? []
  const accept = async (id: string) => {
    const r = await rpc<{ ok: boolean; error?: string; name?: string; map?: string }>("packs:proposalAccept", x.path, id)
    if (r.ok) flash(`Added "${r.name}" to the guide${r.map && !r.map.startsWith("kept") && !r.map.startsWith("the map could") ? `, with the map ${r.map}. It is checked the first time it runs.` : r.map ? `. ${r.map[0].toUpperCase()}${r.map.slice(1)}.` : "."}`); else flash(r.error || "Could not add it.", true)
  }
  const dismiss = async (id: string) => {
    const r = await rpc<{ ok: boolean; error?: string }>("packs:proposalDismiss", x.path, id)
    if (!r.ok) flash(r.error || "Could not dismiss it.", true)
  }

  return (
    <section className="grid gap-4 text-sm">
      {x.proposals.length > 0 && (
        <div className="grid gap-2">
          <p className="text-xs font-medium">Suggested from your tasks ({x.proposals.length})</p>
          <p className="-mt-1 text-xs text-muted-foreground">Sqiril noticed you finished these and wrote them down so it can follow them next time. Nothing is added until you say so. Read the steps: they come from what happened on the page, so check them before you add one.</p>
          {x.proposals.map((p) => (
            <div key={p.id} className="grid gap-1.5 rounded-lg border border-dashed p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex-1 text-sm font-medium">{p.name}</span>
                <Button size="sm" disabled={dirty} title={dirty ? "Save or discard your edits to the guide first" : "Add this operation to the guide"} onClick={() => void accept(p.id)}><Check />Add to guide</Button>
                <Button variant="ghost" size="sm" title="Dismiss: Sqiril will not suggest this one again" onClick={() => void dismiss(p.id)}><X />Dismiss</Button>
              </div>
              <span className="text-muted-foreground">{p.description}</span>
              <ol className="ml-4 grid list-decimal gap-0.5">{p.steps.map((st, i) => <li key={i}>{st}</li>)}</ol>
              {p.map && <span className="rounded-md bg-emerald-500/10 px-2 py-1 text-emerald-700 dark:text-emerald-400">A map was saved with it: {p.map.steps} step{p.map.steps === 1 ? "" : "s"} that Sqiril can do by itself, without asking the AI at each one{p.map.risky ? `, and it asks you before ${p.map.risky === 1 ? "the step that" : "the " + p.map.risky + " steps that"} could send, buy or delete` : ""}. It is made from what Sqiril did just now and checked the first time it runs.</span>}
              {!p.map && p.mapWhy && <span className="text-muted-foreground">No map with this one: {p.mapWhy}. Adding it to the guide writes one from its steps where it can.</span>}
              <span className="text-muted-foreground">{[p.inputs.length ? `Asks for ${p.inputs.join(", ")}` : "", p.doneWhen ? `Done when: ${p.doneWhen.replace(/\.$/, "")}` : "", p.askFirst ? `Asks first: ${p.askFirst.replace(/\.$/, "")}` : ""].filter(Boolean).join(" · ")}</span>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-1">
        <p className="text-xs font-medium">Operations Sqiril can follow here ({ops.length})</p>
        {ops.length ? (
          <ul className="grid gap-1">{ops.map((o) => (
            <li key={o.id} className="grid gap-0.5 rounded-md border px-3 py-1.5 text-xs">
              <span className="font-medium">{o.name}</span>
              <span className="text-muted-foreground">{o.description || "No “Use when” line yet: add one so Sqiril can tell when it fits."}</span>
              <span className="text-muted-foreground">{o.steps} step{o.steps === 1 ? "" : "s"}{o.inputs.length ? ` · asks for ${o.inputs.join(", ")}` : ""}</span>
            </li>
          ))}</ul>
        ) : <p className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground">None yet. An operation is one task on this site written as steps (for example “Reorder the last order”). Sqiril picks the one that fits what you ask, reads its steps, and checks each against the page. Add one below, or let a coding agent add it with <code>guide_save</code>.</p>}
      </div>

      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex-1 text-xs font-medium">GUIDE.md <span className="font-normal text-muted-foreground">· {text.length.toLocaleString()} of {GUIDE_MAX.toLocaleString()} characters</span></p>
          <Button variant="outline" size="sm" onClick={() => void insertTemplate()}><FilePlus />Insert template</Button>
          <Button size="sm" disabled={!dirty || busy || checks.errors.length > 0} onClick={() => void save()}><Save />Save</Button>
        </div>
        <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} rows={22} aria-label="GUIDE.md" className="w-full rounded-md border bg-background p-3 font-mono text-xs leading-relaxed" placeholder={"# My site\n\nWhat the site is for, in a few lines.\n\n## Operations\n\n### Do a thing\n- **Use when:** the request this fits\n- **Steps:**\n  1. Click \"Start\"\n- **Done when:** what the page shows\n- **Ask first:** nothing\n\n(Press Insert template for the whole format.)"} />
        {checks.errors.length > 0 && (
          <div className="grid gap-1 rounded-md border border-destructive/40 p-3" role="alert"><p className="text-xs font-medium text-destructive">Fix these before saving:</p>{checks.errors.map((m) => <p key={m} className="text-xs text-destructive">{m}</p>)}</div>
        )}
        {checks.warnings.length > 0 && (
          <div className="grid gap-1 rounded-md border p-3"><p className="text-xs font-medium">Worth a look:</p>{checks.warnings.map((m) => <p key={m} className="text-xs text-muted-foreground">{m}</p>)}</div>
        )}
        <p className="text-xs text-muted-foreground">Never write a password, token or card number here: Sqiril refuses to save a guide that has one, and asks you when a page needs one. The format is described in <code>docs/site-guide.md</code>. What Sqiril learns by itself (tips) is kept in its own list on the Overview tab, not in this file.</p>
      </div>
    </section>
  )
}
