import { StrictMode, useEffect, useState } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import "@/lib/sqiril"
import { core } from "@/lib/core"
import { ThemeProvider } from "@/components/theme-provider"
import { ChatPanel } from "@/components/chat-panel"
import { Pairing } from "@/components/pairing"
import type { PublicSettings } from "@/env"

// Chrome's side panel: the chat. Everything else lives in the control panel.
function SidePanel() {
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [conn, setConn] = useState({ core: core.connected, token: core.hasToken, ext: core.extension })
  useEffect(() => core.on(() => setConn({ core: core.connected, token: core.hasToken, ext: core.extension })), [])
  useEffect(() => {
    if (conn.core) window.sqiril.getSettings().then(setSettings).catch(() => {})
    return window.sqiril.onSettingsPush(setSettings)
  }, [conn.core])
  useEffect(() => { chrome.storage.onChanged.addListener(() => setConn((c) => ({ ...c, token: core.hasToken }))) }, [])

  if (!conn.core) return <Pairing hasToken={conn.token} problem={core.problem} />
  return (
    <div className="flex h-screen flex-col">
      {!conn.ext && <div className="bg-muted px-3 py-1 text-[11px] text-muted-foreground">Chrome bridge is reconnecting. The agent cannot use tabs until it is back.</div>}
      <ChatPanel pack={null} provider={settings?.provider} models={settings?.models} />
    </div>
  )
}
declare const chrome: any

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <SidePanel />
    </ThemeProvider>
  </StrictMode>
)
