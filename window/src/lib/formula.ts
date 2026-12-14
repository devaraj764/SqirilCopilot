// A small spreadsheet formula engine, so a sheet shows what a formula adds up to as soon as it is typed (or as soon as a cell it reads changes).
// Covers the everyday part of Excel: + - * / ^ & % comparisons, cell and range references, and the usual functions. Anything else (other
// sheets, rarer functions) throws `Unsupported`, and the caller keeps the value Excel saved. Excel recalculates the real file when it opens it.
export type Val = number | string | boolean | null
export class Unsupported extends Error {}
export class CellError extends Error {
  code: string
  constructor(code: string) { super(code); this.code = code }
}

type Tok = { t: "num" | "str" | "ref" | "name" | "op"; v: string }
type Node =
  | { k: "lit"; v: Val } | { k: "ref"; r: number; c: number } | { k: "range"; r1: number; c1: number; r2: number; c2: number }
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
    else if (m[4] !== undefined) throw new Unsupported("sheet reference")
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
    if (t.t === "ref") {
      i++
      const [a, b] = t.v.split(":"), pa = /^([A-Z]+)(\d+)$/.exec(a)!, pb = b ? /^([A-Z]+)(\d+)$/.exec(b)! : null
      const r = Number(pa[2]) - 1, c = colNum(pa[1])
      return pb ? { k: "range", r1: Math.min(r, Number(pb[2]) - 1), c1: Math.min(c, colNum(pb[1])), r2: Math.max(r, Number(pb[2]) - 1), c2: Math.max(c, colNum(pb[1])) } : { k: "ref", r, c }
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
export function calc(formula: string, look: (r: number, c: number) => Val): Val {
  const ast = parse(formula.replace(/^=/, ""))
  const flat = (n: Node): Val[] => (n.k === "range" ? Array.from({ length: n.r2 - n.r1 + 1 }, (_, y) => Array.from({ length: n.c2 - n.c1 + 1 }, (_, x) => look(n.r1 + y, n.c1 + x))).flat() : [run(n)])
  const nums = (args: Node[]) => args.flatMap((a) => (a.k === "range" ? flat(a).filter((v): v is number => typeof v === "number") : [num(run(a))]))
  const run = (n: Node): Val => {
    switch (n.k) {
      case "lit": return n.v
      case "ref": return look(n.r, n.c)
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
        const sums = name === "SUMIF" && a[2] ? (a[2].k === "range" ? flat({ k: "range", r1: a[2].r1, c1: a[2].c1, r2: a[2].r1 + a[0].r2 - a[0].r1, c2: a[2].c1 + a[0].c2 - a[0].c1 }) : (() => { throw new CellError("#VALUE!") })()) : cells
        return cells.reduce<number>((s, v, i) => (test(v) ? s + (typeof sums[i] === "number" ? (sums[i] as number) : 0) : s), 0) * (name === "COUNTIF" ? 0 : 1) + (name === "COUNTIF" ? cells.filter(test).length : 0)
      }
      default: throw new Unsupported(name)
    }
  }
  const v = run(ast)
  return typeof v === "number" ? (Number.isFinite(v) ? round(v) : (() => { throw new CellError("#NUM!") })()) : v
}

/** How a worked-out value reads in a cell. */
export const show = (v: Val): string => text(v)
export const showError = (e: unknown): string | null => (e instanceof CellError ? e.code : null)
