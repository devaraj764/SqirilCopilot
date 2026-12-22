import { ArrowUpCircle } from "lucide-react"

import { MaintenancePanel } from "@/components/maintenance-panel"
import { PageShell } from "@/components/page-shell"

/** /updates: a new version, moving the Brain to another computer, problem reports. */
export default function UpdatesPage() {
  return <PageShell icon={ArrowUpCircle} title="Updates and data" description="Check for a new version, move your Brain to another computer, and send problem reports."><MaintenancePanel /></PageShell>
}
