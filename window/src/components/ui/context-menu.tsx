import * as React from "react"
import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu"
import { cn } from "cn"

export type CtxItem = { label: string; icon?: React.ComponentType<{ className?: string }>; onSelect: () => void; destructive?: boolean; disabled?: boolean } | "separator"

/** Right-click menu in the app's theme: <Ctx items={[{ label: "Delete", icon: Trash2, onSelect }]}><div/></Ctx> */
function Ctx({ items, children }: { items: CtxItem[]; children: React.ReactElement }) {
  return (
    <ContextMenuPrimitive.Root>
      <ContextMenuPrimitive.Trigger render={children} />
      <ContextMenuPrimitive.Portal>
        <ContextMenuPrimitive.Positioner className="isolate z-50">
          <ContextMenuPrimitive.Popup data-slot="context-menu-content"
            className="min-w-44 origin-(--transform-origin) rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0">
            {items.map((it, i) => it === "separator"
              ? <ContextMenuPrimitive.Separator key={i} className="-mx-1 my-1 h-px bg-border" />
              : (
                <ContextMenuPrimitive.Item key={i} disabled={it.disabled} onClick={it.onSelect}
                  className={cn("flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-xs outline-none select-none data-[highlighted]:bg-muted data-[disabled]:opacity-50",
                    it.destructive && "text-destructive")}>
                  {it.icon && <it.icon className="size-3.5 shrink-0" />}
                  {it.label}
                </ContextMenuPrimitive.Item>
              ))}
          </ContextMenuPrimitive.Popup>
        </ContextMenuPrimitive.Positioner>
      </ContextMenuPrimitive.Portal>
    </ContextMenuPrimitive.Root>
  )
}

export { Ctx }
