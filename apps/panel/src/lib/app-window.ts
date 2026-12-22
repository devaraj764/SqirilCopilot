// An app's screen on a page of its own (a new tab in a browser, a new window in the desktop app) with only that app on it, so an editor has room and the
// control panel stays where it was. Every way into an app (its Open button, a file's Open in) goes through here.
//   /app/<id>                an app's screen
//   /open/<id>?file=<ref>    a file opened in that app: its own address, so a window for a file is never the app's own window. <ref> is a file of the
//                            Files page (my:<id> or chat:<chat>/<id>) or at:<path> of a folder the app may use, never a bare path
// The desktop app makes the window (the Rust side allows only these addresses); a browser opens a new tab.

const APP_WINDOW = /^\/(?:app|open)\/[a-z0-9][a-z0-9-]{0,39}$/

/** The address of an app's window, with the file it should open when there is one. */
export const appWindowUrl = (id: string, ref?: string) => (ref ? `/open/${encodeURIComponent(id)}?file=${encodeURIComponent(ref)}` : `/app/${encodeURIComponent(id)}`)

/** Open an app (and a file) in a new tab or window. False when it could not be made (a blocked pop-up): the caller then shows it in place. */
export function openAppWindow(id: string, ref?: string): boolean {
  const url = appWindowUrl(id, ref)
  if (!APP_WINDOW.test(url.split("?")[0])) return false
  const w = window.open(url, `sqiril-app-${id}-${ref ?? ""}`) // no window features: a browser makes a tab, not a pop-up
  return !!w
}
