import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import type { Paged } from "@/env"
import { Button } from "@/components/ui/button"

const CHUNK = 200

export interface PagedList<T> { rows: T[]; total: number; loading: boolean; failed: boolean; hasMore: boolean; more: () => void }

/**
 * A list that can be very large, read a page at a time. `key` names what is being listed (a tab, a filter): a new key starts again
 * from the first page. `tick` is a number that changes when the data may have changed: the pages already loaded are then read again
 * (so the list does not jump), but nothing that was not asked for is loaded. `idOf` drops a row that two pages both returned.
 */
export function usePaged<T>(fetchPage: (offset: number, limit: number) => Promise<Paged<T>>, key: string, tick: number, idOf: (t: T) => string | number, size = 40): PagedList<T> {
  const [state, setState] = useState<{ rows: T[]; total: number; loading: boolean; failed: boolean }>({ rows: [], total: 0, loading: true, failed: false })
  const gen = useRef(0), busy = useRef(false), rowsRef = useRef<T[]>([]), fetchRef = useRef(fetchPage), idRef = useRef(idOf)
  fetchRef.current = fetchPage; idRef.current = idOf
  rowsRef.current = state.rows

  const merge = (a: T[], b: T[]) => { const seen = new Set(a.map(idRef.current)); return [...a, ...b.filter((x) => !seen.has(idRef.current(x)))] }

  // A new thing to list: start over.
  useEffect(() => {
    const g = ++gen.current
    busy.current = true
    rowsRef.current = []
    setState({ rows: [], total: 0, loading: true, failed: false })
    fetchRef.current(0, size).then((p) => { if (g === gen.current) setState({ rows: p.rows, total: p.total, loading: false, failed: false }) },
      () => { if (g === gen.current) setState((s) => ({ ...s, loading: false, failed: true })) }).finally(() => { if (g === gen.current) busy.current = false })
  }, [key, size])

  // The data may have changed: read what is already shown again, in chunks.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    const have = rowsRef.current.length
    if (!have) return
    const g = gen.current
    ;(async () => {
      try {
        let rows: T[] = [], total = 0
        for (let o = 0; o < have; o += CHUNK) { const p = await fetchRef.current(o, Math.min(CHUNK, have - o)); rows = merge(rows, p.rows); total = p.total; if (g !== gen.current) return }
        if (g === gen.current) setState((s) => ({ ...s, rows, total }))
      } catch { /* the next change reads again */ }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick])

  const more = useCallback(() => {
    if (busy.current) return
    const g = gen.current, offset = rowsRef.current.length
    busy.current = true
    setState((s) => ({ ...s, loading: true }))
    fetchRef.current(offset, size).then((p) => { if (g === gen.current) setState((s) => ({ rows: merge(s.rows, p.rows), total: p.total, loading: false, failed: false })) },
      () => { if (g === gen.current) setState((s) => ({ ...s, loading: false, failed: true })) }).finally(() => { if (g === gen.current) busy.current = false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size])

  return { rows: state.rows, total: state.total, loading: state.loading, failed: state.failed, hasMore: state.rows.length < state.total, more }
}

/** The end of a paged list: loads the next page as it scrolls into view, with a button for anyone who prefers to press it. */
export function LoadMore({ list, noun = "more" }: { list: PagedList<unknown>; noun?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const { hasMore, loading, failed, more, rows, total } = list
  useEffect(() => {
    const el = ref.current
    if (!el || !hasMore || loading || failed) return
    const io = new IntersectionObserver((e) => { if (e[0]?.isIntersecting) more() }, { rootMargin: "600px" })
    io.observe(el)
    return () => io.disconnect()
  }, [hasMore, loading, failed, more, rows.length])
  if (!hasMore && !loading && !failed) return null
  return (
    <div ref={ref} className="flex min-h-10 items-center justify-center gap-2 py-2 text-xs text-muted-foreground">
      {loading ? <><Loader2 className="size-3.5 animate-spin" />Loading…</>
        : failed ? <><span>Could not load.</span><Button variant="outline" size="sm" onClick={more}>Try again</Button></>
        : <Button variant="ghost" size="sm" onClick={more}>Show {noun} ({(total - rows.length).toLocaleString()} left)</Button>}
    </div>
  )
}

/** Wrap each row of a long list: the browser skips drawing the ones that are off screen. */
export const lazyRowSm = "[content-visibility:auto] [contain-intrinsic-size:auto_36px]"
export const lazyRow = "[content-visibility:auto] [contain-intrinsic-size:auto_76px]"
