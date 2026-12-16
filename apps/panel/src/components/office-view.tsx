// The reading view for Word, Excel and PowerPoint files: a white page for Word (headings, bold, lists, tables), the sheets of a workbook as
// tables, and slides as cards. It shows the content, not the exact layout: fonts, pictures and columns are left out (Download has the real file).
import { useState } from "react"
import { CsvView } from "@/components/file-viewer"
import { SheetGrid, type CellStyle, type Grid } from "@/components/sheet-grid"
import { cn } from "@/lib/utils"

/** What the viewer needs while someone is editing a Word, Excel or PowerPoint file: where to report each change, and the cells already changed. */
export type OfficeEditing = {
  text: (key: string, find: string, replace: string) => void
  cell: (file: string, ref: string, value: string) => void
  cells: Record<string, string> // "sheet file|B2" -> the value typed so far
}
/** Text with tabs or line breaks in it cannot be matched back to the file safely, so those stay read-only. */
const safe = (t: string) => t !== "" && !/[\t\n]/.test(t)
function Editable({ id, text, edit, className, children }: { id: string; text: string; edit?: OfficeEditing; className?: string; children: React.ReactNode }) {
  if (!edit || !safe(text)) return <span className={className}>{children}</span>
  return (
    <span contentEditable suppressContentEditableWarning spellCheck role="textbox" aria-label="Edit this text" tabIndex={0}
      onInput={(e) => edit.text(id, text, e.currentTarget.innerText.replace(/\n+$/, ""))}
      className={cn("rounded-sm outline-none ring-1 ring-transparent hover:ring-[var(--primary)]/40 focus:bg-[var(--primary)]/5 focus:ring-[var(--primary)]", className)}>{children}</span>
  )
}

type Run = { text: string; b?: boolean; i?: boolean; u?: boolean }
type Block = { t: "h"; l: number; runs: Run[]; al?: string } | { t: "p"; runs: Run[]; list?: boolean; lvl?: number; al?: string } | { t: "gap" } | { t: "table"; rows: string[][] }
export type OfficeDoc =
  | { kind: "docx"; blocks: Block[] }
  | { kind: "xlsx"; styles: CellStyle[]; sheets: Grid[] }
  | { kind: "pptx"; slides: { title: string; lines: { text: string; lvl: number }[]; notes?: string }[] }

const Runs = ({ runs }: { runs: Run[] }) => <>{runs.map((r, i) => <span key={i} className={cn("whitespace-pre-wrap", r.b && "font-semibold", r.i && "italic", r.u && "underline")}>{r.text}</span>)}</>

function Page({ blocks, edit }: { blocks: Block[]; edit?: OfficeEditing }) {
  return (
    <div className="min-h-0 flex-1 overflow-auto bg-muted/50 px-4 py-8">
      <article className="mx-auto max-w-[820px] rounded-sm bg-white px-10 py-12 text-[13.5px] leading-relaxed text-neutral-900 shadow-md ring-1 ring-black/5 sm:px-16">
        {blocks.map((b, i) => {
          if (b.t === "gap") return <div key={i} className="h-3" />
          if (b.t === "h") return <p key={i} className={cn("mt-3 mb-1 font-bold tracking-tight", b.al === "center" && "text-center", b.al === "right" && "text-right", b.l === 1 ? "text-2xl" : b.l === 2 ? "text-lg" : "text-[15px]")}><Editable id={`b${i}`} text={b.runs.map((x) => x.text).join("")} edit={edit}><Runs runs={b.runs} /></Editable></p>
          if (b.t === "table") return (
            <div key={i} className="my-3 overflow-x-auto"><table className="w-full border-collapse text-[13px]"><tbody>
              {b.rows.map((r, y) => <tr key={y}>{r.map((c, x) => <td key={x} className="border border-neutral-300 px-2 py-1 align-top whitespace-pre-wrap"><Editable id={`t${i}.${y}.${x}`} text={c} edit={edit}>{c}</Editable></td>)}</tr>)}
            </tbody></table></div>
          )
          return (
            <p key={i} className={cn("my-0.5", b.al === "center" && "text-center", b.al === "right" && "text-right", b.list && "flex gap-2")} style={b.list ? { paddingLeft: `${(b.lvl ?? 0) * 1.25 + 0.5}rem` } : undefined}>
              {b.list && <span aria-hidden className="shrink-0">•</span>}<span className="min-w-0"><Editable id={`b${i}`} text={b.runs.map((x) => x.text).join("")} edit={edit}><Runs runs={b.runs} /></Editable></span>
            </p>
          )
        })}
      </article>
    </div>
  )
}

function Sheets({ sheets, styles, edit }: { sheets: Grid[]; styles: CellStyle[]; edit?: OfficeEditing }) {
  const [at, setAt] = useState(0)
  const [table, setTable] = useState(false)
  const s = sheets[Math.min(at, sheets.length - 1)]
  const drawn = !!s.rows // a plain-text fallback has no cells to draw
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {drawn && !table ? <SheetGrid key={at} sheet={s} styles={styles} edit={edit} all={sheets} /> : <CsvView key={`${at}t`} text={s.csv} name={`${s.name}.csv`} />}
      <div className="flex items-center gap-2 border-t bg-muted/40 px-3 py-1.5">
        <div role="tablist" aria-label="Sheets" className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {sheets.map((x, i) => <button key={x.name + i} type="button" role="tab" aria-selected={i === at} onClick={() => setAt(i)}
            className={cn("rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap", i === at ? "bg-background shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>{x.name}</button>)}
        </div>
        {drawn && (
          <div className="flex shrink-0 rounded-md border bg-background p-0.5 text-xs">
            {[["Sheet", false], ["Table", true]].map(([label, on]) => <button key={String(label)} type="button" onClick={() => setTable(on as boolean)} className={cn("rounded px-2.5 py-0.5", table === on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>{label as string}</button>)}
          </div>
        )}
      </div>
    </div>
  )
}

function Slides({ slides, edit }: { slides: { title: string; lines: { text: string; lvl: number }[]; notes?: string }[]; edit?: OfficeEditing }) {
  return (
    <div className="min-h-0 flex-1 overflow-auto bg-muted/50 p-6">
      <div className="mx-auto grid max-w-3xl gap-6">
        {slides.map((s, i) => (
          <figure key={i} className="grid gap-2">
            <div className="relative aspect-video overflow-auto rounded-lg bg-white p-8 text-neutral-900 shadow-md ring-1 ring-black/5">
              <span className="absolute top-3 right-4 text-[11px] text-neutral-400">{i + 1}</span>
              {s.title && <h3 className="mb-3 text-xl font-bold tracking-tight"><Editable id={`s${i}.title`} text={s.title} edit={edit}>{s.title}</Editable></h3>}
              <ul className="grid gap-1 text-[13px]">{s.lines.map((l, j) => <li key={j} className="flex gap-2" style={{ paddingLeft: `${l.lvl * 1.25}rem` }}><span aria-hidden>•</span><span><Editable id={`s${i}.${j}`} text={l.text} edit={edit}>{l.text}</Editable></span></li>)}</ul>
            </div>
            {s.notes && <figcaption className="px-1 text-xs whitespace-pre-wrap text-muted-foreground"><span className="font-medium">Notes:</span> {s.notes}</figcaption>}
          </figure>
        ))}
      </div>
    </div>
  )
}

export function OfficeView({ doc, edit }: { doc: OfficeDoc; edit?: OfficeEditing }) {
  return doc.kind === "docx" ? <Page blocks={doc.blocks} edit={edit} /> : doc.kind === "xlsx" ? <Sheets sheets={doc.sheets} styles={doc.styles} edit={edit} /> : <Slides slides={doc.slides} edit={edit} />
}
