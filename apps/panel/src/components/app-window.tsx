import { MessageSquare } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import "@/lib/sqiril"
import { AppScreen } from "@/components/app-screen"
import { ChatPanel } from "@/components/chat-panel"
import { param, segs } from "@/lib/route"
import type { PublicSettings } from "@/env"

// The window an app opens in: the app on the left and the Copilot on the right, side by side, like a browser with its side panel but with no browser.
// That is the desktop app's window; opened in a browser tab it shows only the app.
// The Copilot here knows which app and file are open, so "make the totals bold" needs no explaining. The divider can be dragged; the Copilot can be
// hidden for more room, and the choice is kept for the next window.
const KEY = "sqiril.appwindow.chat"
const MIN = 300
const load = (): { w: number; open: boolean } => {
  try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); if (v && Number.isFinite(v.w)) return { w: Math.max(MIN, Math.min(720, v.w)), open: v.open !== false } } catch { /* nothing saved */ }
  return { w: 390, open: true }
}

/** /app/<id> (the app) or /open/<id>?file=<ref> (a file in the app): one app's screen with the Copilot beside it. It is the window an app opens in. */
export function AppWindow() {
  const id = segs()[1] ?? ""
  const file = param("file") ?? undefined
  const [opened, setOpened] = useState<{ name: string; file?: { path: string; name: string } } | null>(null)
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  useEffect(() => {
    window.sqiril.getSettings().then(setSettings).catch(() => {})
    return window.sqiril.onSettingsPush(setSettings)
  }, [])
  const [chat, setChat] = useState(load)
  const desktop = "__TAURI_INTERNALS__" in window // the Copilot beside the app belongs to the desktop app's own window; in a browser tab there is only the app
  const save = (c: { w: number; open: boolean }) => { setChat(c); try { localStorage.setItem(KEY, JSON.stringify(c)) } catch { /* not saved */ } }
  const dragging = useRef(false)
  const widthAt = (x: number) => Math.round(Math.max(MIN, Math.min(window.innerWidth * 0.6, 720, window.innerWidth - x)))
  const context = opened
    ? `The user has the app "${opened.name}" open next to this chat${opened.file ? `, showing the file "${opened.file.name}" (${opened.file.path})` : ""}. When they talk about "this", "it" or what they can see, they mean that. Use that app's own tools to read and change it, and say what you changed.`
    : undefined

  return (
    <div className="flex h-dvh w-full overflow-hidden">
      {/* A window opened by another has no page to go back to; one shown in place (a blocked pop-up) goes back to the page it came from. */}
      <div className="h-dvh min-w-0 flex-1">
        <AppScreen key={`${id}:${file ?? ""}`} id={id} file={file} standalone onOpened={setOpened} back={window.opener ? undefined : () => history.back()} />
      </div>
      {!desktop ? null : chat.open ? (
        <>
          <div
            role="separator" aria-orientation="vertical" aria-label="Drag to resize the Copilot" tabIndex={0}
            className="w-1.5 shrink-0 cursor-col-resize bg-border transition-colors hover:bg-primary/40 focus-visible:bg-primary/40 focus-visible:outline-none"
            onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId) }} // captured, so it keeps the drag over the app's frame
            onPointerMove={(e) => { if (dragging.current) setChat((c) => ({ ...c, w: widthAt(e.clientX) })) }}
            onPointerUp={(e) => { dragging.current = false; e.currentTarget.releasePointerCapture(e.pointerId); save({ ...chat, w: widthAt(e.clientX) }) }}
            onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); save({ ...chat, w: widthAt(window.innerWidth - chat.w + (e.key === "ArrowLeft" ? -24 : 24)) }) } }}
          />
          <aside style={{ width: chat.w }} className="flex h-dvh shrink-0 flex-col bg-background">
            <ChatPanel provider={settings?.provider} models={settings?.models} context={context} onClose={() => save({ ...chat, open: false })} />
          </aside>
        </>
      ) : (
        <button
          type="button" onClick={() => save({ ...chat, open: true })} aria-label="Show the Copilot"
          className="fixed right-4 bottom-4 flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-lg hover:opacity-90"
        ><MessageSquare className="size-4" />Copilot</button>
      )}
    </div>
  )
}
