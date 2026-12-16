// An Excel sheet drawn the way Excel shows it: column letters and row numbers, fills, fonts, borders, merged cells, widths and heights,
// with dates, currency and percentages already formatted. Click a cell to read it (and its formula) in the bar above. Values are the ones
// Excel saved; nothing is recalculated. Select cells (click, drag, shift-click) and copy them, sort a column, show only the rows that match the find box, or download the
// sheet as CSV; sorting and filtering change only what you see, never the file.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { ArrowDownAZ, ArrowUpAZ, Check, Copy, Download, ListFilter, Search, X } from "lucide-react"
import { cn } from "@/lib/utils"
import type { OfficeEditing } from "@/components/office-view"
import { calc, CellError, show, Unsupported, type Look, type Val } from "@/lib/formula"

export type CellStyle = { b?: 1; i?: 1; u?: 1; st?: 1; c?: string; bg?: string; sz?: number; h?: string; v?: string; w?: 1; ind?: number; bt?: string; bb?: string; bl?: string; br?: string }
/** [column, shown text, style number, kind (0 text, 1 number, 2 true/false or error), formula?] */
export type Cell = [number, string, number, number, string?]
export type Grid = { name: string; csv: string; rows?: [number, number, Cell[]][]; merges?: [number, number, number, number][]; widths?: number[]; file?: string; nrows?: number; ncols?: number; defH?: number; grid?: boolean; cut?: boolean }

const letters = (i: number) => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s }
const FIRST = 150, MORE = 250
const BTN = "inline-flex h-8 items-center gap-1.5 rounded-lg border bg-background px-2.5 text-xs font-medium hover:bg-muted disabled:pointer-events-none disabled:opacity-40"
type Sel = { r1: number; c1: number; r2: number; c2: number } // a block of cells, in the order the rows are drawn
const quote = (t: string) => (/[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t)

function css(s: CellStyle | undefined, kind: number, grid: boolean): React.CSSProperties {
  const o: React.CSSProperties = {}
  if (!s) return kind === 1 ? { textAlign: "right" } : kind === 2 ? { textAlign: "center" } : {}
  if (s.b) o.fontWeight = 600
  if (s.i) o.fontStyle = "italic"
  if (s.u || s.st) o.textDecoration = [s.u && "underline", s.st && "line-through"].filter(Boolean).join(" ")
  if (s.c) o.color = s.c
  if (s.bg) o.backgroundColor = s.bg
  if (s.sz) o.fontSize = `${Math.round(s.sz * 1.2 * 10) / 10}px`
  o.textAlign = (s.h as React.CSSProperties["textAlign"]) ?? (kind === 1 ? "right" : kind === 2 ? "center" : "left")
  if (s.v) o.verticalAlign = s.v === "center" ? "middle" : s.v === "top" ? "top" : "bottom"
  if (s.w) o.whiteSpace = "pre-wrap"
  if (s.ind) o.paddingLeft = 6 + s.ind * 9
  if (s.bt) o.borderTop = s.bt
  if (s.bb) o.borderBottom = s.bb
  if (s.bl) o.borderLeft = s.bl
  if (s.br) o.borderRight = s.br
  void grid
  return o
}

export function SheetGrid({ sheet, styles, edit, all }: { sheet: Grid; styles: CellStyle[]; edit?: OfficeEditing; all?: Grid[] }) {
  const [sel, setSel] = useState<Sel | null>(null)
  const [sort, setSort] = useState<{ c: number; desc: boolean } | null>(null)
  const [only, setOnly] = useState(false)
  const [done, setDone] = useState("")
  const dragging = useRef(false)
  const closed = useRef(true) // set once an edit ends, so the blur that follows an Enter or Escape does not end it a second time
  // The cell being edited (in drawn order) and where it sits in the scrolling box, so the editor can float over it at a comfortable size.
  const [typing, setTyping] = useState<{ i: number; c: number; left: number; top: number; w: number; h: number } | null>(null)
  const [draft, setDraft] = useState("")
  const was = useRef("") // what the cell held when editing began; an unchanged draft is not saved
  const area = useRef<HTMLTextAreaElement>(null)
  const inBar = useRef(false) // the reader is typing in the bar above the sheet, so the floating editor must not grab the focus
  const [q, setQ] = useState("")
  const [shown, setShown] = useState(FIRST)
  const [sizes, setSizes] = useState<Record<number, number>>({}) // columns the reader has dragged, over the widths saved in the file
  const box = useRef<HTMLDivElement>(null)
  const { cells, rowH, covered, spans, hits } = useMemo(() => {
    const cells = new Map<string, Cell>(), rowH = new Map<number, number>()
    for (const [r, h, row] of sheet.rows ?? []) { if (h) rowH.set(r, h); for (const c of row) cells.set(`${r},${c[0]}`, c) }
    const covered = new Set<string>(), spans = new Map<string, [number, number]>()
    for (const [r1, c1, r2, c2] of sheet.merges ?? []) {
      spans.set(`${r1},${c1}`, [r2 - r1 + 1, c2 - c1 + 1])
      for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) covered.add(`${r},${c}`)
    }
    const needle = q.trim().toLowerCase(), hits = new Set<string>()
    if (needle) for (const [k, c] of cells) if (c[1].toLowerCase().includes(needle)) hits.add(k)
    return { cells, rowH, covered, spans, hits }
  }, [sheet, q])
  useEffect(() => { setShown(FIRST); setSel(null); setTyping(null); setSizes({}); setSort(null); setOnly(false) }, [sheet])
  useEffect(() => { const up = () => { dragging.current = false }; window.addEventListener("pointerup", up); return () => window.removeEventListener("pointerup", up) }, [])
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(""), 1600); return () => clearTimeout(t) }, [done])
  const canSort = !(sheet.merges?.length) // merged cells span rows, so moving rows would tear them apart
  // The rows in the order they are drawn: the first row stays on top as the header, the rest may be filtered and sorted.
  const order = useMemo(() => {
    const total = sheet.nrows ?? 0
    const hitRows = new Set<number>()
    for (const k of hits) hitRows.add(Number(k.split(",")[0]))
    const keep = (r: number) => r === 0 || !only || !q.trim() || hitRows.has(r)
    let rows = Array.from({ length: total }, (_, i) => i).filter(keep)
    if (sort && canSort) {
      const head = rows.filter((r) => r === 0), rest = rows.filter((r) => r !== 0)
      const val = (r: number) => cells.get(`${r},${sort.c}`)
      const num = (c?: Cell) => (c && c[3] === 1 ? Number(c[1].replace(/[^0-9.\-eE]/g, "")) : NaN)
      rest.sort((a, b) => {
        const x = val(a), y = val(b)
        if (!x?.[1] && !y?.[1]) return a - b
        if (!x?.[1]) return 1 // empty cells go last whichever way it sorts
        if (!y?.[1]) return -1
        const nx = num(x), ny = num(y)
        const d = !isNaN(nx) && !isNaN(ny) ? nx - ny : x[1].localeCompare(y[1], undefined, { numeric: true, sensitivity: "base" })
        return (sort.desc ? -d : d) || a - b
      })
      rows = [...head, ...rest]
    }
    return rows
  }, [sheet, cells, hits, only, q, sort, canSort])
  useEffect(() => { setSel(null); setTyping(null) }, [sort, only, q])
  useEffect(() => { if (!edit) setTyping(null) }, [edit])
  useEffect(() => { if (hits.size) box.current?.querySelector("[data-hit]")?.scrollIntoView({ block: "center", inline: "center" }) }, [hits])

  useLayoutEffect(() => {
    const a = area.current
    if (!a || !typing) return
    a.style.height = "auto"; a.style.height = `${Math.max(typing.h, a.scrollHeight + 2)}px`
  }, [draft, typing])
  useEffect(() => { // the floating editor takes the focus when editing starts, with the caret at the end like Excel
    const a = area.current
    if (a && typing && !inBar.current) { a.focus(); a.setSelectionRange(a.value.length, a.value.length) }
  }, [typing])

  const nrows = sheet.nrows ?? 0, ncols = sheet.ncols ?? 0, saved = sheet.widths ?? [], defH = sheet.defH ?? 20
  const widths = saved.map((w, i) => (w === 0 ? 0 : sizes[i] ?? w))
  const at = sel ? { r: order[sel.r1] ?? 0, c: sel.c1 } : null // the cell the selection started on
  const here = at ? cells.get(`${at.r},${at.c}`) : undefined
  const inSel = (i: number, c: number) => !!sel && i >= Math.min(sel.r1, sel.r2) && i <= Math.max(sel.r1, sel.r2) && c >= Math.min(sel.c1, sel.c2) && c <= Math.max(sel.c1, sel.c2)
  // The selected block (or the whole sheet when nothing is selected) as text: tab-separated to paste into a sheet, or CSV to save.
  const grab = (csv: boolean) => {
    const rows = sel ? [Math.min(sel.r1, sel.r2), Math.max(sel.r1, sel.r2)] : [0, order.length - 1]
    const cols = sel ? [Math.min(sel.c1, sel.c2), Math.max(sel.c1, sel.c2)] : [0, Math.max(0, ncols - 1)]
    const out: string[] = []
    for (let i = rows[0]; i <= rows[1]; i++) {
      const line: string[] = []
      for (let c = cols[0]; c <= cols[1]; c++) { const t = textOf(order[i], c); line.push(csv ? quote(t) : t.replace(/[\t\n]/g, " ")) }
      out.push(line.join(csv ? "," : "\t"))
    }
    return out.join("\n")
  }
  const copy = () => {
    const text = grab(false)
    const ok = () => setDone(sel && (sel.r1 !== sel.r2 || sel.c1 !== sel.c2) ? "Copied the selection" : "Copied the cell")
    navigator.clipboard?.writeText(text).then(ok, () => setDone("Could not copy"))
  }
  const download = () => {
    const a = document.createElement("a")
    a.href = URL.createObjectURL(new Blob(["\ufeff", grab(true)], { type: "text/csv;charset=utf-8" }))
    a.download = `${sheet.name.replace(/[\\/:*?"<>|]+/g, "_") || "sheet"}.csv`
    a.click(); URL.revokeObjectURL(a.href)
  }
  const sortBy = (desc: boolean) => { if (sel) setSort(sort && sort.c === sel.c1 && sort.desc === desc ? null : { c: sel.c1, desc }) }
  const total = widths.reduce((a, b) => a + b, 44)
  // Drag the edge of a column letter to resize it; double-click the edge to fit the column to its longest value.
  const drag = (e: React.PointerEvent, c: number) => {
    e.preventDefault(); e.stopPropagation()
    const x0 = e.clientX, w0 = widths[c]
    const move = (m: PointerEvent) => setSizes((s) => ({ ...s, [c]: Math.max(24, Math.min(900, Math.round(w0 + m.clientX - x0))) }))
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up) }
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up)
  }
  const fit = (c: number) => {
    let longest = letters(c).length
    for (const [k, cell] of cells) if (Number(k.split(",")[1]) === c) longest = Math.max(longest, Math.min(60, cell[1].length))
    setSizes((s) => ({ ...s, [c]: Math.max(40, longest * 7.5 + 16) }))
  }
  const refOf = (r: number, c: number) => `${letters(c)}${r + 1}`
  const pending = (r: number, c: number) => (sheet.file ? edit?.cells[`${sheet.file}|${refOf(r, c)}`] : undefined)
  const valueOf = (r: number, c: number) => {
    const p = pending(r, c)
    if (p !== undefined) return p
    const cell = cells.get(`${r},${c}`)
    return cell?.[4] ? `=${cell[4]}` : cell?.[1] ?? ""
  }
  // What each cell reads: the text Excel saved, except where a formula has to be worked out: one just typed, one that reads a cell that was
  // changed, or one Excel never calculated. Formulas this cannot work out (rare functions) keep the saved text.
  const textOf = useMemo(() => {
    const mine = edit?.cells, changed = !!mine && Object.keys(mine).length > 0 // any edit, on any sheet: a formula may read it
    const literal = (t: string): Val => { const n = Number(t.replace(/[$,€£\s]/g, "")); return t.trim() === "" ? null : t.trim().endsWith("%") && !Number.isNaN(Number(t.trim().slice(0, -1))) ? Number(t.trim().slice(0, -1)) / 100 : !Number.isNaN(n) ? n : t }
    const saved = (cell: Cell): Val => {
      if (cell[3] === 1) { const t = cell[1].trim(), neg = /^\(.*\)$/.test(t), n = Number(t.replace(/[()$,€£\s%]/g, "")); if (!Number.isNaN(n)) return (neg ? -n : n) / (t.endsWith("%") ? 100 : 1) }
      return cell[1] === "" ? null : cell[3] === 2 && /^(TRUE|FALSE)$/.test(cell[1]) ? cell[1] === "TRUE" : cell[1]
    }
    // One evaluator per sheet (its worked-out values are kept), so a formula can read "Sheet2!B3" and Sheet2's own formulas are worked out too.
    const evals = new Map<string, Look>()
    const other = (name: string): Look | undefined => {
      const sh = (all ?? [sheet]).find((x) => x.name.toLowerCase() === name.toLowerCase())
      return sh ? evaluator(sh) : undefined
    }
    const evaluator = (sh: Grid): Look => {
      const have = evals.get(sh.name)
      if (have) return have
      const grid = sh === sheet ? cells : new Map<string, Cell>()
      if (sh !== sheet) for (const [r, , row] of sh.rows ?? []) for (const c of row) grid.set(`${r},${c[0]}`, c)
      const made = new Map<string, Val>(), busy = new Set<string>()
      const typedIn = (r: number, c: number) => (sh.file ? mine?.[`${sh.file}|${letters(c)}${r + 1}`] : undefined)
      const val: Look = (r, c) => {
        const k = `${r},${c}`
        if (made.has(k)) return made.get(k)!
        if (busy.has(k)) throw new CellError("#REF!")
        busy.add(k)
        try {
          const t = typedIn(r, c), cell = grid.get(k)
          let v: Val
          if (t !== undefined) v = t.startsWith("=") && t.length > 1 ? calc(t.slice(1), val, other) : literal(t)
          else if (!cell) v = null
          else if (cell[4] && (changed || cell[1] === "")) { try { v = calc(cell[4], val, other) } catch (e) { if (!(e instanceof Unsupported)) throw e; v = saved(cell) } }
          else v = saved(cell)
          made.set(k, v)
          return v
        } finally { busy.delete(k) }
      }
      evals.set(sh.name, val)
      return val
    }
    const val = evaluator(sheet), typed = (r: number, c: number) => (sheet.file ? mine?.[`${sheet.file}|${letters(c)}${r + 1}`] : undefined)
    // keep the cell's look of number (a % or a currency sign, its decimals) when a formula is worked out again
    const like = (old: string, v: Val) => {
      if (typeof v !== "number" || !old) return show(v)
      const dec = /\.(\d+)/.exec(old)?.[1].length ?? 0, opt = { minimumFractionDigits: dec, maximumFractionDigits: dec }
      if (/%\s*$/.test(old)) return `${(v * 100).toLocaleString("en-US", opt)}%`
      const sym = /^[-(]?\s*([$€£])/.exec(old)?.[1]
      if (sym) return `${v < 0 ? "-" : ""}${sym}${Math.abs(v).toLocaleString("en-US", opt)}`
      return /\d,\d{3}/.test(old) ? v.toLocaleString("en-US", opt) : show(v)
    }
    return (r: number, c: number): string => {
      const t = typed(r, c), cell = cells.get(`${r},${c}`)
      if (t === undefined && !(cell?.[4] && (changed || cell[1] === ""))) return cell?.[1] ?? ""
      try { return like(t === undefined ? cell![1] : "", val(r, c)) } catch (e) {
        if (e instanceof CellError) return e.code
        if (e instanceof Unsupported) return t === undefined ? cell![1] : "#NAME?"
        throw e
      }
    }
  }, [cells, edit?.cells, sheet.file, all])
  const rowsToDraw = Math.min(order.length, shown)
  // Move the selection (or stretch it, with Shift), skipping hidden columns, and keep the new cell in view.
  const moveTo = (i: number, c: number, extend = false) => {
    i = Math.max(0, Math.min(rowsToDraw - 1, i)); c = Math.max(0, Math.min(ncols - 1, c))
    setSel((s) => (extend && s ? { ...s, r2: i, c2: c } : { r1: i, c1: c, r2: i, c2: c }))
    requestAnimationFrame(() => { // scroll only the sheet (not the page behind it), leaving room for the sticky column letters and row numbers
      const b = box.current, td = b?.querySelector(`[data-pos="${i},${c}"]`)
      if (!b || !td) return
      const bb = b.getBoundingClientRect(), tb = td.getBoundingClientRect()
      if (tb.top < bb.top + 24) b.scrollTop += tb.top - bb.top - 24; else if (tb.bottom > bb.bottom) b.scrollTop += tb.bottom - bb.bottom
      if (tb.left < bb.left + 44) b.scrollLeft += tb.left - bb.left - 44; else if (tb.right > bb.right) b.scrollLeft += tb.right - bb.right
    })
  }
  const startTyping = (i: number, c: number, seed?: string) => {
    const b = box.current, td = b?.querySelector<HTMLElement>(`[data-pos="${i},${c}"]`)
    if (!edit || !sheet.file || !b || !td) return
    const bb = b.getBoundingClientRect(), tb = td.getBoundingClientRect()
    was.current = valueOf(order[i], c)
    closed.current = false
    setDraft(seed ?? was.current)
    setTyping({ i, c, left: tb.left - bb.left + b.scrollLeft, top: tb.top - bb.top + b.scrollTop, w: tb.width, h: tb.height })
    setSel({ r1: i, c1: c, r2: i, c2: c })
  }
  // Enter, Tab, or clicking away saves what was typed (and Enter/Tab move on to the next cell, like Excel); Escape drops it.
  const commit = (move: "down" | "up" | "right" | "left" | null, save = true, refocus = true) => {
    if (closed.current || !typing) return
    closed.current = true
    const { i, c } = typing
    setTyping(null)
    if (save && draft !== was.current && sheet.file) edit?.cell(sheet.file, refOf(order[i], c), draft)
    if (move === "down") moveTo(i + 1, c); else if (move === "up") moveTo(i - 1, c); else if (move === "right") moveTo(i, c + 1); else if (move === "left") moveTo(i, c - 1)
    if (refocus) box.current?.focus()
  }
  const editKey = (e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    e.stopPropagation()
    if (e.key === "Enter") {
      e.preventDefault()
      if ((e.altKey || e.ctrlKey || e.metaKey) && e.currentTarget instanceof HTMLTextAreaElement) { const t = e.currentTarget; setDraft(draft.slice(0, t.selectionStart) + "\n" + draft.slice(t.selectionEnd)) } // a line break inside the cell
      else commit(e.shiftKey ? "up" : "down")
    } else if (e.key === "Tab") { e.preventDefault(); commit(e.shiftKey ? "left" : "right") }
    else if (e.key === "Escape") { e.preventDefault(); commit(null, false) }
  }
  const editBlur = (e: React.FocusEvent) => { if (!(e.relatedTarget as HTMLElement | null)?.hasAttribute("data-sheet-editor")) commit(null, true, false) } // moving between the bar and the floating editor keeps the edit open
  const clearSelection = () => {
    if (!sel || !edit || !sheet.file) return
    for (let i = Math.min(sel.r1, sel.r2); i <= Math.max(sel.r1, sel.r2); i++) for (let c = Math.min(sel.c1, sel.c2); c <= Math.max(sel.c1, sel.c2); c++) if (valueOf(order[i], c) !== "") edit.cell(sheet.file, refOf(order[i], c), "")
  }
  const gridKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === "c" && sel) { e.preventDefault(); copy(); return }
    if (!sel) return
    const dir: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] }
    if (dir[e.key]) { e.preventDefault(); const [dr, dc] = dir[e.key]; moveTo((e.shiftKey ? sel.r2 : sel.r1) + dr, (e.shiftKey ? sel.c2 : sel.c1) + dc, e.shiftKey) }
    else if (e.key === "Tab") { e.preventDefault(); moveTo(sel.r1, sel.c1 + (e.shiftKey ? -1 : 1)) }
    else if (edit && (e.key === "Enter" || e.key === "F2")) { e.preventDefault(); startTyping(sel.r1, sel.c1) }
    else if (edit && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); clearSelection() }
    else if (edit && e.key.length === 1 && !mod && !e.altKey) { e.preventDefault(); startTyping(sel.r1, sel.c1, e.key) } // typing on a selected cell replaces its content
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <label className="relative w-52">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find in this sheet" aria-label="Find in this sheet" className="h-8 w-full rounded-lg border bg-background pr-3 pl-8 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        </label>
        <div className="flex min-w-[18rem] flex-1 items-center overflow-hidden rounded-lg border bg-background text-xs">
          <span className="grid h-8 w-16 shrink-0 place-items-center border-r bg-muted/50 font-medium tabular-nums">{at ? `${letters(at.c)}${at.r + 1}` : ""}</span>
          <span className="px-2.5 text-muted-foreground italic">fx</span>
          {edit && sheet.file ? (
            <input data-sheet-editor aria-label="Cell content" disabled={!sel} value={typing ? draft : sel && at ? valueOf(at.r, at.c) : ""} placeholder={sel ? "Click here or press Enter to edit this cell" : "Click a cell, then type to change it"}
              onFocus={() => { inBar.current = true; if (!typing && sel) startTyping(sel.r1, sel.c1) }} onChange={(e) => setDraft(e.target.value)}
              onKeyDown={editKey} onBlur={(e) => { inBar.current = false; editBlur(e) }} className="h-8 min-w-0 flex-1 bg-transparent pr-3 text-xs outline-none select-text focus:bg-primary/5" />
          ) : (
            <span className="min-w-0 flex-1 truncate pr-3" title={here?.[4] ? `=${here[4]}` : here?.[1]}>{here ? (here[4] ? `=${here[4]}` : here[1]) : <span className="text-muted-foreground">Click a cell to read it</span>}</span>
          )}
        </div>
        {q && <span className="text-xs text-muted-foreground">{hits.size} match{hits.size === 1 ? "" : "es"}</span>}
        <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Sheet actions">
          <button type="button" onClick={copy} disabled={!sel} title="Copy the selected cells (Ctrl C)" className={cn(BTN)}>{done.startsWith("Copied") ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}Copy</button>
          <button type="button" onClick={() => sortBy(false)} disabled={!sel || !canSort} aria-pressed={sort?.desc === false && sort.c === sel?.c1} title={canSort ? "Sort the selected column A to Z, smallest first" : "Sorting is off here because the sheet has merged cells"} className={cn(BTN, sort?.desc === false && sort.c === sel?.c1 && "bg-muted")}><ArrowDownAZ className="size-3.5" />A→Z</button>
          <button type="button" onClick={() => sortBy(true)} disabled={!sel || !canSort} aria-pressed={sort?.desc === true && sort.c === sel?.c1} title={canSort ? "Sort the selected column Z to A, largest first" : "Sorting is off here because the sheet has merged cells"} className={cn(BTN, sort?.desc === true && sort.c === sel?.c1 && "bg-muted")}><ArrowUpAZ className="size-3.5" />Z→A</button>
          <button type="button" onClick={() => setOnly((v) => !v)} disabled={!q.trim() || !canSort} aria-pressed={only} title="Show only the rows that match what you typed in Find" className={cn(BTN, only && "bg-muted")}><ListFilter className="size-3.5" />Matching rows</button>
          {(sort || only) && <button type="button" onClick={() => { setSort(null); setOnly(false) }} title="Back to the order in the file" className={cn(BTN)}><X className="size-3.5" />Reset view</button>}
          <button type="button" onClick={download} title={sel ? "Download the selected cells as a CSV file" : "Download this sheet as a CSV file"} className={cn(BTN)}><Download className="size-3.5" />CSV</button>
        </div>
        <span aria-live="polite" className="text-xs text-emerald-600">{done.startsWith("Could") ? "" : done}</span>
        {done.startsWith("Could") && <span className="text-xs text-destructive">{done}</span>}
        <span className="ml-auto text-xs text-muted-foreground">{nrows.toLocaleString()} row{nrows === 1 ? "" : "s"} · {ncols} column{ncols === 1 ? "" : "s"}</span>
      </div>
      <div ref={box} tabIndex={0} onKeyDown={gridKey} className="relative min-h-0 flex-1 overflow-auto bg-white text-neutral-900 outline-none">
        <table className="border-separate border-spacing-0 text-[13px] select-none" style={{ tableLayout: "fixed", width: total }}>
          <colgroup><col style={{ width: 44 }} />{widths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
          <thead className="sticky top-0 z-20">
            <tr>
              <th className="sticky left-0 z-30 h-6 border-r border-b border-neutral-300 bg-neutral-100" />
              {widths.map((w, i) => <th key={i} className={cn("h-6 border-r border-b border-neutral-300 bg-neutral-100 text-[11px] font-medium text-neutral-500", w === 0 && "hidden", "relative select-none")}>{letters(i)}{sort?.c === i && canSort && <span aria-hidden className="ml-1 text-[9px] text-[var(--primary)]">{sort.desc ? "▼" : "▲"}</span>}<span role="separator" aria-orientation="vertical" aria-label={`Resize column ${letters(i)}`} title="Drag to resize, double-click to fit" onPointerDown={(e) => drag(e, i)} onDoubleClick={() => fit(i)} className="absolute top-0 -right-1 z-10 h-full w-2 cursor-col-resize touch-none hover:bg-[var(--primary)]/40" /></th>)}
            </tr>
          </thead>
          <tbody>
            {order.slice(0, rowsToDraw).map((r, i) => (
              <tr key={r} style={{ height: rowH.get(r) ?? defH }}>
                <th scope="row" className={cn("sticky left-0 z-10 border-r border-b border-neutral-300 bg-neutral-100 text-[11px] font-medium text-neutral-500", sel && i >= Math.min(sel.r1, sel.r2) && i <= Math.max(sel.r1, sel.r2) && "bg-neutral-200 text-neutral-900")}>{r + 1}</th>
                {widths.map((w, c) => {
                  const k = `${r},${c}`
                  if (covered.has(k) || w === 0) return null
                  const cell = cells.get(k), st = cell ? styles[cell[2]] : undefined, span = spans.get(k)
                  const hit = hits.has(k), on = inSel(i, c), head = sel?.r1 === i && sel.c1 === c, pend = pending(r, c)
                  return (
                    <td key={c} rowSpan={span?.[0]} colSpan={span?.[1]} onPointerDown={(e) => { dragging.current = true; setSel(e.shiftKey && sel ? { ...sel, r2: i, c2: c } : { r1: i, c1: c, r2: i, c2: c }) }}
                      onPointerEnter={() => { if (dragging.current) setSel((s) => (s ? { ...s, r2: i, c2: c } : s)) }} onDoubleClick={() => startTyping(i, c)} data-pos={`${i},${c}`} data-hit={hit ? "" : undefined}
                      title={cell?.[4] ? `=${cell[4]}` : undefined}
                      className={cn("overflow-hidden px-1.5 align-bottom", sheet.grid !== false && "border-r border-b border-neutral-200", !st?.w && "whitespace-nowrap text-clip", hit && "!bg-yellow-200", pend !== undefined && "ring-1 ring-amber-500 ring-inset", on && "shadow-[inset_0_0_0_9999px_rgba(59,130,246,0.16)]", head && "outline-2 -outline-offset-2 outline-[var(--primary)]")}
                      style={cell ? css(st, cell[3], sheet.grid !== false) : undefined}>
                      {textOf(r, c)}</td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {typing && (
          <textarea ref={area} data-sheet-editor rows={1} aria-label={`Edit ${refOf(order[typing.i], typing.c)}`} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={editKey} onBlur={editBlur} spellCheck={false}
            style={{ left: typing.left, top: typing.top, width: Math.min(520, Math.max(typing.w, 180, draft.length * 8 + 24)), minHeight: typing.h }}
            className="absolute z-40 resize-none overflow-hidden rounded-[3px] border-2 border-[var(--primary)] bg-white px-2 py-1 text-[13px] leading-5 text-neutral-900 shadow-lg outline-none select-text" />
        )}
        {rowsToDraw < order.length && (
          <div className="sticky left-0 grid place-items-center border-t bg-neutral-50 py-3">
            <button type="button" onClick={() => setShown((n) => n + MORE)} className="rounded-lg border bg-white px-3 py-1.5 text-xs font-medium hover:bg-neutral-100">Show {Math.min(MORE, order.length - rowsToDraw)} more rows ({(order.length - rowsToDraw).toLocaleString()} left)</button>
          </div>
        )}
        {sheet.cut && <p className="sticky left-0 border-t bg-amber-50 px-4 py-2 text-xs text-amber-900">This sheet is large, so only the first {nrows.toLocaleString()} rows and {ncols} columns are shown. Download the file to see all of it.</p>}
      </div>
    </div>
  )
}
