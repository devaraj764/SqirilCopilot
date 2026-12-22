import { useLocation } from "react-router"
// The Files page of the control panel: the list (My files and recent files from chats) and, one level down, a page that shows one file.
//   /files                      the file manager
//   /files/my/<id>              a file from My files
//   /files/chat/<chat>/<id>     a file attached in a chat, or one the Copilot made (chat is "made-files")
// A file in the chat opens here (the chat is a narrow side panel), and so does one clicked in the list.
import { ArrowLeft, Download, ExternalLink, FolderOpen, Loader2, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { FileViewer, type ConvertTo, type ViewFile } from "@/components/file-viewer"
import { ConfirmDelete, FileManager } from "@/components/file-manager"
import { PageShell } from "@/components/page-shell"
import { installAndOpen, openFileIn, ScreenAppsContext, useOpenersFor, useScreenApps } from "@/components/open-in-app"
import { navigate, segs } from "@/lib/route"

type Loaded = { ok: boolean; error?: string; name?: string; size?: number; mime?: string; data?: string; preview?: string; doc?: ViewFile["doc"] }
type Target = { kind: "my"; id: string } | { kind: "chat"; chat: string; id: string }

const targetOf = (): Target | null => {
  const s = segs()
  if (s[0] !== "files") return null
  if (s[1] === "my" && s[2]) return { kind: "my", id: s[2] }
  if (s[1] === "chat" && s[2] && s[3]) return { kind: "chat", chat: s[2], id: s[3] }
  return null
}
export const fileHref = (t: Target) => (t.kind === "my" ? `/files/my/${encodeURIComponent(t.id)}` : `/files/chat/${encodeURIComponent(t.chat)}/${encodeURIComponent(t.id)}`)

/** Load one file from the core: its bytes, and for Word, Excel and PowerPoint the text taken out of it. */
function useLoadedFile(t: Target) {
  const [file, setFile] = useState<ViewFile | null>(null)
  const [err, setErr] = useState("")
  const [again, setAgain] = useState(0) // bumped to read the file again after it was saved
  const key = fileHref(t)
  useEffect(() => {
    if (!again) setFile(null)
    setErr("")
    let live = true
    const q: Promise<Loaded> = t.kind === "my" ? window.sqiril.filesRead(t.id) : window.sqiril.chatFileRead(t.chat, t.id)
    q.then((r) => {
      if (!live) return
      if (!r.ok || !r.data) { setErr(r.error ?? "Could not open this file."); return }
      const bin = atob(r.data); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      setFile({ name: r.name ?? "file", size: r.size, mime: r.mime, bytes, preview: r.preview, doc: r.doc })
    }).catch(() => live && setErr("Could not open this file."))
    return () => { live = false }
  }, [key, again]) // eslint-disable-line react-hooks/exhaustive-deps -- `t` is a new object on every render; its address is the key
  return { file, err, setFile, reload: () => setAgain((n) => n + 1) }
}

function FilePage({ target }: { target: Target }) {
  const { file, err, setFile } = useLoadedFile(target)
  const save = async (text: string) => {
    const r = target.kind === "my" ? await window.sqiril.filesSave(target.id, text) : await window.sqiril.chatFileSave(target.chat, target.id, text)
    if (!r.ok) return r.error ?? "Could not save."
    const bytes = new TextEncoder().encode(text)
    setFile((f) => (f ? { ...f, bytes, text: undefined, size: bytes.length } : f))
  }
  // Word, Markdown or text to another format: the result is a new file (the original is kept) and it opens, ready to edit or download.
  const convert = async (to: ConvertTo) => {
    const r = await window.sqiril.filesConvert(target.kind === "my" ? { kind: "my", id: target.id } : { kind: "chat", chat: target.chat, id: target.id }, to)
    if (!r.ok || !r.chat || !r.id) return r.error ?? "Could not convert this file."
    navigate(fileHref({ kind: "chat", chat: r.chat, id: r.id }))
  }
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const ref = target.kind === "my" ? `my:${target.id}` : `chat:${target.chat}/${target.id}`
  const { open: openers, offers, reload: reloadApps } = useOpenersFor(file?.name)
  const [installing, setInstalling] = useState("")
  const [appMsg, setAppMsg] = useState("")
  const install = async (o: (typeof offers)[number]) => { setInstalling(o.id); setAppMsg(""); setAppMsg(await installAndOpen(o, ref, reloadApps)); setInstalling("") }
  const remove = async () => {
    setBusy(true)
    await window.sqiril.filesDelete([ref]).catch(() => {})
    navigate("/files")
  }
  return (
    <div className="rise flex h-full min-h-0 flex-col gap-3 px-8 py-6">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => navigate("/files")}><ArrowLeft />Files</Button>
        <span className="flex-1" />
        {appMsg && <span role="alert" className="text-xs text-destructive">{appMsg}</span>}
        {openers.map((a) => <Button key={a.id} variant="outline" size="sm" className="rounded-full" onClick={() => openFileIn(a, ref)}><ExternalLink />Open in {a.name}</Button>)}
        {!openers.length && offers.map((o) => <Button key={o.id} variant="outline" size="sm" className="rounded-full" disabled={!!installing} onClick={() => void install(o)}>{installing === o.id ? <Loader2 className="animate-spin" /> : <Download />}Install {o.name} to edit</Button>)}
        {file && <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={() => setAsking(true)}><Trash2 />Delete</Button>}
      </div>
      {asking && file && <ConfirmDelete names={[file.name]} mine={target.kind === "my" ? 1 : 0} busy={busy} onCancel={() => setAsking(false)} onConfirm={() => { void remove() }} />}
      {file ? <FileViewer file={file} className="rounded-xl border bg-card shadow-sm" onSave={save} onConvert={convert} />
        : err ? <p role="alert" className="m-auto text-sm text-destructive">{err}</p>
        : <div className="grid gap-3"><Skeleton className="h-12 w-1/2" /><Skeleton className="h-80 w-full" /></div>}
    </div>
  )
}

/** What /files shows: the list, or one file. It follows the address bar, so Back and links from the chat work. */
export function FilesRoute() {
  const [target, setTarget] = useState(targetOf)
  useEffect(() => { const f = () => setTarget(targetOf()); window.addEventListener("popstate", f); return () => window.removeEventListener("popstate", f) }, [])
  const here = useLocation().pathname
  useEffect(() => setTarget(targetOf()), [here]) // a link in the menu changes the address without a popstate
  const screenApps = useScreenApps() // the apps that can open a file: for "Open in" on the file's page and in the list
  return (
    <ScreenAppsContext.Provider value={screenApps}>
      {target ? <FilePage key={fileHref(target)} target={target} /> : (
        <PageShell icon={FolderOpen} title="Files" wide description="Every file Sqiril holds: yours, the ones attached in chats and the ones the Copilot made. Click one to open it.">
          <Card><CardContent><FileManager /></CardContent></Card>
        </PageShell>
      )}
    </ScreenAppsContext.Provider>
  )
}
