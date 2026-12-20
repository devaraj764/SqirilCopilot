// An app's screen in a window of its own, so an editor has room and the control panel stays where it was.
//   /app/<id>                an app's screen
//   /app/<id>?file=my:<id>   the same, told to open one file of the Files page (my:<id> or chat:<chat>/<id>, never a path)
// The desktop app makes the window (the Rust side allows only these addresses); a browser opens a pop-up window.

const APP_WINDOW = /^\/app\/[a-z0-9][a-z0-9-]{0,39}$/

/** The address of an app's window, with the file it should open when there is one. */
export const appWindowUrl = (id: string, ref?: string) => `/app/${encodeURIComponent(id)}${ref ? `?file=${encodeURIComponent(ref)}` : ""}`

/** Open an app (and a file) in a new window. False when the window could not be made (a blocked pop-up): the caller then shows it in place. */
export function openAppWindow(id: string, ref?: string): boolean {
  const url = appWindowUrl(id, ref)
  if (!APP_WINDOW.test(url.split("?")[0])) return false
  const w = window.open(url, `sqiril-app-${id}-${ref ?? ""}`, "popup=yes,width=1280,height=860")
  return !!w
}
