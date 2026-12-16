import { StrictMode, useEffect, useState } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import "@/lib/sqiril"
import { core } from "@/lib/core"
import { ThemeProvider } from "@/components/theme-provider"
import { ChatPanel } from "@/components/chat-panel"
import { Pairing } from "@/components/pairing"
import { UpdateBanner } from "@/components/update-banner"
import { SiteNotice } from "@/components/site-notice"
import type { NavInfo, PublicSettings } from "@/env"

// Chrome's side panel: the chat. Everything else lives in the control panel.
function SidePanel() {
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  // The page in the tab you are looking at, and what Sqiril knows about its site (the chip, the flow commands and /flows)
  const [url, setUrl] = useState("")
  const [pack, setPack] = useState<NavInfo["pack"]>(null)
  useEffect(() => {
    const read = () => chrome.tabs.query({ active: true, currentWindow: true }).then((t: { url?: string }[]) => setUrl(t[0]?.url ?? "")).catch(() => {})
    read()
    chrome.tabs.onActivated.addListener(read); chrome.tabs.onUpdated.addListener(read)
    return () => { chrome.tabs.onActivated.removeListener(read); chrome.tabs.onUpdated.removeListener(read) }
  }, [])
  const [packsTick, setPacksTick] = useState(0)
  useEffect(() => core.push("packs:changed", () => setPacksTick((n) => n + 1)), [])
  const [conn, setConn] = useState({ core: core.connected, token: core.hasToken, ext: core.extension })
  useEffect(() => core.on(() => setConn({ core: core.connected, token: core.hasToken, ext: core.extension })), [])
  useEffect(() => {
    if (conn.core) window.sqiril.getSettings().then(setSettings).catch(() => {})
    return window.sqiril.onSettingsPush(setSettings)
  }, [conn.core])
  useEffect(() => { chrome.storage.onChanged.addListener(() => setConn((c) => ({ ...c, token: core.hasToken }))) }, [])

  useEffect(() => {
    if (!conn.core || !/^https:/i.test(url)) { setPack(null); return }
    let live = true
    core.rpc("nav:pack", [url], true).then((p) => { if (live) setPack((p as NavInfo["pack"]) ?? null) }).catch(() => {})
    return () => { live = false }
  }, [conn.core, url, packsTick])

  if (!conn.core) return <Pairing hasToken={conn.token} problem={core.problem} />
  return (
    <div className="flex h-screen flex-col">
      {!conn.ext && <div className="bg-muted px-3 py-1 text-[11px] text-muted-foreground">Chrome bridge is reconnecting. The agent cannot use tabs until it is back.</div>}
      <UpdateBanner compact ready={conn.core} />
      <SiteNotice url={url} ready={conn.core} />
      <ChatPanel pack={pack} url={url} provider={settings?.provider} models={settings?.models} />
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
