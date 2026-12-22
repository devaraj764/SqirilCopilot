import { useNavigate } from "react-router"

import { SettingsPanel } from "@/components/settings-panel"

/** /ai: the models and coding agents. */
export default function ModelsPage() {
  const go = useNavigate()
  return <SettingsPanel section="ai" onClose={() => go("/")} onSaved={() => {}} onDirty={() => {}} />
}
