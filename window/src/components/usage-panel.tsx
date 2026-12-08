import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import type { UsageSummary } from "@/env"
import { fmtCost, fmtTokens } from "@/lib/usage"

export function UsagePanel() {
  const [u, setU] = useState<UsageSummary | null>(null)
  const load = () => window.sqiril.usageGet().then(setU).catch(() => {})
  useEffect(() => { load() }, [])
  if (!u) return null
  const rows = [["Today", u.today], ["Last 7 days", u.week], ["Last 30 days", u.month]] as const
  return (
    <div className="grid gap-3">
      <div className="overflow-hidden rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr><th className="px-3 py-2 text-left font-medium"></th><th className="px-3 py-2 text-right font-medium">Sent</th><th className="px-3 py-2 text-right font-medium">Received</th><th className="px-3 py-2 text-right font-medium">Cached</th><th className="px-3 py-2 text-right font-medium">Cost</th></tr>
          </thead>
          <tbody>
            {rows.map(([label, t]) => (
              <tr key={label} className="border-t">
                <td className="px-3 py-2">{label}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtTokens(t.input)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtTokens(t.output)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtTokens(t.cached)}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">{fmtCost(t.cost, t.partial && t.cost <= 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {u.models.length > 0 && (
        <div className="grid gap-1 text-xs text-muted-foreground">
          {u.models.map((m) => <div key={m.provider + m.model} className="flex justify-between"><span>{m.model}</span><span className="tabular-nums">{fmtTokens(m.tokens)} tokens{m.cost > 0 ? ` · ${fmtCost(m.cost)}` : ""}</span></div>)}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        “Cached” is text the AI re-read at a discount. API costs are estimates from list prices. Claude Code reports its own cost. Codex and models without a known price show tokens only, and you may pay nothing per token if you use a subscription. Background learning with Claude Code or Codex isn't counted.
      </p>
      <div><Button variant="ghost" size="sm" onClick={async () => { if (window.confirm("Reset usage totals?")) { await window.sqiril.usageReset(); load() } }}>Reset totals</Button></div>
    </div>
  )
}
