import { ArrowLeft, RefreshCw } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { appWindowUrl } from "@/lib/app-window"
import { core } from "@/lib/core"
import { cn } from "@/lib/utils"

// The screen of an app (an editor) shown inside the window. The app's web files run in a sandboxed frame: no sign-in, no network, no other pages.
// The only way out is a mailbox (postMessage) that this component answers, and it answers only the frame it made:
//
//   app -> window   { sqiril: 1, id, type: "hello" }                          the screen is ready
//   window -> app   { sqiril: 1, type: "init", opens, tools, dark, file? }  file: { path, name } when the window was asked to open one file of the Files page
//   app -> window   { sqiril: 1, id, type: "call", tool, args }               ask one of the app's own tools
//   app -> window   { sqiril: 1, type: "location", file }                      the screen opened a file (its full path) or went back to its list (null): a window of its own
//                                                                              puts that in its address (/open/<id>?file=at:<path>), so a reload comes back to the same file
//   window -> app   { sqiril: 1, id, ok, text, isError } | { sqiril: 1, id, ok: false, error }
//
// The core checks again that the tool is one this app listed and has switched on, so nothing here widens what the app may do.

type Opened = { ok: boolean; error?: string; url: string; name: string; opens: string[]; tools: string[]; file?: { path: string; name: string } }
type Reply = { ok: boolean; error?: string; text?: string; isError?: boolean }
const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>

/** `file`: a ref of the Files page to open in the app. `standalone`: the page is the whole window (no padding around it). `back`: shown when there is a page to go back to. */
export function AppScreen({ id, name, back, file, standalone, onOpened }: { id: string; name?: string; back?: () => void; file?: string; standalone?: boolean; onOpened?: (o: { name: string; file?: { path: string; name: string } }) => void }) {
  const [o, setO] = useState<Opened | null>(null)
  const [err, setErr] = useState("")
  const frame = useRef<HTMLIFrameElement>(null)

  const open = useCallback(() => {
    setO(null); setErr("")
    rpc<Opened>("apps:screen", id, file).then((r) => { if (r.ok) { setO(r); onOpened?.({ name: r.name, file: r.file }) } else setErr(r.error || "Could not open it.") }).catch((e) => setErr(String(e?.message || e)))
  }, [id, file]) // eslint-disable-line react-hooks/exhaustive-deps -- onOpened is only a listener: a new one must not reload the app
  useEffect(open, [open])
  const shown = o?.name ?? name ?? "App"
  useEffect(() => { if (standalone) document.title = o ? (o.file ? `${o.file.name} · ${o.name}` : o.name) : shown }, [standalone, o, shown])

  useEffect(() => {
    if (!o) return
    const onMessage = (e: MessageEvent) => {
      const win = frame.current?.contentWindow
      const m = e.data
      if (!win || e.source !== win || !m || typeof m !== "object" || m.sqiril !== 1) return // only the frame this window made
      const reply = (x: object) => win.postMessage({ sqiril: 1, ...x }, "*") // the frame has no origin of its own, so "*"; it is checked above who is asking
      if (m.type === "hello") { reply({ type: "init", opens: o.opens, tools: o.tools, dark: document.documentElement.classList.contains("dark"), ...(o.file ? { file: o.file } : {}) }); return }
      if (m.type === "location") { // the address follows the file the screen shows; replaced in place, so Back does not step through every file
        if (standalone && (m.file === null || (typeof m.file === "string" && m.file.length > 0 && m.file.length < 4096))) history.replaceState(null, "", m.file ? appWindowUrl(id, `at:${m.file}`) : appWindowUrl(id))
        return
      }
      if (m.type === "call" && (typeof m.id === "number" || typeof m.id === "string") && typeof m.tool === "string") {
        rpc<Reply>("apps:screen-call", id, m.tool, m.args && typeof m.args === "object" ? m.args : {})
          .then((r) => reply(r.ok ? { id: m.id, ok: true, text: r.text ?? "", isError: !!r.isError } : { id: m.id, ok: false, error: r.error || "The app did not answer." }))
          .catch((x) => reply({ id: m.id, ok: false, error: String(x?.message || x) }))
      }
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [o, id, standalone])

  return (
    <div className={standalone ? "flex h-dvh flex-col" : "flex h-[calc(100dvh-7rem)] min-h-96 flex-col gap-3 px-6 py-4"}>
      {/* In a window of its own the app has the whole window: it has its own bar, so this one shows only while it loads or when something went wrong. */}
      {!(standalone && o) && <div className={cn("flex items-center gap-3", standalone && "p-3")}>
        {back && <button type="button" onClick={back} className="flex items-center gap-1.5 text-sm text-primary hover:underline"><ArrowLeft className="size-4" />Apps</button>}
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{shown}{o?.file && <span className="font-normal text-muted-foreground"> · {o.file.name}</span>}</h1>
        <Button variant="ghost" size="sm" onClick={open} className="rounded-full" aria-label={`Reload ${shown}`}><RefreshCw className="size-3.5" />Reload</Button>
      </div>}
      {err && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
      {!o && !err && <p className={cn("text-sm text-muted-foreground", standalone && "px-3")}>Opening {shown}…</p>}
      {o && <iframe ref={frame} key={o.url} title={shown} src={o.url} sandbox="allow-scripts" className={cn("min-h-0 w-full flex-1 bg-background", standalone ? "border-0" : "rounded-xl border")} />}
    </div>
  )
}
