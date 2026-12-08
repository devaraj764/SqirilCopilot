import { kbdNode } from "@/lib/keys"
import * as React from "react"
import { Menu as M } from "@base-ui/react/menu"
import { Check, ChevronRight } from "lucide-react"
import { cn } from "cn"

// shadcn-style dropdown menu on Base UI: <DropdownMenu><DropdownMenuTrigger/><DropdownMenuContent>…</DropdownMenuContent></DropdownMenu>
const DropdownMenu = M.Root
const DropdownMenuTrigger = M.Trigger
const DropdownMenuSub = M.SubmenuRoot

const popup = "w-max min-w-52 max-w-[calc(100vw-1rem)] max-h-[calc(100vh-1rem)] overflow-y-auto origin-(--transform-origin) rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg outline-none transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0"
const row = "flex cursor-default whitespace-nowrap items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none data-[highlighted]:bg-muted data-[disabled]:pointer-events-none data-[disabled]:opacity-50"

function DropdownMenuContent({ className, align = "end", side = "bottom", sideOffset = 6, ...p }: React.ComponentProps<typeof M.Popup> & { align?: "start" | "center" | "end"; side?: "top" | "bottom" | "left" | "right"; sideOffset?: number }) {
  return (
    <M.Portal>
      <M.Positioner align={align} side={side} sideOffset={sideOffset} className="isolate z-50">
        <M.Popup data-slot="dropdown-menu-content" className={cn(popup, className)} {...p} />
      </M.Positioner>
    </M.Portal>
  )
}

function DropdownMenuItem({ className, destructive, ...p }: React.ComponentProps<typeof M.Item> & { destructive?: boolean }) {
  return <M.Item data-slot="dropdown-menu-item" className={cn(row, destructive && "text-destructive", className)} {...p} />
}

function DropdownMenuCheckboxItem({ className, children, ...p }: React.ComponentProps<typeof M.CheckboxItem>) {
  return (
    <M.CheckboxItem className={cn(row, "pl-8", className)} {...p}>
      <span className="absolute left-2.5 grid size-4 place-items-center"><M.CheckboxItemIndicator><Check className="size-4" /></M.CheckboxItemIndicator></span>
      {children}
    </M.CheckboxItem>
  )
}

function DropdownMenuSubTrigger({ className, children, ...p }: React.ComponentProps<typeof M.SubmenuTrigger>) {
  return <M.SubmenuTrigger className={cn(row, "data-[popup-open]:bg-muted", className)} {...p}>{children}<ChevronRight className="ml-auto size-4 text-muted-foreground" /></M.SubmenuTrigger>
}

function DropdownMenuSubContent(p: React.ComponentProps<typeof DropdownMenuContent>) {
  return <DropdownMenuContent align="start" side="left" sideOffset={-2} {...p} />
}

const DropdownMenuSeparator = ({ className, ...p }: React.ComponentProps<typeof M.Separator>) => <M.Separator className={cn("-mx-1 my-1 h-px bg-border", className)} {...p} />
const DropdownMenuShortcut = ({ className, children, ...p }: React.ComponentProps<"span">) => <span className={cn("ml-auto pl-6 text-xs text-muted-foreground", className)} {...p}>{kbdNode(children)}</span>
const DropdownMenuLabel = ({ className, ...p }: React.ComponentProps<"div">) => <div className={cn("px-2.5 py-1.5 text-xs font-medium text-muted-foreground", className)} {...p} />

export { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuCheckboxItem, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuLabel }
