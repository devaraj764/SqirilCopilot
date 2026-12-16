import { ChevronRight, Folder, FolderInput, FolderOpen, FolderPlus, MessageSquare, Pencil, Plus, Trash2 } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { cn } from "@/lib/utils"
import { Tip } from "@/components/ui/tooltip"
import { Ctx, type CtxItem } from "@/components/ui/context-menu"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

export type PastChat = { id: string; title: string; updated: number; folder: string }
type FolderRow = { id: string; name: string; n: number }
const OPEN_KEY = "sqiril.chatFolders.open" // which folders are expanded; remembered between visits

/**
 * The saved chats: folders first (open or closed, remembered), then the chats that are in none. A chat moves into a folder from its
 * "..." menu or by right-click. While you search, the results are one flat list with the folder named on each.
 */
export function ChatHistory({ past, query, onQuery, currentId, onOpen, onDelete, onNewChat, onChanged }: {
  past: PastChat[]; query: string; onQuery: (q: string) => void; currentId: string
  onOpen: (id: string) => void; onDelete: (id: string) => void; onNewChat: (folder: string) => void; onChanged: () => void
}) {
  const [folders, setFolders] = useState<FolderRow[]>([])
  const [open, setOpen] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || "[]")) } catch { return new Set() } })
  const [err, setErr] = useState("")
  const [over, setOver] = useState<string | null>(null) // the drop target under a dragged chat: a folder id, or "" for the main list
  useEffect(() => { window.sqiril.chatFolders().then(setFolders).catch(() => {}) }, [past])
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); try { localStorage.setItem(OPEN_KEY, JSON.stringify([...n])) } catch { /* private mode */ } return n })
  const nameOf = useMemo(() => new Map(folders.map((f) => [f.id, f.name])), [folders])
  const done = (r: { ok: boolean; error?: string }) => { setErr(r.ok ? "" : r.error ?? "Could not do that"); if (r.ok) onChanged() }

  const newFolder = async (thenMove?: string) => {
    const name = window.prompt("Folder name")
    if (!name) return
    const r = await window.sqiril.chatFolderCreate(name)
    if (r.ok && r.id) { if (thenMove) await window.sqiril.chatMove(thenMove, r.id); setOpen((o) => new Set(o).add(r.id!)) }
    done(r)
  }
  const rename = async (f: FolderRow) => { const name = window.prompt("Rename folder", f.name); if (name && name !== f.name) done(await window.sqiril.chatFolderRename(f.id, name)) }
  const removeFolder = async (f: FolderRow) => {
    if (!window.confirm(`Delete the folder "${f.name}"? Its ${f.n} chat${f.n === 1 ? "" : "s"} stay in your list.`)) return
    done(await window.sqiril.chatFolderDelete(f.id))
  }
  const move = async (id: string, folder: string) => done(await window.sqiril.chatMove(id, folder))

  // Drag a chat onto a folder to put it there, or onto the empty part of the list to take it out of its folder.
  const MIME = "application/x-sqiril-chat"
  const dropOn = (folder: string) => ({
    onDragOver: (e: React.DragEvent) => { if (!e.dataTransfer.types.includes(MIME)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move"; if (over !== folder) setOver(folder) },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === folder ? null : o)) },
    onDrop: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData(MIME); setOver(null)
      if (!id) return
      e.preventDefault(); e.stopPropagation()
      if (folder) setOpen((o) => new Set(o).add(folder))
      move(id, folder)
    },
  })

  const row = (c: PastChat, inFolder: boolean) => {
    const targets = folders.filter((f) => f.id !== c.folder)
    const items: CtxItem[] = [
      { label: "Open chat", icon: MessageSquare, onSelect: () => onOpen(c.id) },
      "separator",
      ...targets.map((f): CtxItem => ({ label: `Move to ${f.name}`, icon: Folder, onSelect: () => move(c.id, f.id) })),
      { label: "Move to a new folder...", icon: FolderPlus, onSelect: () => newFolder(c.id) },
      ...(c.folder ? [{ label: "Remove from folder", icon: FolderInput, onSelect: () => move(c.id, "") } as CtxItem] : []),
      "separator",
      { label: "Delete chat", icon: Trash2, destructive: true, onSelect: () => onDelete(c.id) },
    ]
    return (
      <Ctx key={c.id} items={items}>
        <div draggable onDragStart={(e) => { e.dataTransfer.setData(MIME, c.id); e.dataTransfer.effectAllowed = "move" }} onDragEnd={() => setOver(null)}
          className={cn("group flex cursor-grab items-center gap-1 rounded-lg hover:bg-muted active:cursor-grabbing", inFolder && "ml-4", c.id === currentId && "bg-muted")}>
          <button type="button" onClick={() => onOpen(c.id)} className="min-w-0 flex-1 px-3 py-2 text-left">
            <div className="truncate text-[13px] font-medium">{c.title}</div>
            <div className="truncate text-[11px] text-muted-foreground">{new Date(c.updated).toLocaleString()}{query && c.folder && nameOf.get(c.folder) ? ` · ${nameOf.get(c.folder)}` : ""}</div>
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<button type="button" aria-label="Move to a folder" title="Move to a folder" className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 hover:text-foreground focus:opacity-100 group-hover:opacity-100 data-[popup-open]:opacity-100" />}>
              <FolderInput className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Move to</DropdownMenuLabel>
              {targets.map((f) => <DropdownMenuItem key={f.id} onClick={() => move(c.id, f.id)}><Folder className="size-4" />{f.name}</DropdownMenuItem>)}
              <DropdownMenuItem onClick={() => newFolder(c.id)}><FolderPlus className="size-4" />New folder...</DropdownMenuItem>
              {c.folder && <><DropdownMenuSeparator /><DropdownMenuItem onClick={() => move(c.id, "")}><FolderInput className="size-4" />Remove from folder</DropdownMenuItem></>}
            </DropdownMenuContent>
          </DropdownMenu>
          <Tip label="Delete chat"><button type="button" aria-label="Delete chat" onClick={() => onDelete(c.id)}
            className="mr-1 grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 hover:text-destructive focus:opacity-100 group-hover:opacity-100"><Trash2 className="size-3.5" /></button></Tip>
        </div>
      </Ctx>
    )
  }

  const searching = query.trim() !== ""
  const loose = past.filter((c) => !c.folder || !nameOf.has(c.folder))
  return (
    <div {...dropOn("")} className={cn("flex min-w-0 flex-1 flex-col gap-1 overflow-y-auto p-3", over === "" && "bg-primary/5")}>
      <div className="mb-1 flex items-center gap-1.5">
        <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Search past chats" spellCheck={false} className="h-8 min-w-0 flex-1 rounded-lg border bg-background px-3 text-xs outline-none focus:border-primary" />
        <Tip label="New folder"><button type="button" aria-label="New folder" onClick={() => newFolder()} className="grid size-8 shrink-0 place-items-center rounded-lg border text-muted-foreground hover:bg-muted hover:text-foreground"><FolderPlus className="size-4" /></button></Tip>
      </div>
      {err && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-1.5 text-xs text-destructive">{err}</p>}
      {past.length === 0 && folders.length === 0 && <p className="p-3 text-xs text-muted-foreground">{searching ? `No chat mentions “${query}”.` : "No saved chats yet. Ask Sqiril Copilot something and it will appear here."}</p>}
      {searching ? past.map((c) => row(c, false)) : (
        <>
          {folders.map((f) => {
            const isOpen = open.has(f.id)
            const mine = past.filter((c) => c.folder === f.id)
            return (
              <div key={f.id} {...dropOn(f.id)} className={cn("grid gap-0.5 rounded-lg", over === f.id && "bg-primary/10 ring-1 ring-primary")}>
                <Ctx items={[{ label: "New chat in this folder", icon: Plus, onSelect: () => onNewChat(f.id) }, { label: "Rename folder", icon: Pencil, onSelect: () => rename(f) }, "separator", { label: "Delete folder", icon: Trash2, destructive: true, onSelect: () => removeFolder(f) }]}>
                  <div className="group flex items-center gap-1 rounded-lg hover:bg-muted">
                    <button type="button" aria-expanded={isOpen} onClick={() => toggle(f.id)} className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left text-[13px] font-medium">
                      <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-90")} />
                      {isOpen ? <FolderOpen className="size-4 shrink-0 text-primary" /> : <Folder className="size-4 shrink-0 text-primary" />}
                      <span className="truncate">{f.name}</span><span className="text-[11px] font-normal text-muted-foreground">{f.n}</span>
                    </button>
                    <Tip label="New chat in this folder"><button type="button" aria-label={`New chat in ${f.name}`} onClick={() => onNewChat(f.id)} className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-background hover:text-primary focus:opacity-100"><Plus className="size-4" /></button></Tip>
                    <Tip label="Rename folder"><button type="button" aria-label={`Rename ${f.name}`} onClick={() => rename(f)} className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 hover:text-foreground focus:opacity-100 group-hover:opacity-100"><Pencil className="size-3.5" /></button></Tip>
                    <Tip label="Delete folder"><button type="button" aria-label={`Delete ${f.name}`} onClick={() => removeFolder(f)} className="mr-1 grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 hover:text-destructive focus:opacity-100 group-hover:opacity-100"><Trash2 className="size-3.5" /></button></Tip>
                  </div>
                </Ctx>
                {isOpen && (mine.length ? mine.map((c) => row(c, true)) : <p className="ml-9 py-1 text-[11px] text-muted-foreground">Empty. Move a chat here from its folder button.</p>)}
              </div>
            )
          })}
          {loose.map((c) => row(c, false))}
          {folders.length > 0 && past.length > 0 && <p className="mt-1 px-3 text-[11px] text-muted-foreground/70">Drag a chat onto a folder to move it. Drop it here to take it out.</p>}
        </>
      )}
    </div>
  )
}
