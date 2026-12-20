import { ArrowLeft, RefreshCw } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { core } from "@/lib/core"

// The screen of an app (an editor) shown inside the window. The app's web files run in a sandboxed frame: no sign-in, no network, no other pages.
// The only way out is a mailbox (postMessage) that this component answers, and it answers only the frame it made:
//
//   app -> window   { sqiril: 1, id, type: "hello" }                          the screen is ready
//   window -> app   { sqiril: 1, type: "init", opens, tools, dark }
//   app -> window   { sqiril: 1, id, type: "call", tool, args }               ask one of the app's own tools
//   window -> app   { sqiril: 1, id, ok, text, isError } | { sqiril: 1, id, ok: false, error }
//
// The core checks again that the tool is one this app listed and has switched on, so nothing here widens what the app may do.

type Opened = { ok: boolean; error?: string; url: string; name: string; opens: string[]; tools: string[] }
type Reply = { ok: boolean; error?: string; text?: string; isError?: boolean }
const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>

export function AppScreen({ id, name, back }: { id: string; name: string; back: () => void }) {
  const [o, setO] = useState<Opened | null>(null)
  const [err, setErr] = useState("")
  const frame = useRef<HTMLIFrameElement>(null)

  const open = useCallback(() => {
    setO(null); setErr("")
    rpc<Opened>("apps:screen", id).then((r) => (r.ok ? setO(r) : setErr(r.error || "Could not open it."))).catch((e) => setErr(String(e?.message || e)))
  }, [id])
  useEffect(open, [open])

  useEffect(() => {
    if (!o) return
    const onMessage = (e: MessageEvent) => {
      const win = frame.current?.contentWindow
      const m = e.data
      if (!win || e.source !== win || !m || typeof m !== "object" || m.sqiril !== 1) return // only the frame this window made
      const reply = (x: object) => win.postMessage({ sqiril: 1, ...x }, "*") // the frame has no origin of its own, so "*"; it is checked above who is asking
      if (m.type === "hello") { reply({ type: "init", opens: o.opens, tools: o.tools, dark: document.documentElement.classList.contains("dark") }); return }
      if (m.type === "call" && (typeof m.id === "number" || typeof m.id === "string") && typeof m.tool === "string") {
        rpc<Reply>("apps:screen-call", id, m.tool, m.args && typeof m.args === "object" ? m.args : {})
          .then((r) => reply(r.ok ? { id: m.id, ok: true, text: r.text ?? "", isError: !!r.isError } : { id: m.id, ok: false, error: r.error || "The app did not answer." }))
          .catch((x) => reply({ id: m.id, ok: false, error: String(x?.message || x) }))
      }
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [o, id])

  return (
    <div className="flex h-[calc(100dvh-7rem)] min-h-96 flex-col gap-3 px-6 py-4">
      <div className="flex items-center gap-3">
        <button type="button" onClick={back} className="flex items-center gap-1.5 text-sm text-primary hover:underline"><ArrowLeft className="size-4" />Apps</button>
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{name}</h1>
        <Button variant="ghost" size="sm" onClick={open} className="rounded-full" aria-label={`Reload ${name}`}><RefreshCw className="size-3.5" />Reload</Button>
      </div>
      {err && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
      {!o && !err && <p className="text-sm text-muted-foreground">Opening {name}…</p>}
      {o && <iframe ref={frame} key={o.url} title={name} src={o.url} sandbox="allow-scripts" className="min-h-0 w-full flex-1 rounded-xl border bg-background" />}
    </div>
  )
}
