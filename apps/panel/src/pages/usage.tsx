import { BarChart3 } from "lucide-react"

import { PageShell } from "@/components/page-shell"
import { Card, CardContent } from "@/components/ui/card"
import { UsagePanel } from "@/components/usage-panel"

/** /usage: the tokens the Copilot used, and how many of them counted. */
export default function UsagePage() {
  return <PageShell icon={BarChart3} title="Usage" description="How many tokens the copilot has used, and how many of them counted."><Card><CardContent><UsagePanel /></CardContent></Card></PageShell>
}
