import { FileTile } from "@/components/file-viewer"
import { cn } from "@/lib/utils"
import { sizeLabel } from "./attachments"

export type SavedFile = { ref: string; name: string; size: number; at: number; from: string; note: string }

/** The list that opens when "@" is typed in the message box: files already in Sqiril (My files, earlier chats, files the Copilot made). */
export function FilePicker({ items, loaded, pick, onPick, onHover }: { items: SavedFile[]; loaded: boolean; pick: number; onPick: (f: SavedFile) => void; onHover: (i: number) => void }) {
  return (
    <div role="listbox" aria-label="Saved files" className="animate-in fade-in slide-in-from-bottom-2 absolute right-3 bottom-[calc(100%-0.5rem)] left-3 z-20 origin-bottom rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg duration-150">
      {!loaded ? <p className="px-2 py-2 text-xs text-muted-foreground">Looking for your files…</p>
        : !items.length ? <p className="px-2 py-2 text-xs text-muted-foreground">No saved file matches. Files from My files, earlier chats and ones the Copilot made show up here.</p>
        : items.map((f, i) => (
          <button key={f.ref} type="button" role="option" aria-selected={i === pick} onMouseEnter={() => onHover(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(f)}
            className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left", i === pick && "bg-accent text-accent-foreground")}>
            <FileTile name={f.name} className="size-7 rounded-md [&_svg]:size-3.5" />
            <span className="grid min-w-0 flex-1"><span className="truncate text-[13px] font-medium">{f.name}</span><span className="truncate text-[11px] text-muted-foreground">{f.from} · {sizeLabel(f.size)}{f.note ? ` · ${f.note}` : ""}</span></span>
          </button>
        ))}
      <p className="px-2 pt-1 pb-0.5 text-[10px] text-muted-foreground/70">↑↓ choose · Enter or Tab attach · Esc close</p>
    </div>
  )
}
