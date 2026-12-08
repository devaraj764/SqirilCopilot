import { useEffect, useState } from "react"
import { MessageSquare, Search, Trash2 } from "lucide-react"
import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { PageShell } from "@/components/page-shell"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

type Chat = { id: string; title: string; updated: number }

// Saved conversations. Chatting itself happens in Chrome's side panel.
export function ChatsPage() {
  const [q, setQ] = useState("")
  const [chats, setChats] = useState<Chat[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [msgs, setMsgs] = useState<{ kind: string; text: string }[] | null>(null)
  const load = () => window.sqiril.chatsSearch(q).then(setChats).catch(() => {})
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t) }, [q])
  useEffect(() => { if (open) window.sqiril.chatsGet(open).then(setMsgs).catch(() => setMsgs(null)); else setMsgs(null) }, [open])
  return (
    <PageShell wide icon={MessageSquare} title="Chats" description="Your saved conversations. To continue one, open the side panel in Chrome.">
      <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
        <Card className="h-fit"><CardContent className="grid gap-3">
          <div className="relative"><Search className="absolute top-2 left-2.5 size-3.5 text-muted-foreground" /><Input className="pl-8" placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="grid max-h-[60vh] content-start gap-0.5 overflow-auto">
            {chats.map((c) => (
              <button key={c.id} type="button" onClick={() => setOpen(c.id)} className={cn("flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-muted", open === c.id && "bg-muted font-medium")}>
                <span className="truncate">{c.title}</span><span className="shrink-0 text-xs text-muted-foreground">{new Date(c.updated).toLocaleDateString()}</span>
              </button>
            ))}
            {!chats.length && <p className="px-2 py-6 text-center text-xs text-muted-foreground">{q ? "No chats match." : "No saved chats yet."}</p>}
          </div>
        </CardContent></Card>
        <Card className="min-h-64"><CardContent>
          {open && msgs ? (
            <div className="grid gap-3">
              <div className="flex justify-end"><Button variant="destructive" size="sm" onClick={async () => { if (window.confirm("Delete this chat?")) { await window.sqiril.chatsDelete(open); setOpen(null); load() } }}><Trash2 />Delete</Button></div>
              {msgs.filter((m) => m.kind === "user" || m.kind === "final" || m.kind === "assistant").map((m, i) => (
                <div key={i} className={cn("rounded-2xl p-3 text-sm", m.kind === "user" ? "ml-12 bg-primary/10" : "mr-12 bg-muted")}>
                  <div className="prose prose-sm max-w-none dark:prose-invert"><Markdown remarkPlugins={[remarkGfm]}>{m.text}</Markdown></div>
                </div>
              ))}
            </div>
          ) : <p className="grid min-h-48 place-items-center text-sm text-muted-foreground">Pick a chat to read it.</p>}
        </CardContent></Card>
      </div>
    </PageShell>
  )
}
