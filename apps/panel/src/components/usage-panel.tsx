import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import type { UsageSummary } from "@/env"
import { fmtTokens } from "@/lib/usage"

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
            <tr><th className="px-3 py-2 text-left font-medium"></th><th className="px-3 py-2 text-right font-medium">Sent</th><th className="px-3 py-2 text-right font-medium">Received</th><th className="px-3 py-2 text-right font-medium">Cached</th><th className="px-3 py-2 text-right font-medium" title="New text, what the AI wrote, and text added to its cache. Text it re-reads from the cache is cheap and left out.">Costed tokens</th></tr>
          </thead>
          <tbody>
            {rows.map(([label, t]) => (
              <tr key={label} className="border-t">
                <td className="px-3 py-2">{label}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtTokens(t.input)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtTokens(t.output)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtTokens(t.cached)}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">{fmtTokens(t.costed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {u.models.length > 0 && (
        <div className="grid gap-1 text-xs text-muted-foreground">
          {u.models.map((m) => <div key={m.provider + m.model} className="flex justify-between"><span>{m.model}</span><span className="tabular-nums">{fmtTokens(m.costed)} costed tokens</span></div>)}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        “Cached” is text the AI re-read at a discount. “Costed tokens” are the ones that count: new text, what the AI wrote, and text added to its cache. Background learning with Claude Code or Codex isn't counted.
      </p>
      <div><Button variant="ghost" size="sm" onClick={async () => { if (window.confirm("Reset usage totals?")) { await window.sqiril.usageReset(); load() } }}>Reset totals</Button></div>
    </div>
  )
}
