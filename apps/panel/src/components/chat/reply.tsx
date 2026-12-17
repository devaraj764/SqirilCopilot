import { Check, Copy } from "lucide-react"
import { useState } from "react"
import { Logo } from "@/components/logo"
import { Rich } from "./rich"

// An assistant reply: small avatar, and a copy button that appears on hover.
export function Reply({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="group/reply relative flex min-w-0 gap-2.5">
      <Logo className="mt-0.5 size-6 shrink-0 rounded-lg ring-1 ring-border" />
      <div className="min-w-0 flex-1 pr-6"><Rich text={text} /></div>
      <button type="button" aria-label="Copy reply" title="Copy reply" onClick={() => { void navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1200) }}
        className="absolute top-0 right-0 grid size-6 place-items-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus:opacity-100 group-hover/reply:opacity-100">
        {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
      </button>
    </div>
  )
}