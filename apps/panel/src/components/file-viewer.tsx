// One viewer for every file the control panel shows: My files, and documents in the Brain. It picks a view from the file's type:
// pictures, PDFs (Chrome's own PDF viewer), CSV/TSV as a sortable table, Markdown, JSON, and plain text or code with line numbers.
// Anything else (Excel, Word, PowerPoint...) gets a clear "no preview yet" card with a Download button, never a broken page.
import { ArrowDown, ArrowUp, Braces, Globe, Check, Copy, Download, Eye, FileImage, FileOutput, Pencil, FileQuestion, FileSpreadsheet, FileText, FileType2, Presentation, Redo2, Search, Undo2, WrapText, ZoomIn, ZoomOut } from "lucide-react"
import { createPortal } from "react-dom"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Rich } from "@/components/chat/rich"
import { HtmlFrame, ScriptsToggle } from "@/components/html-preview"
import { OfficeView, type OfficeDoc, type OfficeEditing } from "@/components/office-view"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { Tip } from "@/components/ui/tooltip"
import { isNumber, parse, sniffDelimiter, toNumber } from "@/lib/csv"
import { cn } from "@/lib/utils"

export type ViewFile = { name: string; size?: number; mime?: string; bytes?: Uint8Array; text?: string; preview?: string; doc?: OfficeDoc } // `preview`: the text taken out of a Word, Excel or PowerPoint file
export type Kind = "image" | "pdf" | "csv" | "markdown" | "html" | "json" | "text" | "none"

const TEXT_EXT = /^(txt|log|xml|ya?ml|toml|ini|cfg|conf|env|js|mjs|cjs|jsx|ts|tsx|py|rb|go|rs|java|kt|c|h|cpp|hpp|cs|php|sh|bash|zsh|sql|css|scss|lua|swift|r|tex|srt|vtt|diff|patch)$/i
const IMAGE_EXT = /^(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i
const OFFICE: Record<string, string> = { xlsx: "Excel spreadsheet", xls: "Excel spreadsheet", docx: "Word document", doc: "Word document", pptx: "PowerPoint presentation", ppt: "PowerPoint presentation", odt: "OpenDocument text", ods: "OpenDocument spreadsheet", odp: "OpenDocument presentation", pages: "Pages document", numbers: "Numbers spreadsheet", key: "Keynote presentation", zip: "zip archive", rtf: "rich text document" }
export const extOf = (name: string) => (/\.([^.\\/]+)$/.exec(name)?.[1] ?? "").toLowerCase()

export function kindOf(name: string, mime = "", fallback: Kind = "none"): Kind {
  const e = extOf(name)
  if (IMAGE_EXT.test(e) || /^image\//.test(mime)) return "image"
  if (e === "pdf" || mime === "application/pdf") return "pdf"
  if (e === "csv" || e === "tsv" || /csv|tab-separated/.test(mime)) return "csv"
  if (e === "md" || e === "markdown" || mime === "text/markdown") return "markdown"
  if (e === "html" || e === "htm" || e === "xhtml" || mime === "text/html") return "html"
  if (e === "json" || e === "jsonl" || e === "geojson" || mime === "application/json") return "json"
  if (TEXT_EXT.test(e) || /^text\//.test(mime)) return "text"
  return OFFICE[e] ? "none" : fallback
}

const KIND_LOOK: Record<Kind, { icon: typeof FileText; tint: string; label: string }> = {
  image: { icon: FileImage, tint: "bg-violet-500/15 text-violet-600 dark:text-violet-400", label: "Picture" },
  pdf: { icon: FileType2, tint: "bg-red-500/15 text-red-600 dark:text-red-400", label: "PDF" },
  csv: { icon: FileSpreadsheet, tint: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400", label: "Table" },
  markdown: { icon: FileText, tint: "bg-sky-500/15 text-sky-600 dark:text-sky-400", label: "Markdown" },
  html: { icon: Globe, tint: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400", label: "Web page" },
  json: { icon: Braces, tint: "bg-amber-500/15 text-amber-600 dark:text-amber-400", label: "JSON" },
  text: { icon: FileText, tint: "bg-slate-500/15 text-slate-600 dark:text-slate-300", label: "Text" },
  none: { icon: FileQuestion, tint: "bg-muted text-muted-foreground", label: "File" },
}
// Word, Excel and PowerPoint files have no view of their own (their text is shown), but they get their own icon and colour.
const OFFICE_LOOK = {
  doc: { icon: FileText, tint: "bg-blue-500/15 text-blue-600 dark:text-blue-400" },
  xls: { icon: FileSpreadsheet, tint: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  ppt: { icon: Presentation, tint: "bg-orange-500/15 text-orange-600 dark:text-orange-400" },
}
function lookOf(name: string, kind: Kind): { icon: typeof FileText; tint: string; label: string } {
  const e = extOf(name)
  const office = kind === "none" ? OFFICE[e] : undefined
  return office ? { ...OFFICE_LOOK[e.slice(0, 3) as keyof typeof OFFICE_LOOK], label: office } : KIND_LOOK[kind]
}
/** The small coloured tile for a file's type, for lists. */
export function FileTile({ name, mime, className }: { name: string; mime?: string; className?: string }) {
  const k = lookOf(name, kindOf(name, mime))
  return <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", k.tint, className)}><k.icon className="size-4" /></span>
}

const size = (n?: number) => (n === undefined ? "" : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`)
const decode = (b: Uint8Array) => new TextDecoder("utf-8").decode(b)
const blobOf = (f: ViewFile, type?: string) => new Blob([(f.bytes ?? new TextEncoder().encode(f.text ?? "")) as BlobPart], { type: type || f.mime || "application/octet-stream" })
export type ConvertTo = "docx" | "pdf" | "md" | "txt" | "html"
const CONVERT_TO: [ConvertTo, string][] = [["docx", "Word document"], ["pdf", "PDF"], ["md", "Markdown"], ["txt", "Plain text"], ["html", "Web page"]]
const CONVERTIBLE = /\.(docx|md|markdown|txt|html?|doc|odt|rtf|xlsx|xlsm|xls|ods|pptx|ppt|odp)$/i // what the core can turn into the formats above (Office files need LibreOffice)
const SHEETS_SLIDES = /\.(xlsx|xlsm|xls|ods|pptx|ppt|odp)$/i // these become a PDF or a web page only
function download(f: ViewFile) {
  const url = URL.createObjectURL(blobOf(f)); const a = document.createElement("a")
  a.href = url; a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/** A blob address for the bytes, released when the file changes or the view closes. */
function useBlobUrl(f: ViewFile, type: string, on: boolean) {
  const [url, setUrl] = useState("")
  useEffect(() => {
    if (!on) return
    const u = URL.createObjectURL(blobOf(f, type)); setUrl(u)
    return () => { URL.revokeObjectURL(u); setUrl("") }
  }, [f, type, on])
  return url
}

/* ---------- the views ---------- */

export function CsvView({ text, name }: { text: string; name: string }) {
  const delim = useMemo(() => sniffDelimiter(text, name), [text, name])
  const all = useMemo(() => parse(text, delim, 20001), [text, delim])
  const [header, setHeader] = useState(true)
  const [q, setQ] = useState("")
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null)
  const [shown, setShown] = useState(300)
  const cols = Math.max(0, ...all.slice(0, 200).map((r) => r.length))
  const head = header && all.length ? all[0] : null
  const body = useMemo(() => (header ? all.slice(1) : all), [all, header])
  const numeric = useMemo(() => Array.from({ length: cols }, (_, c) => {
    const vals = body.slice(0, 200).map((r) => r[c] ?? "").filter((v) => v.trim() !== "")
    return vals.length > 0 && vals.filter(isNumber).length / vals.length >= 0.8
  }), [body, cols])
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    let r = needle ? body.filter((row) => row.some((c) => c.toLowerCase().includes(needle))) : body
    if (sort) {
      const { col, dir } = sort
      r = [...r].sort((a, b) => {
        const x = a[col] ?? "", y = b[col] ?? ""
        if (numeric[col]) return (toNumber(x) - toNumber(y) || 0) * dir
        return x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" }) * dir
      })
    }
    return r
  }, [body, q, sort, numeric])
  const cut = all.length > 20000
  const flip = (c: number) => setSort((s) => (s?.col !== c ? { col: c, dir: 1 } : s.dir === 1 ? { col: c, dir: -1 } : null))
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <label className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setShown(300) }} placeholder="Find in this table" aria-label="Find in this table" className="h-8 w-full rounded-lg border bg-background pr-3 pl-8 text-xs outline-none focus:border-primary" />
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" className="accent-[var(--primary)]" checked={header} onChange={(e) => { setHeader(e.target.checked); setSort(null) }} />First row is the header</label>
        <span className="ml-auto text-xs text-muted-foreground">{rows.length.toLocaleString()}{q ? ` of ${body.length.toLocaleString()}` : ""} row{rows.length === 1 ? "" : "s"} · {cols} column{cols === 1 ? "" : "s"}{cut ? " · first 20,000 only" : ""}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-separate border-spacing-0 text-xs">
          <thead className="sticky top-0 z-10">
            <tr>
              <th className="w-10 border-b bg-muted px-2 py-2 text-right font-normal text-muted-foreground/70">#</th>
              {Array.from({ length: cols }, (_, c) => (
                <th key={c} className={cn("border-b bg-muted p-0 text-left font-semibold", numeric[c] && "text-right")}>
                  <button type="button" onClick={() => flip(c)} className={cn("flex w-full items-center gap-1 px-3 py-2 hover:bg-foreground/5", numeric[c] && "justify-end")}>
                    <span className="max-w-[16rem] truncate">{head?.[c] || `Column ${c + 1}`}</span>
                    {sort?.col === c && (sort.dir === 1 ? <ArrowUp className="size-3 shrink-0 text-primary" /> : <ArrowDown className="size-3 shrink-0 text-primary" />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map((r, i) => (
              <tr key={i} className="odd:bg-muted/30 hover:bg-primary/5">
                <td className="border-b border-border/40 px-2 py-1.5 text-right text-muted-foreground/60 tabular-nums">{i + 1}</td>
                {Array.from({ length: cols }, (_, c) => (
                  <td key={c} title={r[c]} className={cn("max-w-[22rem] truncate border-b border-border/40 px-3 py-1.5", numeric[c] && "text-right tabular-nums")}>{r[c]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">{q ? `No row has “${q}”.` : "This table has no rows."}</p>}
        {rows.length > shown && <div className="grid place-items-center p-4"><Button variant="outline" size="sm" onClick={() => setShown((n) => n + 500)}>Show 500 more ({(rows.length - shown).toLocaleString()} left)</Button></div>}
      </div>
    </div>
  )
}

/** Lines with a number gutter; `wrap` lets long lines fold. */
function Lines({ text, wrap, render }: { text: string; wrap: boolean; render?: (line: string) => React.ReactNode }) {
  const lines = useMemo(() => text.split(/\r?\n/), [text])
  const cut = lines.length > 5000
  const shown = cut ? lines.slice(0, 5000) : lines
  return (
    <div className="min-h-0 flex-1 overflow-auto bg-muted/30 py-3 font-mono text-xs leading-5">
      <div className={cn("grid min-w-full", !wrap && "w-max")}>
        {shown.map((l, i) => (
          <div key={i} className="flex hover:bg-foreground/5">
            <span className="sticky left-0 w-12 shrink-0 bg-muted/60 pr-3 text-right text-muted-foreground/60 select-none tabular-nums">{i + 1}</span>
            <span className={cn("pl-3", wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre")}>{render ? render(l) : l || " "}</span>
          </div>
        ))}
      </div>
      {cut && <p className="px-4 pt-3 text-xs text-muted-foreground">Showing the first 5,000 of {lines.length.toLocaleString()} lines. Download the file to see the rest.</p>}
    </div>
  )
}

const JSON_TOKEN = /("(?:\\.|[^"\\])*"\s*:?|\btrue\b|\bfalse\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g
function jsonLine(line: string): React.ReactNode {
  const out: React.ReactNode[] = []; let last = 0, m: RegExpExecArray | null; JSON_TOKEN.lastIndex = 0
  while ((m = JSON_TOKEN.exec(line))) {
    if (m.index > last) out.push(line.slice(last, m.index))
    const t = m[0]
    const cls = t.endsWith(":") ? "text-primary" : t.startsWith('"') ? "text-emerald-600 dark:text-emerald-400" : /^(true|false|null)$/.test(t) ? "text-violet-600 dark:text-violet-400" : "text-amber-600 dark:text-amber-400"
    out.push(<span key={m.index} className={cls}>{t}</span>); last = m.index + t.length
  }
  out.push(line.slice(last)); return out.length ? out : " "
}
const prettyJson = (text: string) => { try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text } }
function JsonView({ text, wrap }: { text: string; wrap: boolean }) {
  return <Lines text={useMemo(() => prettyJson(text), [text])} wrap={wrap} render={jsonLine} />
}

function ImageView({ f }: { f: ViewFile }) {
  const url = useBlobUrl(f, f.mime || (extOf(f.name) === "svg" ? "image/svg+xml" : `image/${extOf(f.name) || "png"}`), true)
  const [fit, setFit] = useState(true)
  const [dims, setDims] = useState("")
  return (
    <div className="relative min-h-0 flex-1 overflow-auto" style={{ backgroundImage: "conic-gradient(rgba(127,127,127,.12) 25%, transparent 0 50%, rgba(127,127,127,.12) 0 75%, transparent 0)", backgroundSize: "20px 20px" }}>
      <div className={cn("grid min-h-full place-items-center p-6", !fit && "w-max min-w-full")}>
        {url && <img src={url} alt={f.name} onLoad={(e) => setDims(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} onClick={() => setFit((v) => !v)}
          className={cn("rounded-md shadow-lg ring-1 ring-black/10", fit ? "max-h-[70vh] max-w-full cursor-zoom-in object-contain" : "max-w-none cursor-zoom-out")} />}
      </div>
      <div className="pointer-events-none sticky bottom-3 flex justify-center">
        <span className="pointer-events-auto flex items-center gap-2 rounded-full border bg-background/90 px-3 py-1 text-xs shadow-sm backdrop-blur">
          {dims && <span className="text-muted-foreground tabular-nums">{dims}</span>}
          <button type="button" onClick={() => setFit((v) => !v)} className="flex items-center gap-1 font-medium hover:text-primary">{fit ? <><ZoomIn className="size-3.5" />Actual size</> : <><ZoomOut className="size-3.5" />Fit to window</>}</button>
        </span>
      </div>
    </div>
  )
}

/** A Word file drawn as Word lays it out (fonts, alignment, headers, tables, pictures) by docx-preview; loaded only when a Word file is opened. */
function DocxFaithful({ f, onFail }: { f: ViewFile; onFail: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current
    if (!el || !f.bytes) return
    let gone = false
    void import("docx-preview").then(({ renderAsync }) => {
      if (gone) return
      el.innerHTML = ""
      return renderAsync(f.bytes!.slice().buffer, el, undefined, { className: "docx", inWrapper: true, ignoreWidth: false, breakPages: true, renderHeaders: true, renderFooters: true, renderFootnotes: true })
    }).catch(() => { if (!gone) onFail() })
    return () => { gone = true; el.innerHTML = "" }
  }, [f.bytes, onFail])
  return <div className="min-h-0 flex-1 overflow-auto bg-muted/50 py-6 [&_.docx-wrapper]:!bg-transparent [&_.docx-wrapper]:!p-0 [&_.docx-wrapper>section.docx]:!mb-6 [&_.docx-wrapper>section.docx]:shadow-md"><div ref={box} className="w-max min-w-full" /></div>
}

function PdfView({ f }: { f: ViewFile }) {
  const url = useBlobUrl(f, "application/pdf", true)
  return <div className="min-h-0 flex-1 bg-muted/40">{url ? <iframe title={f.name} src={url} className="size-full min-h-[60vh] border-0" /> : <Skeleton className="m-4 h-64" />}</div>
}

/** A View / Edit switch: the same look as the Preview / Source switch, with the active side lifted and in the theme colour. */
function ModeSwitch({ editing, onChange, disabled }: { editing: boolean; onChange: (edit: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex shrink-0 rounded-lg bg-muted p-0.5 text-xs" role="tablist" aria-label="Mode">
      {([["View", Eye, false], ["Edit", Pencil, true]] as const).map(([label, Icon, v]) => (
        <button key={label} type="button" role="tab" aria-selected={editing === v} disabled={disabled} onClick={() => editing !== v && onChange(v)}
          className={cn("inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors disabled:opacity-60", editing === v ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          <Icon className="size-3.5" />{label}
        </button>
      ))}
    </div>
  )
}
const DownloadButton = ({ onClick, size = "sm" }: { onClick: () => void; size?: "sm" | "xs" }) => <Button size={size} onClick={onClick}><Download />Download</Button>

type DocSaved = { error?: string; note?: string } | void
type Cells = Record<string, { file: string; ref: string; value: string }>
/** The edits made so far, with the earlier states of the cells so that Undo and Redo can step through them (`at` is when the last step was recorded). */
type Pending = { changes: Record<string, { find: string; replace: string }>; cells: Cells; past: Cells[]; future: Cells[]; at: number }
const NONE: Pending = { changes: {}, cells: {}, past: [], future: [], at: 0 }
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) // these have their own Ctrl+Z

function NoPreview({ f, onSaveDoc, slot }: { f: ViewFile; onSaveDoc?: (edits: OfficeEdits) => Promise<DocSaved>; slot: HTMLElement | null }) {
  const e = extOf(f.name)
  const nice = OFFICE[e]
  const [editing, setEditing] = useState(false)
  const [pending, setPending] = useState<Pending>(NONE)
  const [saving, setSaving] = useState(false)
  const [plain, setPlain] = useState(false) // the faithful Word view failed, so the simple one is shown
  const [msg, setMsg] = useState<{ error?: string; note?: string }>({})
  useEffect(() => { setEditing(false); setPending(NONE); setMsg({}) }, [f.name, f.doc])
  const count = Object.keys(pending.changes).length + Object.keys(pending.cells).length
  const edit = useMemo<OfficeEditing | undefined>(() => !editing ? undefined : {
    text: (key, find, replace) => setPending((p) => {
      const changes = { ...p.changes }
      if (replace === find) delete changes[key]; else changes[key] = { find, replace }
      return { ...p, changes }
    }),
    cell: (file, ref, value) => { // cells changed in one go (a cleared range) count as one step
      const now = Date.now()
      setPending((p) => ({ ...p, cells: { ...p.cells, [`${file}|${ref}`]: { file, ref, value } }, past: now - p.at < 80 ? p.past : [...p.past.slice(-99), p.cells], future: [], at: now }))
    },
    cells: Object.fromEntries(Object.entries(pending.cells).map(([k, v]) => [k, v.value])),
  }, [editing, pending.cells])
  const undo = useCallback(() => setPending((p) => p.past.length ? { ...p, cells: p.past[p.past.length - 1], past: p.past.slice(0, -1), future: [p.cells, ...p.future], at: 0 } : p), [])
  const redo = useCallback(() => setPending((p) => p.future.length ? { ...p, cells: p.future[0], past: [...p.past, p.cells], future: p.future.slice(1), at: 0 } : p), [])
  useEffect(() => {
    if (!editing || f.doc?.kind !== "xlsx") return
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || typing(e.target)) return
      const k = e.key.toLowerCase()
      if (k === "z" && !e.shiftKey) { e.preventDefault(); undo() } else if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); redo() }
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [editing, f.doc, undo, redo])
  const stop = () => { setEditing(false); setPending(NONE); setMsg({}) }
  const save = async () => {
    if (!onSaveDoc || !count) return
    setSaving(true); setMsg({})
    const edits: OfficeEdits = { changes: Object.values(pending.changes), cells: Object.values(pending.cells) }
    const r: DocSaved = await onSaveDoc(edits).catch((): DocSaved => ({ error: "Could not save." }))
    setSaving(false)
    if (r?.error) { setMsg({ error: r.error }); return }
    setEditing(false); setPending(NONE); setMsg({ note: r?.note })
  }
  if (f.doc) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">{f.doc.kind === "docx" && !editing && f.bytes && !plain ? "This Word document as it is laid out in the file. Switch to Edit to change the text." : null}{!(f.doc.kind === "docx" && !editing && f.bytes && !plain) && <>A reading view of this {nice ?? "file"}: {f.doc.kind === "xlsx" ? "each sheet drawn with its formats, fills, borders and merged cells; formulas show their saved values" : f.doc.kind === "pptx" ? "the text and notes of each slide" : "headings, bold text, lists and tables"}. Fonts, pictures and exact layout are not shown; download it to see them.</>}</span>
        </div>
        {msg.error && <p role="alert" className="border-b bg-destructive/10 px-4 py-1.5 text-xs text-destructive">{msg.error}</p>}
        {msg.note && <p role="status" className="border-b bg-amber-500/10 px-4 py-1.5 text-xs text-amber-700 dark:text-amber-300">{msg.note}</p>}
        {slot && onSaveDoc && createPortal(<>
        <Tip label="Switch to Edit to change this file. Your original is kept."><span><ModeSwitch editing={editing} disabled={saving} onChange={(v) => { if (v) { setEditing(true); setMsg({}) } else if (!count || window.confirm("Go back to viewing? Your changes so far will be discarded.")) stop() }} /></span></Tip>
        {editing && (
          <>
            <span className="text-foreground tabular-nums">{count ? `${count} change${count === 1 ? "" : "s"}` : f.doc.kind === "xlsx" ? "Double-click a cell" : "Click the text to change it"}</span>
            {f.doc.kind === "xlsx" && (
              <>
                <Tip label="Undo (Ctrl+Z)"><Button size="icon-xs" variant="ghost" aria-label="Undo" disabled={saving || !pending.past.length} onClick={undo}><Undo2 /></Button></Tip>
                <Tip label="Redo (Ctrl+Shift+Z)"><Button size="icon-xs" variant="ghost" aria-label="Redo" disabled={saving || !pending.future.length} onClick={redo}><Redo2 /></Button></Tip>
              </>
            )}
            <Button size="xs" variant="outline" disabled={saving || !count} onClick={() => void save()}><Check />{saving ? "Saving…" : "Save"}</Button>
          </>
        )}
        </>, slot)}
        {f.doc.kind === "docx" && !editing && f.bytes && !plain ? <DocxFaithful f={f} onFail={() => setPlain(true)} /> : <OfficeView doc={f.doc} edit={edit} />}
      </div>
    )
  }
  if (f.preview !== undefined && f.preview !== "") {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">The text of this {nice ?? "file"}. Layout, pictures and colours are not shown: download it to see them.</span>
        </div>
        <Lines text={f.preview} wrap />
      </div>
    )
  }
  return (
    <div className="grid flex-1 place-items-center p-8">
      <div className="grid max-w-sm justify-items-center gap-3 text-center">
        <FileTile name={f.name} className="size-14 rounded-2xl [&_svg]:size-7" />
        <h3 className="text-sm font-semibold">{nice ? `No preview for ${/^[aeiou]/i.test(nice) ? "an" : "a"} ${nice}` : `No preview for .${e || "this"} files`}</h3>
        <p className="text-xs text-muted-foreground">{nice ? "No text could be read from it (it may be empty or only pictures). " : ""}Download it to open it in the app you use for these files. Nothing is changed or sent anywhere.</p>
        <Button size="sm" onClick={() => download(f)}><Download />Download{f.size !== undefined ? ` (${size(f.size)})` : ""}</Button>
      </div>
    </div>
  )
}

/* ---------- the viewer ---------- */

/** The file, with a header (type, size, copy, download) and the view that suits it. `fallback` is the view for names that say nothing about their type. */
export function FileViewer({ file, fallback = "none", embedded, className, onSave, onSaveDoc, onConvert }: { file: ViewFile; fallback?: Kind; embedded?: boolean; className?: string; onSave?: (text: string) => Promise<string | void>; onSaveDoc?: (edits: OfficeEdits) => Promise<DocSaved>; onConvert?: (to: ConvertTo) => Promise<string | void> }) {
  const kind = kindOf(file.name, file.mime, fallback)
  const asText = kind === "csv" || kind === "markdown" || kind === "html" || kind === "json" || kind === "text"
  const text = useMemo(() => (asText ? file.text ?? (file.bytes ? decode(file.bytes) : "") : ""), [asText, file])
  const [wrap, setWrap] = useState(false)
  const [md, setMd] = useState(true)
  const [scripts, setScripts] = useState(false) // an HTML page's scripts: off until asked for
  const [copied, setCopied] = useState(false)
  const [draft, setDraft] = useState<string | null>(null) // the text being edited, or null when just looking
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState("")
  const [converting, setConverting] = useState(false)
  const [slot, setSlot] = useState<HTMLElement | null>(null) // where an Office file puts its View | Edit switch, up beside the name
  useEffect(() => { setDraft(null); setSaveErr(""); setScripts(false); setMd(true) }, [file.name]) // another file: leave edit mode
  const save = async () => {
    if (draft === null || !onSave) return
    setSaving(true); setSaveErr("")
    const err = await onSave(draft).catch(() => "Could not save.")
    setSaving(false)
    if (err) setSaveErr(err); else { setDraft(null); if (kind === "html") setMd(true) }
  }
  const convertTo = async (to: ConvertTo) => {
    if (!onConvert) return
    setConverting(true); setSaveErr("")
    const err = await onConvert(to).catch(() => "Could not convert this file.")
    setConverting(false)
    if (err) setSaveErr(err)
  }
  const look = lookOf(file.name, kind)
  const copy = () => { navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {}) }
  const lineCount = useMemo(() => (!asText || kind === "csv" ? 0 : (kind === "json" ? prettyJson(text) : text).split(/\n/).length), [asText, kind, text])
  const meta = [look.label, size(file.size ?? file.bytes?.length ?? (file.text ? file.text.length : undefined)), lineCount ? `${lineCount.toLocaleString()} line${lineCount === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")
  return (
    <div className={cn("flex min-h-0 flex-col overflow-hidden", embedded ? "rounded-xl border bg-card" : "flex-1", className)}>
      <div className="flex items-center gap-3 border-b px-4 py-2.5">
        <FileTile name={file.name} mime={file.mime} />
        <div className="grid min-w-0 flex-1"><span className="truncate text-sm font-medium">{file.name}</span><span className="text-xs text-muted-foreground">{meta}</span></div>
        {kind === "none" && onSaveDoc && <div ref={setSlot} className="flex items-center gap-2" />}
        {kind === "html" && md && <ScriptsToggle on={scripts} set={setScripts} />}
        {kind === "html" && (
          <div className="flex rounded-lg bg-muted p-0.5 text-xs" role="tablist" aria-label="Show">
            {[["Preview", true], ["Edit", false]].map(([l, v]) => <button key={String(l)} type="button" role="tab" aria-selected={md === v} disabled={saving} onClick={() => { setMd(v as boolean); if (!v && onSave && draft === null) { setDraft(text); setSaveErr("") } }} className={cn("rounded-md px-2.5 py-1 font-medium", md === v ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{String(l)}</button>)}
          </div>
        )}
        {kind === "markdown" && (
          <div className="flex rounded-lg bg-muted p-0.5 text-xs" role="tablist" aria-label="View">
            {[["Preview", true], ["Source", false]].map(([l, v]) => <button key={String(l)} type="button" role="tab" aria-selected={md === v} onClick={() => setMd(v as boolean)} className={cn("rounded-md px-2.5 py-1 font-medium", md === v ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{String(l)}</button>)}
          </div>
        )}
        {(kind === "text" || kind === "json" || (kind === "markdown" && !md) || (kind === "html" && !md && !onSave)) && <Tip label={wrap ? "Don't wrap lines" : "Wrap long lines"}><Button variant={wrap ? "secondary" : "ghost"} size="icon-sm" aria-label="Wrap long lines" aria-pressed={wrap} onClick={() => setWrap((w) => !w)}><WrapText /></Button></Tip>}
        {onSave && asText && kind !== "html" && <Tip label="Switch to Edit to change this file. Your original is kept."><span><ModeSwitch editing={draft !== null} disabled={saving} onChange={(v) => { if (v) { setDraft(text); setSaveErr("") } else if (draft === text || window.confirm("Go back to viewing? Your changes so far will be discarded.")) { setDraft(null); setSaveErr("") } }} /></span></Tip>}
        {draft !== null && kind === "html" && draft !== text && <Button size="xs" variant="ghost" disabled={saving} onClick={() => { if (window.confirm("Discard your changes?")) { setDraft(null); setSaveErr("") } }}>Discard</Button>}
        {draft !== null && <Button size="xs" variant="outline" disabled={saving || draft === text} onClick={() => void save()}><Check />{saving ? "Saving…" : "Save"}</Button>}
        {asText && draft === null && <Tip label={copied ? "Copied" : "Copy the text"}><Button variant="ghost" size="icon-sm" aria-label="Copy the text" onClick={copy}>{copied ? <Check /> : <Copy />}</Button></Tip>}
        {onConvert && CONVERTIBLE.test(file.name) && draft === null && (
          <DropdownMenu>
            <Tip label="Make an editable copy in another format. The original stays as it is."><DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={converting} />}><FileOutput />{converting ? "Converting…" : "Convert"}</DropdownMenuTrigger></Tip>
            <DropdownMenuContent>
              {CONVERT_TO.filter(([ext]) => !SHEETS_SLIDES.test(file.name) || ext === "pdf" || ext === "html").filter(([ext]) => !new RegExp(`\\.${ext === "md" ? "(md|markdown)" : ext}$`, "i").test(file.name)).map(([ext, label]) => <DropdownMenuItem key={ext} onClick={() => void convertTo(ext)}>{label}<span className="ml-auto pl-4 text-xs text-muted-foreground">.{ext}</span></DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <DownloadButton onClick={() => download(file)} />
      </div>
      <div className={cn("flex min-h-0 flex-1 flex-col", embedded && "max-h-[32rem]")}>
        {saveErr && <p role="alert" className="border-b bg-destructive/10 px-4 py-1.5 text-xs text-destructive">{saveErr}</p>}
        {draft !== null && !(kind === "html" && md) && <textarea value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} autoFocus aria-label={`Edit ${file.name}`} className="min-h-0 flex-1 resize-none bg-muted/30 p-4 font-mono text-xs leading-5 outline-none" />}
        {draft === null && kind === "image" && <ImageView f={file} />}
        {draft === null && kind === "pdf" && <PdfView f={file} />}
        {draft === null && kind === "csv" && <CsvView text={text} name={file.name} />}
        {draft === null && kind === "json" && <JsonView text={text} wrap={wrap} />}
        {draft === null && kind === "text" && <Lines text={text} wrap={wrap} />}
        {draft === null && kind === "markdown" && (md
          ? <div className="min-h-0 flex-1 overflow-auto px-6 py-5 text-sm"><div className="mx-auto max-w-3xl"><Rich text={text} /></div></div>
          : <Lines text={text} wrap={wrap} />)}
        {kind === "html" && md && <HtmlFrame key={`${file.name}:${scripts}`} html={draft ?? text} title={file.name} scripts={scripts} className="min-h-[60vh] flex-1" />}
        {kind === "html" && !md && draft === null && <Lines text={text} wrap={wrap} />}
        {draft === null && kind === "none" && <NoPreview f={file} onSaveDoc={onSaveDoc} slot={slot} />}
      </div>
    </div>
  )
}
