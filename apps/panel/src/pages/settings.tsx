import { useNavigate } from "react-router"

import { SettingsPanel } from "@/components/settings-panel"

/** /settings: general settings. */
export default function SettingsPage() {
  const go = useNavigate()
  return <SettingsPanel section="general" onClose={() => go("/")} onSaved={() => {}} onDirty={() => {}} />
}
