import type { LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

/** One page of the control panel: an icon tile, a title and a line of help, optional actions, then the content. */
export function PageShell({ icon: Icon, title, description, actions, wide, full, children }: {
  icon: LucideIcon; title: string; description?: string; actions?: React.ReactNode; wide?: boolean; full?: boolean; children: React.ReactNode
}) {
  return (
    <div className={cn("rise mx-auto flex w-full flex-col gap-6 px-8 py-8", full ? "max-w-none" : wide ? "max-w-6xl" : "max-w-4xl")}>
      <header className="flex items-start gap-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15"><Icon className="size-5" /></span>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  )
}
