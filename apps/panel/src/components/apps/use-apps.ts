import { useCallback, useEffect, useMemo, useState } from "react"

import { useCloudStatus } from "@/components/cloud-status"
import { rpc, type AppRow, type Item, type ListApp, type Soon, type Src } from "@/components/apps/common"

/** The apps the core knows (installed ones and ones that come with Sqiril) and the list from the site, put together as tiles. Both the Apps page and an app's own page read it. */
export function useApps() {
  const [rows, setRows] = useState<AppRow[]>([])
  const [rowsReady, setRowsReady] = useState(false)
  const [listed, setListed] = useState<ListApp[] | null>(null)
  const [listErr, setListErr] = useState("")
  const [soon, setSoon] = useState<Soon[]>([])
  const cloud = useCloudStatus()
  const load = useCallback(() => rpc<AppRow[]>("apps:list").then((r) => { setRows(r); setRowsReady(true) }).catch(() => setRowsReady(true)), [])
  // The list is read from the site each time. `blank`: show the loading placeholders while it is read, never the list from before (a reload after your own
  // install or removal keeps the page as it is and swaps in the new list, so an open app page does not close under you).
  const loadList = useCallback((blank = true) => {
    setListErr("")
    if (blank) { setListed(null); setSoon([]) }
    return rpc<{ ok: boolean; error?: string; apps?: ListApp[]; soon?: Soon[] }>("apps:registry").then((r) => { if (r.ok) { setListed(r.apps ?? []); setSoon(r.soon ?? []) } else { setListed([]); setSoon([]); setListErr(r.error ?? "The list of apps could not be read.") } }).catch(() => { setListed([]); setSoon([]); setListErr("The list of apps could not be read.") })
  }, [])
  useEffect(() => { void load(); void loadList() }, [load, loadList])
  useEffect(() => { if (cloud.s?.live && listErr) void loadList() }, [cloud.s?.live]) // eslint-disable-line react-hooks/exhaustive-deps
  const changed = useCallback(() => { void load(); void loadList(false) }, [load, loadList])

  const { installed, available } = useMemo(() => {
    const onList = new Map((listed ?? []).map((a) => [a.id, a]))
    const builtIn = new Set(rows.filter((r) => r.source === "catalog").map((r) => r.id))
    const installed: Item[] = rows.filter((r) => r.installed && !r.toolsOnly && !onList.get(r.id)?.toolsOnly).map((r) => {
      const l = onList.get(r.id)
      return { ...r, key: r.id, size: l?.size, src: (r.source === "registry" ? { registry: r.id } : { id: r.id }) as Src, row: r, update: r.updateAvailable ? r.version : l?.updateAvailable ? l.version : undefined }
    })
    const available: Item[] = [
      ...rows.filter((r) => !r.installed && r.source === "catalog" && !r.toolsOnly).map((r) => ({ ...r, key: r.id, src: { id: r.id } as Src })),
      ...(listed ?? []).filter((a) => !a.installed && !builtIn.has(a.id) && !a.toolsOnly).map((a) => ({ ...a, key: a.id, src: { registry: a.id } as Src })),
    ]
    return { installed, available }
  }, [rows, listed])

  return { installed, available, soon, listed, listErr, ready: rowsReady && listed !== null, cloud, changed, loadList }
}
