import { useEffect, useRef, useState } from "react"
import { ArrowLeft, Check, Copy, MessageSquare, PanelRight, Search, Trash2 } from "lucide-react"
import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

type Chat = { id: string; title: string; updated: number }
type Msg = { kind: string; text: string }

const startOfDay = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }
// WhatsApp-style stamp: time today, "Yesterday", weekday this week, otherwise the date.
const stamp = (t: number) => {
  const days = Math.round((startOfDay(Date.now()) - startOfDay(t)) / 864e5), d = new Date(t)
  if (days <= 0) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
  if (days === 1) return "Yesterday"
  if (days < 7) return d.toLocaleDateString([], { weekday: "long" })
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: "2-digit" })
}

// Saved conversations, laid out like a messaging app: list on the left, the open conversation on the right.
export function ChatsPage() {
  const [q, setQ] = useState("")
  const [chats, setChats] = useState<Chat[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [msgs, setMsgs] = useState<Msg[] | null>(null)
  const [range, setRange] = useState<"all" | "today" | "week" | "month" | "day">("all")
  const [day, setDay] = useState("")
  const [copied, setCopied] = useState<number | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const load = () => window.sqiril.chatsSearch(q).then(setChats).catch(() => {})
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t) }, [q])
  useEffect(() => { if (open) window.sqiril.chatsGet(open).then(setMsgs).catch(() => setMsgs(null)); else setMsgs(null) }, [open])
  useEffect(() => { endRef.current?.scrollIntoView() }, [msgs])
  const visible = chats.filter((c) => {
    const age = Math.round((startOfDay(Date.now()) - startOfDay(c.updated)) / 864e5)
    if (range === "today") return age <= 0
    if (range === "week") return age < 7
    if (range === "month") return age < 31
    if (range === "day") return !day || startOfDay(c.updated) === startOfDay(new Date(day + "T00:00").getTime())
    return true
  })
  const cur = chats.find((c) => c.id === open)
  const title = cur?.title || "Untitled chat"
  const shown = (msgs || []).filter((m) => m.kind === "user" || m.kind === "final" || m.kind === "assistant")

  return (
    <div className="flex h-full min-h-0 overflow-hidden bg-background/60">
      {/* Left: conversation list */}
      <section className={cn("flex min-h-0 w-full flex-col border-r bg-card/60 md:w-80 md:shrink-0 lg:w-96", open && "hidden md:flex")}>
        <header className="flex items-center gap-3 px-4 pt-5 pb-3">
          <span className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary"><MessageSquare className="size-4" /></span>
          <h1 className="text-lg font-semibold tracking-tight">Chats</h1>
        </header>
        <div className="relative px-3 pb-2">
          <Search className="absolute top-2.5 left-6 size-3.5 text-muted-foreground" />
          <Input className="rounded-full pl-8" placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 px-3 pb-3">
          {([["all", "All"], ["today", "Today"], ["week", "7 days"], ["month", "30 days"]] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setRange(k)} className={cn("rounded-full px-2.5 py-1 text-xs transition-colors", range === k ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}>{l}</button>
          ))}
          <Input type="date" aria-label="Pick a date" value={day} max={new Date().toISOString().slice(0, 10)} onChange={(e) => { setDay(e.target.value); setRange(e.target.value ? "day" : "all") }} className={cn("h-7 w-auto rounded-full px-2 text-xs", range === "day" && "ring-2 ring-primary")} />
        </div>
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          {visible.map((c) => (
            <button key={c.id} type="button" onClick={() => setOpen(c.id)} className={cn("flex w-full min-w-0 items-center gap-3 border-b border-border/40 px-4 py-3 text-left transition-colors hover:bg-muted/60", open === c.id && "bg-muted")}>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-sm font-medium">{c.title || "Untitled chat"}</span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{stamp(c.updated)}</span>
                </span>
              </span>
            </button>
          ))}
          {!visible.length && <p className="px-6 py-10 text-center text-xs text-muted-foreground">{q ? `Nothing matches "${q}"${range !== "all" ? " in that period" : ""}.` : range !== "all" ? "No chats in that period." :  "No chats yet. Open the side panel in Chrome and ask for something."}</p>}
        </div>
      </section>

      {/* Right: the open conversation */}
      <section className={cn("flex min-h-0 min-w-0 flex-1 flex-col", !open && "hidden md:flex")}>
        {open && msgs ? (
          <>
            <header className="flex items-center gap-3 border-b bg-card/60 px-4 py-3">
              <Button variant="ghost" size="icon" className="md:hidden" aria-label="Back" onClick={() => setOpen(null)}><ArrowLeft /></Button>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{title}</p>
                <p className="truncate text-xs text-muted-foreground">{cur ? `Last active ${stamp(cur.updated)}` : ""} · continue it in Chrome's side panel</p>
              </div>
              <Button variant="ghost" size="icon" aria-label="Delete chat" title="Delete chat" onClick={async () => { if (window.confirm("Delete this chat?")) { await window.sqiril.chatsDelete(open); setOpen(null); load() } }}><Trash2 /></Button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-8">
              <div className="mx-auto grid max-w-3xl gap-2">
                {shown.map((m, i) => {
                  const me = m.kind === "user"
                  return (
                    <div key={i} className={cn("group relative max-w-[85%] rounded-2xl px-3.5 py-2 text-sm shadow-sm", me ? "ml-auto rounded-br-md bg-primary text-primary-foreground" : "mr-auto rounded-bl-md bg-card ring-1 ring-border")}>
                      <div className={cn("prose prose-sm max-w-none break-words", me ? "prose-invert text-primary-foreground [&_*]:text-primary-foreground" : "dark:prose-invert")}><Markdown remarkPlugins={[remarkGfm]}>{m.text}</Markdown></div>
                      <button type="button" aria-label="Copy" onClick={() => { navigator.clipboard?.writeText(m.text); setCopied(i); setTimeout(() => setCopied(null), 1200) }} className={cn("absolute top-1 opacity-0 transition-opacity group-hover:opacity-100", me ? "-left-8" : "-right-8", "rounded-md p-1.5 text-muted-foreground hover:bg-muted")}>{copied === i ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}</button>
                    </div>
                  )
                })}
                {!shown.length && <p className="py-10 text-center text-xs text-muted-foreground">This chat has no messages.</p>}
                <div ref={endRef} />
              </div>
            </div>
          </>
        ) : (
          <div className="grid h-full place-items-center p-8 text-center">
            <div className="grid max-w-xs justify-items-center gap-3">
              <span className="grid size-16 place-items-center rounded-full bg-primary/10 text-primary"><MessageSquare className="size-7" /></span>
              <p className="font-medium">Your saved chats</p>
              <p className="text-sm text-muted-foreground">Pick a conversation on the left to read it. To keep chatting, open the side panel in Chrome.</p>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><PanelRight className="size-3" />Chat lives in the side panel</p>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
