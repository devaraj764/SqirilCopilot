import { Check, Copy, ThumbsDown } from "lucide-react"
import { useState } from "react"
import { Logo } from "@/components/logo"
import { cn } from "@/lib/utils"
import { Rich } from "./rich"

// An assistant reply: small avatar, and a copy button that appears on hover.
export function Reply({ text, onRateDown }: { text: string; onRateDown?: () => void }) {
  const [copied, setCopied] = useState(false)
  const [rated, setRated] = useState(false)
  return (
    <div className="group/reply relative flex min-w-0 gap-2.5">
      <Logo className="mt-0.5 size-6 shrink-0 rounded-lg ring-1 ring-border" />
      <div className={cn("min-w-0 flex-1", onRateDown ? "pr-14" : "pr-6")}><Rich text={text} /></div>
      <button type="button" aria-label="Copy reply" title="Copy reply" onClick={() => { void navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1200) }}
        className="absolute top-0 right-0 grid size-6 place-items-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus:opacity-100 group-hover/reply:opacity-100">
        {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
      </button>
      {onRateDown && (
        <button type="button" disabled={rated} aria-label="This did not do what I wanted" title={rated ? "Noted: the saved flows it used will be checked" : "This did not do what I wanted (the saved flows it used get checked)"}
          onClick={() => { setRated(true); onRateDown() }}
          className="absolute top-0 right-7 grid size-6 place-items-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus:opacity-100 disabled:text-destructive group-hover/reply:opacity-100 disabled:opacity-100">
          <ThumbsDown className="size-3.5" />
        </button>
      )}
    </div>
  )
}