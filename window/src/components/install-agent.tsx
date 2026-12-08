import { Download, ExternalLink, LoaderCircle } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import type { Provider } from "@/env"

/** Installs a coding agent that was not found (or opens its download page), then asks the page to look again. */
export function InstallAgent({ id, title, opensPage, onDone }: { id: Provider; title: string; opensPage?: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState<{ ok: boolean; error?: string; hint?: string; output: string; opened?: string } | null>(null)
  const go = async (e: React.MouseEvent) => {
    e.stopPropagation()
    setBusy(true); setRes(null)
    const r: NonNullable<typeof res> = await window.sqiril.installAgent(id).catch((err) => ({ ok: false, output: "", error: String(err) }))
    setBusy(false); setRes(r)
    if (r.ok && !r.opened) onDone()
  }
  return (
    <span className="grid gap-1.5">
      <span className="flex items-center gap-2">
        <Button size="sm" disabled={busy} onClick={go}>
          {busy ? <LoaderCircle className="animate-spin" /> : opensPage ? <ExternalLink /> : <Download />}
          {busy ? "Installing…" : opensPage ? `Open the ${title} download page` : `Install ${title}`}
        </Button>
        {busy && <span className="text-xs text-muted-foreground">This can take a minute.</span>}
        {res?.ok && res.opened && <span className="text-xs text-muted-foreground">Install it from the page, then press Check again.</span>}
        {res?.ok && !res.opened && <span className="text-xs text-emerald-600 dark:text-emerald-400">Installed. Open it once in a terminal to sign in.</span>}
      </span>
      {res && !res.ok && (
        <span className="grid gap-1 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs">
          <span className="font-medium text-destructive">{res.error || "The install did not finish."}</span>
          {res.hint && <span>{res.hint}</span>}
          {res.output && <code className="max-h-24 overflow-auto whitespace-pre-wrap rounded bg-muted p-1.5 font-mono text-[11px]">{res.output}</code>}
        </span>
      )}
    </span>
  )
}
