// The Files page of the control panel: the list (My files and recent files from chats) and, one level down, a page that shows one file.
//   /files                      the file manager
//   /files/my/<id>              a file from My files
//   /files/chat/<chat>/<id>     a file attached in a chat, or one the Copilot made (chat is "made-files")
// A file in the chat opens here (the chat is a narrow side panel), and so does one clicked in the list.
import { ArrowLeft, ExternalLink, FolderOpen, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { FileViewer, type ConvertTo, type ViewFile } from "@/components/file-viewer"
import { ConfirmDelete, FileManager } from "@/components/file-manager"
import { PageShell } from "@/components/page-shell"
import { appWindowUrl, openAppWindow } from "@/lib/app-window"
import { core } from "@/lib/core"
import { navigate, segs } from "@/lib/route"

type Loaded = { ok: boolean; error?: string; name?: string; size?: number; mime?: string; data?: string; preview?: string; doc?: ViewFile["doc"] }
type Target = { kind: "my"; id: string } | { kind: "chat"; chat: string; id: string }
type Opener = { id: string; name: string }

/** The installed apps, switched on, that open this kind of file (an editor with a screen), for the "Open in" buttons. */
function useOpeners(name: string | undefined) {
  const [list, setList] = useState<Opener[]>([])
  useEffect(() => {
    const ext = /\.[^./\\]+$/.exec(name ?? "")?.[0].toLowerCase()
    if (!ext) { setList([]); return }
    let live = true
    type Row = { id: string; name: string; on: boolean; error?: string; withdrawn?: string; screen?: { opens: string[] } | null }
    ;(core.rpc("apps:list", [], true) as Promise<Row[]>)
      .then((rows) => live && setList(rows.filter((a) => a.on && !a.error && !a.withdrawn && a.screen?.opens.includes(ext)).map((a) => ({ id: a.id, name: a.name }))))
      .catch(() => live && setList([]))
    return () => { live = false }
  }, [name])
  return list
}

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
  const { file, err, setFile, reload } = useLoadedFile(target)
  const save = async (text: string) => {
    const r = target.kind === "my" ? await window.sqiril.filesSave(target.id, text) : await window.sqiril.chatFileSave(target.chat, target.id, text)
    if (!r.ok) return r.error ?? "Could not save."
    const bytes = new TextEncoder().encode(text)
    setFile((f) => (f ? { ...f, bytes, text: undefined, size: bytes.length } : f))
  }
  // Word, Excel and PowerPoint: save the changes into the stored copy, then read the file again so the view shows what is now in it.
  const saveDoc = async (edits: OfficeEdits) => {
    const r = target.kind === "my" ? await window.sqiril.filesSaveOffice(target.id, edits) : await window.sqiril.chatFileSaveOffice(target.chat, target.id, edits)
    if (!r.ok) return { error: r.error ?? "Could not save." }
    reload()
    const n = r.missing?.length ?? 0
    return n ? { note: `Saved, but ${n} change${n === 1 ? " was" : "s were"} not found in the file and left out${r.missing && r.missing.length <= 3 ? `: ${r.missing.join(", ")}` : ""}.` } : {}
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
  const openers = useOpeners(file?.name)
  // The app's own window, with this file open in it; where a window cannot be made (a blocked pop-up) it takes this one over, and Back comes here.
  const openIn = (a: Opener) => { if (!openAppWindow(a.id, ref)) window.location.assign(appWindowUrl(a.id, ref)) }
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
        {openers.map((a) => <Button key={a.id} variant="outline" size="sm" className="rounded-full" onClick={() => openIn(a)}><ExternalLink />Open in {a.name}</Button>)}
        {file && <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={() => setAsking(true)}><Trash2 />Delete</Button>}
      </div>
      {asking && file && <ConfirmDelete names={[file.name]} mine={target.kind === "my" ? 1 : 0} busy={busy} onCancel={() => setAsking(false)} onConfirm={() => { void remove() }} />}
      {file ? <FileViewer file={file} className="rounded-xl border bg-card shadow-sm" onSave={save} onSaveDoc={saveDoc} onConvert={convert} />
        : err ? <p role="alert" className="m-auto text-sm text-destructive">{err}</p>
        : <div className="grid gap-3"><Skeleton className="h-12 w-1/2" /><Skeleton className="h-80 w-full" /></div>}
    </div>
  )
}

/** What /files shows: the list, or one file. It follows the address bar, so Back and links from the chat work. */
export function FilesRoute() {
  const [target, setTarget] = useState(targetOf)
  useEffect(() => { const f = () => setTarget(targetOf()); window.addEventListener("popstate", f); return () => window.removeEventListener("popstate", f) }, [])
  if (target) return <FilePage key={fileHref(target)} target={target} />
  return (
    <PageShell icon={FolderOpen} title="Files" wide description="Every file Sqiril holds: yours, the ones attached in chats and the ones the Copilot made. Click one to open it.">
      <Card><CardContent><FileManager /></CardContent></Card>
    </PageShell>
  )
}
