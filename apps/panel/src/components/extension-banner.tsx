import { Puzzle, FolderOpen, X } from "lucide-react"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { core } from "@/lib/core"

/** A loaded (unpacked) Chrome extension never updates by itself: say so when the one in Chrome is older than the one this app ships. */
export function ExtensionBanner() {
  const [v, setV] = useState(core.extVersion)
  const [later, setLater] = useState("")
  useEffect(() => core.on(() => setV(core.extVersion)), [])
  if (!v || v.state === "ok" || later === `${v.state}:${v.bundled}`) return null
  const newer = v.state === "newer"
  const show = () => { void core.rpc("service:showExtension", [], true).catch(() => {}) }
  return (
    <div className="sticky top-0 z-20 bg-background"><div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
      <Puzzle className="size-4 shrink-0 text-amber-600" />
      <span className="min-w-0 flex-1">
        {newer
          ? <><b>The Chrome extension is newer than this app.</b> Update Sqiril Copilot.</>
          : <><b>{v.state === "incompatible" ? "The Chrome extension must be reloaded" : "A newer Chrome extension is ready"}</b>{v.loaded ? ` (Chrome has ${v.loaded}, the app has ${v.bundled})` : ""}. Open <code className="rounded bg-background/70 px-1.5 py-0.5 font-mono">chrome://extensions</code> and press the reload arrow on Sqiril Copilot, then reload your open tabs.</>}
      </span>
      {!newer && <Button variant="outline" size="sm" className="h-7" onClick={show}><FolderOpen />Show the folder</Button>}
      <button type="button" onClick={() => setLater(`${v.state}:${v.bundled}`)} aria-label="Hide for now" title="Later" className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-background/70 hover:text-foreground"><X className="size-3.5" /></button>
    </div></div>
  )
}
