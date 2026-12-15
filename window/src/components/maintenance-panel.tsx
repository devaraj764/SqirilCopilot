import { ArrowUpCircle, Check, Copy, Download, RefreshCw, Upload } from "lucide-react"
import { useEffect, useState } from "react"

import { ProblemReports } from "@/components/problem-reports"
import { Button } from "@/components/ui/button"
import type { UpdateState } from "@/env"

function Updates() {
  const [u, setU] = useState<UpdateState | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => { window.sqiril.updateGet().then((s) => { setU(s); if (s && !s.checked) check() }).catch(() => {}) }, [])
  const check = async () => { setBusy(true); try { setU(await window.sqiril.updateCheck()) } catch { /* shown as not checked */ } setBusy(false) }
  const line = !u ? "" : u.status === "available" ? `Version ${u.latest?.version} is available (you have ${u.current}).`
    : u.status === "none" ? `You have the latest version (${u.current}).` : u.status === "error" ? `Could not check: ${u.error}` : `You have ${u.current}.`
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <ArrowUpCircle className="size-4 text-muted-foreground" />
        <span className="grid flex-1 gap-0.5"><span className="font-medium">Updates</span><span className="text-xs text-muted-foreground">{busy ? "Checking for updates…" : line}</span></span>
        <Button variant="outline" size="sm" disabled={busy} onClick={check}><RefreshCw />Check now</Button>
      </div>
      {u?.status === "available" && (
        <div className="grid gap-1.5 rounded-lg border p-3 text-xs">
          <span>Open a terminal and run this. It updates Sqiril Copilot and restarts it. Then reload the extension in <code>chrome://extensions</code>:</span>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded bg-muted px-2 py-1.5 font-mono">{u.command}</code>
            <Button variant="ghost" size="sm" onClick={() => { void navigator.clipboard.writeText(u.command ?? ""); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>{copied ? <Check /> : <Copy />}{copied ? "Copied" : "Copy"}</Button>
          </div>
        </div>
      )}
    </div>
  )
}

function MoveData() {
  const [msg, setMsg] = useState("")
  const exp = async () => { const r = await window.sqiril.dataExport(); setMsg(r.ok ? `Saved ${r.knowledge ?? 0} Brain items to your downloads (sqiril-export.json).` : r.error ?? "") }
  const imp = async () => { const r = await window.sqiril.dataImport(); setMsg(r.ok ? `Imported ${r.knowledge ?? 0} Brain items.` : r.error ?? "") }
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="grid flex-1 gap-0.5"><span className="font-medium">Move your data</span><span className="text-xs text-muted-foreground">Save the Brain (saved pages, notes, memory) to one file, or load one from another computer. Passwords and sign-ins are never included.</span></span>
        <Button variant="outline" size="sm" onClick={exp}><Download />Export</Button>
        <Button variant="outline" size="sm" onClick={imp}><Upload />Import</Button>
      </div>
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
    </div>
  )
}

/** Updates and data page. */
export function MaintenancePanel() {
  return (
    <div className="grid max-w-2xl gap-6">
      <Updates />
      <MoveData />
      <ProblemReports />
    </div>
  )
}
