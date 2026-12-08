import { FolderOpen, Paperclip, Plus, Trash2 } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tip } from "@/components/ui/tooltip"
import type { MyFile } from "@/env"

const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

function Row({ f, onChange }: { f: MyFile; onChange: () => void }) {
  const [label, setLabel] = useState(f.label)
  const [note, setNote] = useState(f.note)
  const save = () => { if (label !== f.label || note !== f.note) void window.sqiril.filesUpdate(f.id, { label, note }).then(onChange) }
  return (
    <div className="grid gap-2 rounded-xl border bg-card p-3">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted"><Paperclip className="size-4" /></span>
        <div className="grid min-w-0 flex-1">
          <span className={`truncate text-sm font-medium ${f.missing ? "line-through opacity-60" : ""}`}>{f.name}</span>
          <span className="text-xs text-muted-foreground">{f.missing ? "The stored file is missing. Remove it and add it again." : `${size(f.size)}${f.inBrain ? " · also a Brain document" : ""}`}</span>
        </div>
        <Tip label="Show in folder"><Button variant="ghost" size="icon-sm" aria-label="Show in folder" onClick={() => window.sqiril.filesShow(f.id)}><FolderOpen /></Button></Tip>
        <Tip label="Remove"><Button variant="ghost" size="icon-sm" aria-label="Remove" onClick={() => { void window.sqiril.filesRemove(f.id).then(onChange) }}><Trash2 /></Button></Tip>
      </div>
      <div className="grid gap-2 sm:grid-cols-[12rem_1fr]">
        <Input value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} onBlur={save} aria-label="Name the Copilot sees" placeholder="Name (e.g. Resume)" />
        <Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} onBlur={save} aria-label="What it is for" placeholder="What it is for (e.g. Resume for software jobs, 2026)" />
      </div>
    </div>
  )
}

/** Your files (resume...), shown at the top of the Brain's Documents tab. */
export function MyFilesSection() {
  const [rows, setRows] = useState<MyFile[]>([])
  const [msg, setMsg] = useState("")
  const load = useCallback(() => window.sqiril.filesList().then(setRows).catch(() => {}), [])
  useEffect(() => { void load() }, [load])
  const add = async () => {
    const r = await window.sqiril.filesAdd()
    setMsg(r.errors.length ? r.errors.join(" ") : "")
    void load()
  }
  return (
    <section className="grid gap-2">
      <div className="flex items-center gap-2">
        <Paperclip className="size-4 text-muted-foreground" />
        <h2 className="flex-1 text-sm font-semibold">Your files <span className="font-normal text-muted-foreground">{rows.length}</span></h2>
        <Button variant="outline" size="sm" onClick={() => { void add() }}><Plus />Add files</Button>
      </div>
      <p className="text-xs text-muted-foreground">Your resume, ID and other files. When a page asks for an upload the Copilot picks the one that fits and asks you first; it sees the name and note only. Text files are also kept below as documents. Files are copied into Sqiril's folder; the originals stay where they are. You can also use the paperclip or drop files in the chat.</p>
      {msg && <p className="text-sm text-destructive">{msg}</p>}
      {rows.length === 0 && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No files yet. Add your resume or cover letter. A short note such as "Resume for design jobs" helps the Copilot choose.</p>}
      <div className="grid gap-2">{rows.map((f) => <Row key={f.id + f.label + f.note} f={f} onChange={load} />)}</div>
    </section>
  )
}
