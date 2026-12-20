import { createContext, useCallback, useContext, useEffect, useState } from "react"
import { core } from "@/lib/core"
import { appWindowUrl, openAppWindow } from "@/lib/app-window"

// "Open in <app>" for a file, and "Install <app> to edit" when the app that edits it is on the Sqiril apps list but not installed. The Files page only
// views files; changing one is the job of an app, so these two buttons are how a person gets to an editor. Both lists are read from the core each time
// a page that offers them is shown (the apps list comes from the Sqiril site: what each app opens is part of it). Opening goes to the app's own tab or
// window (lib/app-window), with only that app on it.

export type ScreenApp = { id: string; name: string; opens: string[] }
/** An app on the Sqiril apps list that is not installed and opens some kinds of file. */
export type Offer = { id: string; name: string; opens: string[] }
type Row = { id: string; name: string; on: boolean; error?: string; withdrawn?: string; screen?: { opens: string[] } | null }
type Listed = { id: string; name: string; opens?: string[]; toolsOnly?: boolean }
type Reply = { ok: boolean; error?: string; apps?: Listed[]; preview?: { name: string; defaultFolders: string[]; needsFolders: boolean } }
export type OpenIn = { open: ScreenApp[]; offers: Offer[]; reload: () => void }

const NONE: OpenIn = { open: [], offers: [], reload: () => {} }
const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>

export function useScreenApps(): OpenIn {
  const [state, setState] = useState<Omit<OpenIn, "reload">>({ open: [], offers: [] })
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let live = true
    Promise.all([rpc<Row[]>("apps:list").catch(() => [] as Row[]), rpc<Reply>("apps:registry").catch(() => ({ ok: false }) as Reply)]).then(([rows, site]) => {
      if (!live) return
      const open = rows.filter((a) => a.on && !a.error && !a.withdrawn && a.screen).map((a) => ({ id: a.id, name: a.name, opens: a.screen!.opens }))
      const have = new Set(rows.map((a) => a.id)) // installed, on or off: an app that is switched off is not offered again
      const offers = (site.ok ? site.apps ?? [] : []).filter((a) => !a.toolsOnly && !have.has(a.id) && a.opens?.length).map((a) => ({ id: a.id, name: a.name, opens: a.opens! }))
      setState({ open, offers })
    })
    return () => { live = false }
  }, [again])
  return { ...state, reload: useCallback(() => setAgain((n) => n + 1), []) }
}

export const ScreenAppsContext = createContext<OpenIn>(NONE)
/** The installed apps that open this file, and the ones that could be installed to open it, from the lists a page provided. */
export const useOpenersFor = (name: string | undefined) => {
  const all = useContext(ScreenAppsContext)
  const ext = /\.[^./\\]+$/.exec(name ?? "")?.[0].toLowerCase()
  return { open: ext ? all.open.filter((a) => a.opens.includes(ext)) : [], offers: ext ? all.offers.filter((a) => a.opens.includes(ext)) : [], reload: all.reload }
}

/** Open one file of the Files page (by its ref) in an app: a tab or window with only that app. Where one cannot be made (a blocked pop-up) the app takes this page over. */
export const openFileIn = (a: { id: string }, ref: string) => { if (!openAppWindow(a.id, ref)) window.location.assign(appWindowUrl(a.id, ref)) }

const niceFolder = (f: string) => (/[\\/]my-files$/.test(f) ? "My files" : /[\\/]made-files$/.test(f) ? "the files the Copilot made" : f)

/** Install an app from the Sqiril apps list, then open the file in it. It asks first (an app is a program that can open and change files in the folders it is
 *  given), gives it the folders behind the Files page and your Documents and Downloads, and returns a sentence only when it did not work. */
export async function installAndOpen(o: Offer, ref: string, reload: () => void): Promise<string> {
  const pv = await rpc<Reply>("apps:preview", { registry: o.id }).catch(() => ({ ok: false }) as Reply)
  if (!pv.ok || !pv.preview) return pv.error ?? `Could not read ${o.name} from the apps list.`
  const folders = pv.preview.needsFolders ? pv.preview.defaultFolders : []
  if (pv.preview.needsFolders && !folders.length) return "No folder was found to give it. Install it from the Apps page, with From a folder."
  if (!window.confirm(`Install ${pv.preview.name}?\n\nIt is a program from the Sqiril apps list. It will be able to open and change files in ${folders.length ? folders.map(niceFolder).join(", ") : "no folders"}. Each change it makes can be undone, and you can remove it any time from the Apps page.\n\nThen this file opens in it.`)) return ""
  const r = await rpc<Reply>("apps:install", { registry: o.id }, folders).catch(() => ({ ok: false }) as Reply)
  if (!r.ok) return r.error ?? `${pv.preview.name} could not be installed.`
  reload()
  openFileIn(o, ref)
  return ""
}
