import type * as React from "react"
// Shortcut labels are written with "Ctrl" and shown as ⌘ / ⇧ / ⌥ on a Mac (the real shortcuts already use Cmd there).
export const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent)
export const kbd = (s: string) => (isMac ? s.replace(/Control\+/g, "⌃").replace(/Ctrl\+/g, "⌘").replace(/Shift\+/g, "⇧").replace(/Alt\+/g, "⌥") : s)
export const kbdNode = (n: React.ReactNode): React.ReactNode => (typeof n === "string" ? kbd(n) : n)
