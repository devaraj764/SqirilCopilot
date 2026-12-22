import { ArrowLeft, Plug } from "lucide-react"
import { useNavigate } from "react-router"

import { PageShell } from "@/components/page-shell"
import { AgentsTab } from "@/components/setup-page"
import { Button } from "@/components/ui/button"

/** /mcp: using Sqiril from a coding agent (Claude Code, Codex and so on). */
export default function CodingAgentsPage() {
  const go = useNavigate()
  return (
    <PageShell icon={Plug} title="Use Sqiril from your coding agent" description="Let Claude Code, Codex and other coding agents drive your Chrome through Sqiril Copilot. (To give the Copilot tools from other MCP servers, see MCP servers.)"
      actions={<Button size="sm" variant="ghost" onClick={() => go("/ai")}><ArrowLeft className="size-3.5" />Models & agents</Button>}><AgentsTab /></PageShell>
  )
}
