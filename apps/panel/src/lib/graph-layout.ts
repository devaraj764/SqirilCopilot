// Where each node of the memory graph sits on the canvas. A small force layout, kept free of the screen so it can be tested:
// every node pushes the others away, every relation pulls its two ends together, and a weak pull toward the middle keeps the pieces in view.
// Nothing here is random, so the same graph always settles the same way and a node does not jump when the view reloads.

export interface LNode { id: number; x: number; y: number; vx: number; vy: number; r: number; pin: boolean }
export interface LLink { a: LNode; b: LNode; len?: number }

const REPEL = 2600, SPRING = 0.05, GRAVITY = 0.014, DAMP = 0.8, GAP = 16

/** A rest length for each link that grows with how busy its two ends are, so a hub's many neighbours spread out instead of piling up. */
export function spread(links: LLink[]): void {
  const deg = new Map<number, number>()
  for (const { a, b } of links) { deg.set(a.id, (deg.get(a.id) ?? 0) + 1); deg.set(b.id, (deg.get(b.id) ?? 0) + 1) }
  for (const l of links) l.len = 56 + l.a.r + l.b.r + 7 * Math.sqrt(Math.max(deg.get(l.a.id) ?? 1, deg.get(l.b.id) ?? 1))
}

/** Start positions on a spiral, the first node (You) in the middle. */
export function seed(n: number): { x: number; y: number }[] {
  return Array.from({ length: n }, (_, i) => { const a = i * 2.399963, d = 34 * Math.sqrt(i); return { x: Math.cos(a) * d, y: Math.sin(a) * d } })
}

/** One step of the simulation; alpha (1 down to 0) says how much the nodes may still move. */
export function step(nodes: LNode[], links: LLink[], alpha: number): void {
  const n = nodes.length
  for (let i = 0; i < n; i++) {
    const a = nodes[i]
    for (let j = i + 1; j < n; j++) {
      const b = nodes[j]
      let dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy
      if (d2 < 0.01) { dx = ((i * 7 + j) % 5) - 2 || 1; dy = ((i + j * 3) % 5) - 2 || 1; d2 = dx * dx + dy * dy } // two on the same spot: split along a fixed direction
      const d = Math.sqrt(d2), min = a.r + b.r + GAP
      let f = (REPEL * alpha) / d2
      if (d < min) f += (min - d) * 0.5 // never overlap
      f = Math.min(f, 60)
      const fx = (dx / d) * f, fy = (dy / d) * f
      a.vx -= fx; a.vy -= fy; b.vx += fx; b.vy += fy
    }
  }
  for (const { a, b, len } of links) {
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 1
    const f = (d - (len ?? 64 + a.r + b.r)) * SPRING * alpha
    const fx = (dx / d) * f, fy = (dy / d) * f
    a.vx += fx; a.vy += fy; b.vx -= fx; b.vy -= fy
  }
  for (const p of nodes) {
    p.vx -= p.x * GRAVITY * alpha; p.vy -= p.y * GRAVITY * alpha
    p.vx *= DAMP; p.vy *= DAMP
    if (!p.pin) { p.x += p.vx; p.y += p.vy } else { p.vx = 0; p.vy = 0 }
  }
}

/** Run the simulation to rest, without drawing. */
export function settle(nodes: LNode[], links: LLink[], ticks = 260): void {
  let alpha = 1
  for (let t = 0; t < ticks; t++) { step(nodes, links, alpha); alpha *= 0.982 }
}

/** The box around the nodes (with their radii): the view is fitted to it. */
export function bounds(nodes: LNode[]): { x0: number; y0: number; x1: number; y1: number } {
  if (!nodes.length) return { x0: -1, y0: -1, x1: 1, y1: 1 }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of nodes) { x0 = Math.min(x0, p.x - p.r); y0 = Math.min(y0, p.y - p.r); x1 = Math.max(x1, p.x + p.r); y1 = Math.max(y1, p.y + p.r) }
  return { x0, y0, x1, y1 }
}

/** The distance from a point to a line segment: how close a pointer is to an edge. */
export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}
