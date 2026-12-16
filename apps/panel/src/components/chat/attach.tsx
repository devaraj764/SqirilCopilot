import { X } from "lucide-react"
import { FileTile, extOf } from "@/components/file-viewer"
import { cn } from "@/lib/utils"
import { sizeLabel, type ChatFile } from "./attachments"

const isImage = (f: ChatFile) => /^image\//.test(f.mime ?? "") || /^(png|jpe?g|gif|webp|bmp|avif)$/.test(extOf(f.name))

/** A file waiting in the message box: a small card with its picture or type, name and size, and a button to take it back. */
export function AttachChip({ f, preview, onRemove }: { f: ChatFile; preview?: string; onRemove: () => void }) {
  return (
    <div className="group/chip relative flex max-w-[15rem] items-center gap-2 rounded-xl border bg-muted/50 py-1.5 pr-3 pl-1.5">
      {preview && isImage(f) ? <img src={preview} alt="" className="size-9 shrink-0 rounded-lg object-cover" /> : <FileTile name={f.name} mime={f.mime} />}
      <span className="grid min-w-0"><span className="truncate text-xs font-medium">{f.name}</span><span className="text-[11px] text-muted-foreground">{sizeLabel(f.size)}</span></span>
      <button type="button" aria-label={`Remove ${f.name}`} onClick={onRemove}
        className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border bg-background text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover/chip:opacity-100 hover:text-foreground focus:opacity-100"><X className="size-3" /></button>
    </div>
  )
}

/** The files of a sent message, inside its bubble: pictures as thumbnails, everything else as a card. A click opens the viewer. */
export function MessageFiles({ files, previews, onOpen, tone = "user" }: { files: ChatFile[]; previews: Map<string, string>; onOpen: (f: ChatFile) => void; tone?: "user" | "assistant" }) {
  return (
    <div className={cn("flex flex-wrap gap-1.5", tone === "user" && "mb-1.5")}>
      {files.map((f) => {
        const pic = isImage(f) ? previews.get(f.id) : undefined
        return pic
          ? <button key={f.id} type="button" onClick={() => onOpen(f)} title={f.name} className="overflow-hidden rounded-xl ring-1 ring-white/30 transition-transform hover:scale-[1.02]"><img src={pic} alt={f.name} className="max-h-40 max-w-full object-cover" /></button>
          : (
            <button key={f.id} type="button" onClick={() => onOpen(f)} title={`Open ${f.name}`}
              className={cn("flex max-w-full items-center gap-2 rounded-xl py-1.5 pr-3 pl-1.5 text-left shadow-sm transition-transform hover:scale-[1.02]", tone === "user" ? "bg-card text-card-foreground ring-1 ring-black/5 dark:ring-white/10" : "border bg-card text-foreground hover:bg-accent")}>
              <FileTile name={f.name} mime={f.mime} />
              <span className="grid min-w-0"><span className="truncate text-xs font-medium">{f.name}</span><span className="text-[11px] opacity-70">{sizeLabel(f.size)}{tone === "assistant" ? " · click to open" : ""}</span></span>
            </button>
          )
      })}
    </div>
  )
}
