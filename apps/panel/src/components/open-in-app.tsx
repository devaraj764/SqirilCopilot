import { createContext, useContext, useEffect, useState } from "react"
import { core } from "@/lib/core"
import { appWindowUrl, openAppWindow } from "@/lib/app-window"

// "Open in <app>": the installed apps that are switched on and have a screen, and what kinds of file each opens. Read from the core each time a page
// that offers it is shown. Opening goes to the app's own tab or window (lib/app-window), with only that app on it.

export type ScreenApp = { id: string; name: string; opens: string[] }
type Row = { id: string; name: string; on: boolean; error?: string; withdrawn?: string; screen?: { opens: string[] } | null }

export function useScreenApps(): ScreenApp[] {
  const [list, setList] = useState<ScreenApp[]>([])
  useEffect(() => {
    let live = true
    ;(core.rpc("apps:list", [], true) as Promise<Row[]>)
      .then((rows) => live && setList(rows.filter((a) => a.on && !a.error && !a.withdrawn && a.screen).map((a) => ({ id: a.id, name: a.name, opens: a.screen!.opens }))))
      .catch(() => live && setList([]))
    return () => { live = false }
  }, [])
  return list
}

export const ScreenAppsContext = createContext<ScreenApp[]>([])
/** The apps that open this file (by its kind), from the list a page provided. */
export const useOpenersFor = (name: string | undefined) => {
  const all = useContext(ScreenAppsContext)
  const ext = /\.[^./\\]+$/.exec(name ?? "")?.[0].toLowerCase()
  return ext ? all.filter((a) => a.opens.includes(ext)) : []
}

/** Open one file of the Files page (by its ref) in an app: a tab or window with only that app. Where one cannot be made (a blocked pop-up) the app takes this page over. */
export const openFileIn = (a: { id: string }, ref: string) => { if (!openAppWindow(a.id, ref)) window.location.assign(appWindowUrl(a.id, ref)) }
