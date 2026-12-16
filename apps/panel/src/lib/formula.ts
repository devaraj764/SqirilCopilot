// A small spreadsheet formula engine, so a sheet shows what a formula adds up to as soon as it is typed (or as soon as a cell it reads changes).
// Covers the everyday part of Excel: + - * / ^ & % comparisons, cell and range references, and the usual functions. Anything else (rarer functions) throws `Unsupported`, and the caller keeps the value Excel saved. Excel recalculates the real file when it opens it.
export type Val = number | string | boolean | null
export class Unsupported extends Error {}
export class CellError extends Error {
  code: string
  constructor(code: string) { super(code); this.code = code }
}

type Tok = { t: "num" | "str" | "ref" | "name" | "op" | "sheet"; v: string }
type Node =
  | { k: "lit"; v: Val } | { k: "ref"; r: number; c: number; sheet?: string } | { k: "range"; r1: number; c1: number; r2: number; c2: number; sheet?: string }
  | { k: "un"; op: string; a: Node } | { k: "bin"; op: string; a: Node; b: Node } | { k: "pct"; a: Node } | { k: "fn"; name: string; args: Node[] }

const colNum = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

function lex(src: string): Tok[] {
  const out: Tok[] = []
  const re = /\s*(?:(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+)|"((?:[^"]|"")*)"|(\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?)(?![\w(!.])|((?:'[^']+'|[A-Za-z_][\w.]*)!)|([A-Za-z_][\w.]*)|(<=|>=|<>|[-+*/^&=<>%(),:]))/y
  let m: RegExpExecArray | null
  re.lastIndex = 0
  while (re.lastIndex < src.length && (m = re.exec(src))) {
    if (m[1] !== undefined) out.push({ t: "num", v: m[1] })
    else if (m[2] !== undefined) out.push({ t: "str", v: m[2].replace(/""/g, '"') })
    else if (m[3] !== undefined) out.push({ t: "ref", v: m[3].replace(/\$/g, "").toUpperCase() })
    else if (m[4] !== undefined) out.push({ t: "sheet", v: m[4].slice(0, -1).replace(/^'(.*)'$/, "$1").replace(/''/g, "'") })
    else if (m[5] !== undefined) out.push({ t: "name", v: m[5].toUpperCase().replace(/^_XLFN\./, "") })
    else out.push({ t: "op", v: m[6] })
  }
  if (src.slice(re.lastIndex).trim()) throw new Unsupported("syntax")
  return out
}

function parse(src: string): Node {
  const toks = lex(src)
  let i = 0
  const peek = () => toks[i], eat = (v?: string) => { const t = toks[i]; if (!t || (v !== undefined && t.v !== v)) throw new CellError("#ERROR!"); i++; return t }
  const isOp = (...v: string[]) => peek()?.t === "op" && v.includes(peek().v)
  const cmp = (): Node => { let a = cat(); while (isOp("=", "<>", "<", ">", "<=", ">=")) { const op = eat().v; a = { k: "bin", op, a, b: cat() } } return a }
  const cat = (): Node => { let a = add(); while (isOp("&")) { eat(); a = { k: "bin", op: "&", a, b: add() } } return a }
  const add = (): Node => { let a = mul(); while (isOp("+", "-")) { const op = eat().v; a = { k: "bin", op, a, b: mul() } } return a }
  const mul = (): Node => { let a = pow(); while (isOp("*", "/")) { const op = eat().v; a = { k: "bin", op, a, b: pow() } } return a }
  const pow = (): Node => { let a = unary(); while (isOp("^")) { eat(); a = { k: "bin", op: "^", a, b: unary() } } return a }
  const unary = (): Node => { if (isOp("-", "+")) { const op = eat().v; return { k: "un", op, a: unary() } } return post() }
  const post = (): Node => { let a = atom(); while (isOp("%")) { eat(); a = { k: "pct", a } } return a }
  const atom = (): Node => {
    const t = peek()
    if (!t) throw new CellError("#ERROR!")
    if (t.t === "num") { i++; return { k: "lit", v: Number(t.v) } }
    if (t.t === "str") { i++; return { k: "lit", v: t.v } }
    if (t.t === "sheet" || t.t === "ref") {
      const sheet = t.t === "sheet" ? t.v : undefined
      if (sheet !== undefined) { i++; if (peek()?.t !== "ref") throw new CellError("#REF!") }
      const t2 = toks[i]
      i++
      const [a, b] = t2.v.split(":"), pa = /^([A-Z]+)(\d+)$/.exec(a)!, pb = b ? /^([A-Z]+)(\d+)$/.exec(b)! : null
      const r = Number(pa[2]) - 1, c = colNum(pa[1])
      return pb ? { k: "range", sheet, r1: Math.min(r, Number(pb[2]) - 1), c1: Math.min(c, colNum(pb[1])), r2: Math.max(r, Number(pb[2]) - 1), c2: Math.max(c, colNum(pb[1])) } : { k: "ref", sheet, r, c }
    }
    if (t.t === "name") {
      i++
      if (isOp("(")) {
        eat("(")
        const args: Node[] = []
        if (!isOp(")")) { args.push(cmp()); while (isOp(",")) { eat(); args.push(cmp()) } }
        eat(")")
        return { k: "fn", name: t.v, args }
      }
      if (t.v === "TRUE" || t.v === "FALSE") return { k: "lit", v: t.v === "TRUE" }
      throw new CellError("#NAME?")
    }
    if (isOp("(")) { eat("("); const n = cmp(); eat(")"); return n }
    throw new CellError("#ERROR!")
  }
  const n = cmp()
  if (i < toks.length) throw new CellError("#ERROR!")
  return n
}

const num = (v: Val): number => {
  if (v === null || v === "") return 0
  if (typeof v === "boolean") return v ? 1 : 0
  if (typeof v === "number") return v
  const n = Number(v.replace(/[$,€£\s]/g, ""))
  if (Number.isNaN(n)) throw new CellError("#VALUE!")
  return n
}
const text = (v: Val): string => (v === null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : typeof v === "number" ? String(round(v)) : v)
const round = (n: number) => Math.round(n * 1e10) / 1e10
const truthy = (v: Val) => (typeof v === "string" ? (v.toUpperCase() === "TRUE" ? true : v.toUpperCase() === "FALSE" ? false : (() => { throw new CellError("#VALUE!") })()) : !!num(v))

/** One condition of SUMIF / COUNTIF: a bare value means "equals"; a leading >, <, >=, <=, <> compares. */
function matcher(crit: Val): (v: Val) => boolean {
  const s = text(crit)
  const m = /^(<=|>=|<>|<|>|=)?(.*)$/.exec(s)!, op = m[1] ?? "=", rhs = m[2]
  const rn = rhs !== "" && !Number.isNaN(Number(rhs)) ? Number(rhs) : null
  return (v) => {
    if (rn !== null && (typeof v === "number" || (typeof v === "string" && v !== "" && !Number.isNaN(Number(v))))) {
      const x = Number(v)
      return op === "=" ? x === rn : op === "<>" ? x !== rn : op === "<" ? x < rn : op === ">" ? x > rn : op === "<=" ? x <= rn : x >= rn
    }
    const a = text(v).toLowerCase(), b = rhs.toLowerCase()
    if (op === "=") return a === b
    if (op === "<>") return a !== b
    return false
  }
}

/** `look(r, c)` gives the value of a cell (already worked out, or the one Excel saved), so formulas that read other formulas just work. */
export type Look = (r: number, c: number) => Val
export function calc(formula: string, look: Look, other?: (sheet: string) => Look | undefined): Val {
  const ast = parse(formula.replace(/^=/, ""))
  // a reference to another sheet ("Sheet2!B3", "'Q1 totals'!A1:A9") reads that sheet's cells; an unknown sheet is #REF!
  const at = (sheet?: string): Look => (sheet === undefined ? look : other?.(sheet) ?? (() => { throw new CellError("#REF!") }))
  const flat = (n: Node): Val[] => (n.k === "range" ? Array.from({ length: n.r2 - n.r1 + 1 }, (_, y) => Array.from({ length: n.c2 - n.c1 + 1 }, (_, x) => at(n.sheet)(n.r1 + y, n.c1 + x))).flat() : [run(n)])
  const nums = (args: Node[]) => args.flatMap((a) => (a.k === "range" ? flat(a).filter((v): v is number => typeof v === "number") : [num(run(a))]))
  const run = (n: Node): Val => {
    switch (n.k) {
      case "lit": return n.v
      case "ref": return at(n.sheet)(n.r, n.c)
      case "range": throw new CellError("#VALUE!")
      case "un": return n.op === "-" ? -num(run(n.a)) : num(run(n.a))
      case "pct": return num(run(n.a)) / 100
      case "bin": {
        const a = run(n.a), b = run(n.b)
        switch (n.op) {
          case "+": return num(a) + num(b)
          case "-": return num(a) - num(b)
          case "*": return num(a) * num(b)
          case "/": { const d = num(b); if (d === 0) throw new CellError("#DIV/0!"); return num(a) / d }
          case "^": return num(a) ** num(b)
          case "&": return text(a) + text(b)
          default: {
            const both = typeof a === "number" && typeof b === "number", x = both ? a : text(a).toLowerCase(), y = both ? b : text(b).toLowerCase()
            return n.op === "=" ? x === y : n.op === "<>" ? x !== y : n.op === "<" ? x < y : n.op === ">" ? x > y : n.op === "<=" ? x <= y : x >= y
          }
        }
      }
      case "fn": return fn(n.name, n.args)
    }
  }
  const rng = (n: Node | undefined): Extract<Node, { k: "range" }> => { if (!n || n.k !== "range") throw new CellError("#VALUE!"); return n }
  const rows = (n: Extract<Node, { k: "range" }>): Val[][] => Array.from({ length: n.r2 - n.r1 + 1 }, (_, y) => Array.from({ length: n.c2 - n.c1 + 1 }, (_, x) => at(n.sheet)(n.r1 + y, n.c1 + x)))
  const same = (a: Val, b: Val) => (typeof a === "number" && typeof b === "number" ? a === b : text(a).toLowerCase() === text(b).toLowerCase())
  const cmpv = (a: Val, b: Val) => (typeof a === "number" && typeof b === "number" ? a - b : text(a).toLowerCase() < text(b).toLowerCase() ? -1 : text(a).toLowerCase() > text(b).toLowerCase() ? 1 : 0)
  /** Which positions of the first range pass every (range, condition) pair of SUMIFS / COUNTIFS / AVERAGEIFS. */
  const passing = (pairs: Node[]): number[] => {
    if (!pairs.length || pairs.length % 2) throw new CellError("#VALUE!")
    const sets = Array.from({ length: pairs.length / 2 }, (_, i) => ({ cells: flat(rng(pairs[2 * i])), test: matcher(run(pairs[2 * i + 1])) }))
    return sets[0].cells.flatMap((_, i) => (sets.every((t) => t.cells.length === sets[0].cells.length && t.test(t.cells[i])) ? [i] : []))
  }
  const serial = (y: number, m: number, d: number) => Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 864e5)
  const dateOf = (v: Val) => new Date(Date.UTC(1899, 11, 30) + num(v) * 864e5)
  const fn = (name: string, a: Node[]): Val => {
    const need = (min: number, max = min) => { if (a.length < min || a.length > max) throw new CellError("#VALUE!") }
    switch (name) {
      case "SUM": return nums(a).reduce((s, v) => s + v, 0)
      case "PRODUCT": return nums(a).reduce((s, v) => s * v, 1)
      case "AVERAGE": { const v = nums(a); if (!v.length) throw new CellError("#DIV/0!"); return v.reduce((s, x) => s + x, 0) / v.length }
      case "MIN": return Math.min(...nums(a), ...(nums(a).length ? [] : [0]))
      case "MAX": return Math.max(...nums(a), ...(nums(a).length ? [] : [0]))
      case "COUNT": return a.flatMap(flat).filter((v) => typeof v === "number").length
      case "COUNTA": return a.flatMap(flat).filter((v) => v !== null && v !== "").length
      case "ABS": need(1); return Math.abs(num(run(a[0])))
      case "SQRT": { need(1); const v = num(run(a[0])); if (v < 0) throw new CellError("#NUM!"); return Math.sqrt(v) }
      case "POWER": need(2); return num(run(a[0])) ** num(run(a[1]))
      case "MOD": { need(2); const d = num(run(a[1])); if (!d) throw new CellError("#DIV/0!"); const x = num(run(a[0])); return x - d * Math.floor(x / d) }
      case "INT": need(1); return Math.floor(num(run(a[0])))
      case "ROUND": case "ROUNDUP": case "ROUNDDOWN": {
        need(1, 2)
        const v = num(run(a[0])), p = 10 ** (a[1] ? Math.trunc(num(run(a[1]))) : 0)
        const r = name === "ROUND" ? Math.sign(v) * Math.round(Math.abs(v) * p + 1e-9) : name === "ROUNDUP" ? Math.sign(v) * Math.ceil(Math.abs(v) * p - 1e-9) : Math.sign(v) * Math.floor(Math.abs(v) * p + 1e-9)
        return r / p
      }
      case "IF": need(2, 3); return truthy(run(a[0])) ? run(a[1]) : a[2] ? run(a[2]) : false
      case "IFERROR": { need(2); try { return run(a[0]) } catch (e) { if (e instanceof CellError) return run(a[1]); throw e } }
      case "AND": return a.flatMap(flat).every(truthy)
      case "OR": return a.flatMap(flat).some(truthy)
      case "NOT": need(1); return !truthy(run(a[0]))
      case "CONCAT": case "CONCATENATE": return a.flatMap(flat).map(text).join("")
      case "LEN": need(1); return text(run(a[0])).length
      case "UPPER": need(1); return text(run(a[0])).toUpperCase()
      case "LOWER": need(1); return text(run(a[0])).toLowerCase()
      case "TRIM": need(1); return text(run(a[0])).trim().replace(/\s+/g, " ")
      case "LEFT": need(1, 2); return text(run(a[0])).slice(0, a[1] ? num(run(a[1])) : 1)
      case "RIGHT": { need(1, 2); const s = text(run(a[0])), n = a[1] ? num(run(a[1])) : 1; return n ? s.slice(-n) : "" }
      case "MID": need(3); return text(run(a[0])).substr(num(run(a[1])) - 1, num(run(a[2])))
      case "SUMIF": case "COUNTIF": {
        need(2, name === "SUMIF" ? 3 : 2)
        if (a[0].k !== "range") throw new CellError("#VALUE!")
        const test = matcher(run(a[1])), cells = flat(a[0])
        const sums = name === "SUMIF" && a[2] ? (a[2].k === "range" ? flat({ k: "range", sheet: a[2].sheet, r1: a[2].r1, c1: a[2].c1, r2: a[2].r1 + a[0].r2 - a[0].r1, c2: a[2].c1 + a[0].c2 - a[0].c1 }) : (() => { throw new CellError("#VALUE!") })()) : cells
        return cells.reduce<number>((s, v, i) => (test(v) ? s + (typeof sums[i] === "number" ? (sums[i] as number) : 0) : s), 0) * (name === "COUNTIF" ? 0 : 1) + (name === "COUNTIF" ? cells.filter(test).length : 0)
      }
      case "SUMIFS": { need(3, 255); const sum = flat(rng(a[0])), ok = passing(a.slice(1)); return ok.reduce((t, i) => t + (typeof sum[i] === "number" ? (sum[i] as number) : 0), 0) }
      case "COUNTIFS": return passing(a).length
      case "AVERAGEIFS": { need(3, 255); const sum = flat(rng(a[0])), ok = passing(a.slice(1)).filter((i) => typeof sum[i] === "number"); if (!ok.length) throw new CellError("#DIV/0!"); return ok.reduce((t, i) => t + (sum[i] as number), 0) / ok.length }
      case "AVERAGEIF": { need(2, 3); const test = matcher(run(a[1])), cells = flat(rng(a[0])), vals = a[2] ? flat(rng(a[2])) : cells; const ok = cells.flatMap((v, i) => (test(v) && typeof vals[i] === "number" ? [vals[i] as number] : [])); if (!ok.length) throw new CellError("#DIV/0!"); return ok.reduce((t, x) => t + x, 0) / ok.length }
      case "MEDIAN": { const v = nums(a).sort((x, y) => x - y); if (!v.length) throw new CellError("#NUM!"); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2 }
      case "COUNTBLANK": return a.flatMap(flat).filter((v) => v === null || v === "").length
      case "ISBLANK": need(1); { const v = run(a[0]); return v === null || v === "" }
      case "ISNUMBER": need(1); return typeof run(a[0]) === "number"
      case "ISTEXT": need(1); { const v = run(a[0]); return typeof v === "string" && v !== "" }
      case "ISERROR": { need(1); try { run(a[0]); return false } catch (e) { if (e instanceof CellError) return true; throw e } }
      case "IFS": { if (a.length < 2 || a.length % 2) throw new CellError("#VALUE!"); for (let i = 0; i < a.length; i += 2) if (truthy(run(a[i]))) return run(a[i + 1]); throw new CellError("#N/A") }
      case "VALUE": need(1); return num(run(a[0]))
      case "SUBSTITUTE": need(3); return text(run(a[0])).split(text(run(a[1]))).join(text(run(a[2])))
      case "FIND": case "SEARCH": { need(2, 3); const ci = name === "SEARCH", f = text(run(a[0])), t = text(run(a[1])), at = a[2] ? num(run(a[2])) - 1 : 0, k = (ci ? t.toLowerCase() : t).indexOf(ci ? f.toLowerCase() : f, at); if (k < 0) throw new CellError("#VALUE!"); return k + 1 }
      case "CEILING": case "FLOOR": { need(1, 2); const x = num(run(a[0])), m = a[1] ? num(run(a[1])) : 1; if (!m) return 0; return (name === "CEILING" ? Math.ceil(x / m) : Math.floor(x / m)) * m }
      case "VLOOKUP": {
        need(3, 4)
        const key = run(a[0]), t = rows(rng(a[1])), col = Math.trunc(num(run(a[2]))), exact = a[3] ? !truthy(run(a[3])) : false
        if (col < 1 || col > (t[0]?.length ?? 0)) throw new CellError("#VALUE!")
        let hit = -1
        if (exact) hit = t.findIndex((r) => same(r[0], key))
        else t.forEach((r, i) => { if (r[0] !== null && r[0] !== "" && cmpv(r[0], key) <= 0) hit = i })
        if (hit < 0) throw new CellError("#N/A")
        return t[hit][col - 1]
      }
      case "MATCH": {
        need(2, 3)
        const key = run(a[0]), v = flat(rng(a[1])), kind = a[2] ? num(run(a[2])) : 1
        let hit = -1
        if (kind === 0) hit = v.findIndex((x) => same(x, key))
        else v.forEach((x, i) => { if (x !== null && x !== "" && (kind > 0 ? cmpv(x, key) <= 0 : cmpv(x, key) >= 0)) hit = i })
        if (hit < 0) throw new CellError("#N/A")
        return hit + 1
      }
      case "INDEX": {
        need(2, 3)
        const t = rows(rng(a[0])), r = Math.trunc(num(run(a[1]))), c = a[2] ? Math.trunc(num(run(a[2]))) : t.length === 1 ? r : 1, rr = t.length === 1 && !a[2] ? 1 : r
        if (rr < 1 || rr > t.length || c < 1 || c > t[0].length) throw new CellError("#REF!")
        return t[rr - 1][c - 1]
      }
      case "XLOOKUP": {
        need(3, 4)
        const key = run(a[0]), from = flat(rng(a[1])), to = flat(rng(a[2])), hit = from.findIndex((x) => same(x, key))
        if (hit < 0) { if (a[3]) return run(a[3]); throw new CellError("#N/A") }
        return to[hit] ?? null
      }
      case "DATE": need(3); return serial(num(run(a[0])), num(run(a[1])), num(run(a[2])))
      case "YEAR": need(1); return dateOf(run(a[0])).getUTCFullYear()
      case "MONTH": need(1); return dateOf(run(a[0])).getUTCMonth() + 1
      case "DAY": need(1); return dateOf(run(a[0])).getUTCDate()
      default: throw new Unsupported(name)
    }
  }
  const v = run(ast)
  return typeof v === "number" ? (Number.isFinite(v) ? round(v) : (() => { throw new CellError("#NUM!") })()) : v
}

/** How a worked-out value reads in a cell. */
export const show = (v: Val): string => text(v)
export const showError = (e: unknown): string | null => (e instanceof CellError ? e.code : null)
