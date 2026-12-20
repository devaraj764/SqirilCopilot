import { AppScreen } from "@/components/app-screen"
import { param, segs } from "@/lib/route"

/** /app/<id>[?file=<ref>]: one app's screen as the whole window, with no menu around it. It is the window an app opens in. */
export function AppWindow() {
  const id = segs()[1] ?? ""
  const file = param("file") ?? undefined
  // A window opened by another has no page to go back to; one shown in place (a blocked pop-up) goes back to the page it came from.
  return <AppScreen key={`${id}:${file ?? ""}`} id={id} file={file} standalone back={window.opener ? undefined : () => history.back()} />
}
