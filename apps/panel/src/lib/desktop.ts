// Only in the desktop app (Tauri): native notifications for questions that wait for the user, and the start-at-login switch.
// In a browser or the Chrome side panel none of this runs. The Rust side limits what this page may call (capabilities/default.json).
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification"
import { enable, disable, isEnabled } from "@tauri-apps/plugin-autostart"

export const isDesktop = () => "__TAURI_INTERNALS__" in window

export const autostart = { get: isEnabled, set: (on: boolean) => (on ? enable() : disable()) }

/** A notification when the Copilot needs an answer and the window is not in front. Never carries a secret question's text. */
export function watchApprovals() {
  const off = window.sqiril.onAgent(async (e) => {
    if (e.kind !== "approval" || (document.hasFocus() && !document.hidden)) return
    let a: { action?: string; question?: boolean; secret?: boolean } = {}
    try { a = JSON.parse(e.text) } catch { return }
    if (!(await isPermissionGranted()) && (await requestPermission()) !== "granted") return
    sendNotification({
      title: a.question ? "Sqiril Copilot has a question" : "Sqiril Copilot needs your approval",
      body: a.secret ? "Open Sqiril Copilot to answer." : String(a.action ?? "Open Sqiril Copilot to answer.").slice(0, 140),
    })
  })
  return off
}
