import * as React from "react"
import { Select as S } from "@base-ui/react/select"
import { Check, ChevronsUpDown } from "lucide-react"
import { cn } from "cn"

// shadcn-style select on Base UI. Use it instead of a native <select>:
//   <Select value={v} onValueChange={setV} options={[{ value: "a", label: "A" }]} />
// or compose the parts (SelectRoot, SelectTrigger, SelectValue, SelectContent, SelectItem) for custom rows.
const SelectRoot = S.Root
const SelectValue = S.Value

function SelectTrigger({ className, size = "default", children, ...p }: React.ComponentProps<typeof S.Trigger> & { size?: "sm" | "default" }) {
  return (
    <S.Trigger data-slot="select-trigger" className={cn("flex w-fit min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-2.5 text-sm whitespace-nowrap outline-none select-none focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[popup-open]:ring-[3px] data-[popup-open]:ring-ring/30 [&_svg]:pointer-events-none [&_svg]:shrink-0", size === "sm" ? "h-7 text-xs" : "h-9", className)} {...p}>
      {children}
      <S.Icon><ChevronsUpDown className="size-3.5 text-muted-foreground" /></S.Icon>
    </S.Trigger>
  )
}

function SelectContent({ className, children, ...p }: React.ComponentProps<typeof S.Popup>) {
  return (
    <S.Portal>
      <S.Positioner sideOffset={4} className="isolate z-50 outline-none">
        <S.Popup data-slot="select-content" className={cn("max-h-(--available-height) min-w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg outline-none transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0", className)} {...p}>
          <S.List>{children}</S.List>
        </S.Popup>
      </S.Positioner>
    </S.Portal>
  )
}

function SelectItem({ className, children, ...p }: React.ComponentProps<typeof S.Item>) {
  return (
    <S.Item data-slot="select-item" className={cn("relative flex cursor-default items-center gap-2 rounded-lg py-1.5 pr-8 pl-2.5 text-sm outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted", className)} {...p}>
      <S.ItemText>{children}</S.ItemText>
      <S.ItemIndicator className="absolute right-2.5 grid size-4 place-items-center"><Check className="size-4" /></S.ItemIndicator>
    </S.Item>
  )
}

type Opt<V extends string | number> = { value: V; label: React.ReactNode; disabled?: boolean }

/** The everyday select: value, options, onValueChange. */
function Select<V extends string | number>({ value, onValueChange, options, placeholder, size, disabled, className, "aria-label": ariaLabel }: { value: V; onValueChange: (v: V) => void; options: Opt<V>[]; placeholder?: string; size?: "sm" | "default"; disabled?: boolean; className?: string; "aria-label"?: string }) {
  return (
    <SelectRoot value={value} onValueChange={(v) => v !== null && onValueChange(v as V)} items={options.map((o) => ({ value: o.value, label: o.label }))} disabled={disabled}>
      <SelectTrigger size={size} className={className} aria-label={ariaLabel}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        {options.map((o) => <SelectItem key={String(o.value)} value={o.value} disabled={o.disabled}>{o.label}</SelectItem>)}
      </SelectContent>
    </SelectRoot>
  )
}

export { Select, SelectRoot, SelectTrigger, SelectValue, SelectContent, SelectItem }
