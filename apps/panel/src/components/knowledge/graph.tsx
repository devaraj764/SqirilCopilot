import { Maximize2, Network, Search, X } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import type { EntityType, GraphEdge, MemGraph } from "@/env"
import { bounds, distToSegment, seed, settle, spread, step, type LLink, type LNode } from "@/lib/graph-layout"
import { Empty, said, TYPES } from "./shared"

// The memory as a picture: people and things are the dots, what Sqiril Copilot knows about how they relate are the lines between them.
// A bounded set (the ones with the most going on, or what a search finds and what is linked to it) is read from the core, laid out once
// without drawing, then drawn on a canvas. Drag the background to move, scroll to zoom, drag a dot to rearrange, click a dot to open it.

const HEX: Record<EntityType, string> = { person: "#f59e0b", organization: "#8b5cf6", place: "#10b981", site: "#0ea5e9", project: "#f97316", product: "#ef4444", topic: "#ec4899", thing: "#94a3b8" }
const YOU = 1
type Opts = { names: boolean; labels: boolean; inferred: boolean }
const OPTS_KEY = "sqiril-brain-graph"
const readOpts = (): Opts => { try { return { names: true, labels: false, inferred: true, ...JSON.parse(localStorage.getItem(OPTS_KEY) || "{}") } } catch { return { names: true, labels: false, inferred: true } } }
type N = LNode & { name: string; type: EntityType; sub: string; relations: number; facts: number }
type L = LLink & { e: GraphEdge }
type View = { x: number; y: number; k: number }
type Tip = { x: number; y: number; title: string; body: string; meta: string }

const radius = (relations: number, you: boolean) => (you ? 17 : 6 + Math.min(13, Math.sqrt(relations) * 2.4))

export function GraphTab({ tick, onOpen }: { tick: number; onOpen: (id: number) => void }) {
  const wrap = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const sim = useRef<{ nodes: N[]; links: L[]; byId: Map<number, N> }>({ nodes: [], links: [], byId: new Map() })
  const view = useRef<View>({ x: 0, y: 0, k: 1 })
  const alpha = useRef(0)
  const hover = useRef<{ node: N | null; edge: L | null }>({ node: null, edge: null })
  const hidden = useRef<Set<EntityType>>(new Set())
  const opt = useRef<Opts>(readOpts())
  const raf = useRef(0)
  const [data, setData] = useState<MemGraph | null>(null)
  const [q, setQ] = useState(""), [fq, setFq] = useState("")
  const [limit, setLimit] = useState(250)
  const [off, setOff] = useState<Set<EntityType>>(new Set())
  const [opts, setOpts] = useState<Opts>(() => opt.current)
  const [tip, setTip] = useState<Tip | null>(null)
  const [error, setError] = useState("")

  useEffect(() => { const t = setTimeout(() => setFq(q.trim()), 300); return () => clearTimeout(t) }, [q])
  useEffect(() => { hidden.current = off; opt.current = opts; draw(); try { localStorage.setItem(OPTS_KEY, JSON.stringify(opts)) } catch { /* private mode */ } }, [off, opts]) // eslint-disable-line react-hooks/exhaustive-deps

  const size = () => { const r = wrap.current?.getBoundingClientRect(); return { w: Math.max(200, r?.width ?? 800), h: Math.max(240, r?.height ?? 520) } }
  const fit = useCallback(() => {
    const { w, h } = size(), b = bounds(sim.current.nodes), bw = Math.max(40, b.x1 - b.x0), bh = Math.max(40, b.y1 - b.y0)
    const k = Math.min(1.3, Math.max(0.15, Math.min((w - 60) / bw, (h - 60) / bh)))
    view.current = { k, x: w / 2 - ((b.x0 + b.x1) / 2) * k, y: h / 2 - ((b.y0 + b.y1) / 2) * k }
  }, [])

  const draw = useCallback(() => {
    const c = cv.current; if (!c) return
    const { w, h } = size(), dpr = Math.min(2, window.devicePixelRatio || 1)
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = `${w}px`; c.style.height = `${h}px` }
    const g = c.getContext("2d"); if (!g) return
    const fg = getComputedStyle(c).color, { x, y, k } = view.current, hv = hover.current
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h)
    g.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y)
    const near = new Set<number>()
    if (hv.node) { near.add(hv.node.id); for (const l of sim.current.links) { if (l.a.id === hv.node.id) near.add(l.b.id); if (l.b.id === hv.node.id) near.add(l.a.id) } }
    const dim = (id: number) => !!hv.node && !near.has(id)
    const shown = (n: N) => !hidden.current.has(n.type) || n.id === YOU
    g.lineCap = "round"; g.font = "11px system-ui, sans-serif"; g.textAlign = "center"
    for (const l of sim.current.links) {
      const a = l.a as N, b = l.b as N
      if (!shown(a) || !shown(b) || (l.e.kind === "inferred" && !opt.current.inferred)) continue
      const on = hv.edge === l || (hv.node && (a.id === hv.node.id || b.id === hv.node.id))
      g.globalAlpha = hv.node || hv.edge ? (on ? 1 : 0.08) : 0.42
      g.strokeStyle = l.e.pinned ? "#f97316" : fg; g.lineWidth = (l.e.pinned ? 2.2 : on ? 1.8 : 1.1) / Math.max(0.6, k)
      g.setLineDash(l.e.kind === "inferred" ? [5 / k, 4 / k] : [])
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke()
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d, ex = b.x - ux * (b.r + 2), ey = b.y - uy * (b.r + 2), s = 6 / Math.max(0.7, k)
      g.setLineDash([]); g.fillStyle = l.e.pinned ? "#f97316" : fg
      g.beginPath(); g.moveTo(ex, ey); g.lineTo(ex - ux * s - uy * s * 0.5, ey - uy * s + ux * s * 0.5); g.lineTo(ex - ux * s + uy * s * 0.5, ey - uy * s - ux * s * 0.5); g.closePath(); g.fill()
      if (on || opt.current.labels || k > 1.5) { g.globalAlpha = on ? 1 : 0.8; g.fillStyle = fg; g.font = `${11 / Math.max(0.8, Math.min(k, 1.4))}px system-ui, sans-serif`; g.fillText(said(l.e.pred), (a.x + b.x) / 2, (a.y + b.y) / 2 - 3) }
    }
    g.setLineDash([])
    for (const n of sim.current.nodes) {
      if (!shown(n)) continue
      g.globalAlpha = dim(n.id) ? 0.15 : 1
      g.fillStyle = n.id === YOU ? "#c2410c" : HEX[n.type]
      g.beginPath(); g.arc(n.x, n.y, n.r, 0, Math.PI * 2); g.fill()
      if (hv.node === n) { g.strokeStyle = fg; g.lineWidth = 2 / k; g.stroke() }
      if (n.id === YOU) { g.fillStyle = "#fff"; g.font = "bold 11px system-ui, sans-serif"; g.fillText("You", n.x, n.y + 4) }
      else if (hv.node === n || (opt.current.names && (k > 0.55 || n.relations > 2))) { g.fillStyle = fg; g.font = `${11 / Math.max(0.75, Math.min(k, 1.3))}px system-ui, sans-serif`; g.fillText(n.name.length > 22 ? `${n.name.slice(0, 21)}…` : n.name, n.x, n.y + n.r + 12 / Math.max(0.75, Math.min(k, 1.3))) }
    }
    g.globalAlpha = 1
  }, [])

  // keep drawing while the dots are still moving
  const loop = useCallback(() => {
    cancelAnimationFrame(raf.current)
    const go = () => {
      if (alpha.current > 0.03) { step(sim.current.nodes, sim.current.links, alpha.current); alpha.current *= 0.97 }
      draw()
      if (alpha.current > 0.03) raf.current = requestAnimationFrame(go)
    }
    raf.current = requestAnimationFrame(go)
  }, [draw])
  useEffect(() => () => cancelAnimationFrame(raf.current), [])

  // read the graph, lay it out without drawing, then fit it into view
  useEffect(() => {
    let live = true
    setError("")
    window.sqiril.memGraph({ limit, q: fq }).then((g) => {
      if (!live) return
      const nodes: N[] = g.nodes.map((n) => ({ id: n.id, name: n.name, type: n.type, sub: n.subtype, relations: n.relations, facts: n.facts, x: 0, y: 0, vx: 0, vy: 0, r: radius(n.relations, n.id === YOU), pin: false }))
      seed(nodes.length).forEach((p, i) => { nodes[i].x = p.x; nodes[i].y = p.y })
      const byId = new Map(nodes.map((n) => [n.id, n]))
      const links: L[] = g.edges.flatMap((e) => { const a = byId.get(e.source), b = byId.get(e.target); return a && b ? [{ a, b, e }] : [] })
      spread(links); settle(nodes, links)
      sim.current = { nodes, links, byId }; alpha.current = 0
      setData(g); fit(); draw()
    }).catch((e) => { if (live) setError(String(e?.message || e)) })
    return () => { live = false }
  }, [fq, limit, tick, fit, draw])

  useEffect(() => { const ro = new ResizeObserver(() => draw()); if (wrap.current) ro.observe(wrap.current); return () => ro.disconnect() }, [draw])

  // pointer: hover, drag a dot, drag the background, click a dot, wheel to zoom
  const drag = useRef<{ kind: "none" | "pan" | "node"; node?: N; sx: number; sy: number; ox: number; oy: number; moved: boolean }>({ kind: "none", sx: 0, sy: 0, ox: 0, oy: 0, moved: false })
  const world = (e: { clientX: number; clientY: number }) => { const r = cv.current!.getBoundingClientRect(), v = view.current; return { sx: e.clientX - r.left, sy: e.clientY - r.top, wx: (e.clientX - r.left - v.x) / v.k, wy: (e.clientY - r.top - v.y) / v.k } }
  const pick = (wx: number, wy: number) => {
    const k = view.current.k, vis = (n: N) => !hidden.current.has(n.type) || n.id === YOU
    let node: N | null = null, best = Infinity
    for (const n of sim.current.nodes) { if (!vis(n)) continue; const d = Math.hypot(n.x - wx, n.y - wy); if (d <= n.r + 3 / k && d < best) { node = n; best = d } }
    if (node) return { node, edge: null as L | null }
    let edge: L | null = null; best = 6 / k
    for (const l of sim.current.links) { if (!vis(l.a as N) || !vis(l.b as N) || (l.e.kind === "inferred" && !opt.current.inferred)) continue; const d = distToSegment(wx, wy, l.a.x, l.a.y, l.b.x, l.b.y); if (d < best) { edge = l; best = d } }
    return { node: null as N | null, edge }
  }
  const onMove = (e: React.PointerEvent) => {
    const { sx, sy, wx, wy } = world(e), d = drag.current
    if (d.kind === "pan") { if (Math.hypot(sx - d.sx, sy - d.sy) > 3) d.moved = true; view.current = { ...view.current, x: d.ox + (sx - d.sx), y: d.oy + (sy - d.sy) }; draw(); return }
    if (d.kind === "node" && d.node) { if (Math.hypot(sx - d.sx, sy - d.sy) > 3) d.moved = true; d.node.x = wx; d.node.y = wy; d.node.pin = true; alpha.current = Math.max(alpha.current, 0.25); loop(); return }
    const h = pick(wx, wy), cur = hover.current
    if (h.node !== cur.node || h.edge !== cur.edge) {
      hover.current = h; draw()
      if (h.edge) { const x = h.edge.e; setTip({ x: sx, y: sy, title: x.text || said(x.pred), body: x.evidence ? `“${x.evidence}”${x.locator ? ` · ${x.locator}` : ""}` : "", meta: x.pinned ? "Always used" : x.kind === "inferred" ? "Inferred from what you did" : x.kind === "user" ? "You said it" : x.kind }) }
      else if (h.node) setTip({ x: sx, y: sy, title: h.node.name, body: `${h.node.relations} ${h.node.relations === 1 ? "link" : "links"}${h.node.facts ? ` · ${h.node.facts} ${h.node.facts === 1 ? "fact" : "facts"}` : ""}`, meta: h.node.sub || (TYPES.find((t) => t.id === h.node!.type)?.label.replace(/s$/, "") ?? "") })
      else setTip(null)
    } else if (tip) setTip((t) => (t ? { ...t, x: sx, y: sy } : t))
  }
  const onDown = (e: React.PointerEvent) => {
    const { sx, sy, wx, wy } = world(e), h = pick(wx, wy)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = h.node ? { kind: "node", node: h.node, sx, sy, ox: 0, oy: 0, moved: false } : { kind: "pan", sx, sy, ox: view.current.x, oy: view.current.y, moved: false }
  }
  const onUp = () => {
    const d = drag.current; drag.current = { ...d, kind: "none" }
    if (d.kind === "node" && d.node) { d.node.pin = false; if (!d.moved) onOpen(d.node.id) }
  }
  const onWheel = (e: React.WheelEvent) => {
    const { sx, sy } = world(e), v = view.current, k = Math.min(4, Math.max(0.1, v.k * Math.exp(-e.deltaY * 0.0015)))
    view.current = { k, x: sx - ((sx - v.x) / v.k) * k, y: sy - ((sy - v.y) / v.k) * k }; draw()
  }

  const g = data
  const toggle = (t: EntityType) => setOff((s) => { const n = new Set(s); if (n.has(t)) n.delete(t); else n.add(t); return n })
  const count = (t: EntityType) => g?.nodes.filter((n) => n.type === t).length ?? 0
  const present = TYPES.filter((t) => count(t.id) > 0)
  const flip = (k: keyof Opts) => setOpts((o) => ({ ...o, [k]: !o[k] }))
  const box = "flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-muted"
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person or thing, and what is linked to it" aria-label="Find in the graph" className="h-8 pr-7 pl-8" />
          {q && <button type="button" aria-label="Clear" onClick={() => setQ("")} className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"><X className="size-3.5" /></button>}
        </div>
        <Select aria-label="How many to show" className="w-36" value={String(limit)} onValueChange={(v) => setLimit(Number(v))} options={[{ value: "100", label: "Show up to 100" }, { value: "250", label: "Show up to 250" }, { value: "500", label: "Show up to 500" }]} />
        <Button size="sm" variant="outline" onClick={() => { fit(); draw() }}><Maximize2 />Fit</Button>
      </div>
      <div className="flex min-h-0 flex-1 gap-3">
      <div ref={wrap} className="relative min-h-72 min-w-0 flex-1 overflow-hidden rounded-xl border bg-card text-foreground">
        <canvas ref={cv} role="img" aria-label={g ? `Graph of ${g.shown} people and things and how they relate. The People & things tab lists the same.` : "Graph"} className="touch-none cursor-grab active:cursor-grabbing"
          onPointerMove={onMove} onPointerDown={onDown} onPointerUp={onUp} onPointerLeave={() => { hover.current = { node: null, edge: null }; setTip(null); draw() }} onWheel={onWheel} />
        {tip && (
          <div className="pointer-events-none absolute z-10 max-w-64 rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md" style={{ left: Math.min(tip.x + 12, size().w - 270), top: Math.min(tip.y + 14, size().h - 70) }}>
            <div className="font-medium">{tip.title}</div>
            {tip.body && <div className="text-muted-foreground">{tip.body}</div>}
            {tip.meta && <div className="mt-0.5 text-[11px] text-muted-foreground/80">{tip.meta}</div>}
          </div>
        )}
        {error && <div className="absolute inset-0 grid place-items-center p-6 text-sm text-destructive">{error}</div>}
        {g && g.nodes.length <= 1 && !error && <div className="absolute inset-0 grid place-items-center p-6"><Empty icon={Network} title={fq ? "Nothing matches" : "Nothing learned yet"} hint={fq ? "Try another name, or clear the search." : "People, places and things appear here as Sqiril Copilot learns about you while it works."} /></div>}
      </div>
        <aside aria-label="What to show" className="hidden w-52 shrink-0 flex-col gap-3 overflow-y-auto rounded-xl border bg-card p-3 sm:flex">
          <fieldset className="grid gap-0.5">
            <legend className="mb-1 flex w-full items-center justify-between text-xs font-medium">Show
              <span className="flex gap-2 font-normal text-muted-foreground"><button type="button" className="hover:text-foreground" onClick={() => setOff(new Set())}>All</button><button type="button" className="hover:text-foreground" onClick={() => setOff(new Set(present.map((t) => t.id)))}>None</button></span>
            </legend>
            {present.length === 0 && <span className="px-1.5 text-xs text-muted-foreground">Nothing yet</span>}
            {present.map((t) => (
              <label key={t.id} className={box}>
                <input type="checkbox" className="size-3.5 accent-primary" checked={!off.has(t.id)} onChange={() => toggle(t.id)} />
                <span className="size-2 rounded-full" style={{ background: HEX[t.id] }} aria-hidden />
                <span className="flex-1 truncate">{t.label}</span>
                <span className="tabular-nums text-muted-foreground">{count(t.id)}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className="grid gap-0.5 border-t pt-3">
            <legend className="mb-1 text-xs font-medium">Details</legend>
            <label className={box}><input type="checkbox" className="size-3.5 accent-primary" checked={opts.names} onChange={() => flip("names")} />Names on dots</label>
            <label className={box}><input type="checkbox" className="size-3.5 accent-primary" checked={opts.labels} onChange={() => flip("labels")} />Words on lines</label>
            <label className={box}><input type="checkbox" className="size-3.5 accent-primary" checked={opts.inferred} onChange={() => flip("inferred")} />Inferred (dashed) lines</label>
          </fieldset>
        </aside>
      </div>
      <p className="text-xs text-muted-foreground">
        {g ? `Showing ${g.shown} of ${g.total.toLocaleString("en")} ${g.total === 1 ? "person or thing" : "people and things"}${fq ? " for this search" : ", the ones with the most going on"}.` : "Loading…"}
        {" "}Drag to move, scroll to zoom, click a dot to open it. Orange lines are always used.
      </p>
    </div>
  )
}
