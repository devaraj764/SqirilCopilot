import { LayoutGrid, Search } from "lucide-react"
import { useState } from "react"
import { useNavigate } from "react-router"

import { AppIcon, FromFolder, GRID, Section, Tile, type Item } from "@/components/apps/common"
import { useApps } from "@/components/apps/use-apps"
import { CloudOfflineNote, CloudPill } from "@/components/cloud-status"
import { PageShell } from "@/components/page-shell"
import { Input } from "@/components/ui/input"

/** /apps: the apps, laid out like an app store: installed ones first, then what can be installed. Each tile opens that app's own page (/apps/<id>). */
export default function AppsPage() {
  const { installed, available, soon, listed, listErr, cloud, loadList } = useApps()
  const go = useNavigate()
  const [q, setQ] = useState("")
  const match = (it: Item) => !q.trim() || `${it.name} ${it.description} ${it.author}`.toLowerCase().includes(q.trim().toLowerCase())
  const shownInstalled = installed.filter(match), shownAvailable = available.filter(match)
  const show = (it: Item, get: boolean) => go(`/apps/${encodeURIComponent(it.key)}${get ? "?get=1" : ""}`)
  return (
    <PageShell wide icon={LayoutGrid} title="Apps" description="Add-ons with a screen of their own that give the Copilot new abilities. Tool packs without a screen, like File tools, and ready-made MCP servers are on the MCP servers page; site guides are on Site packs. You choose which folders an app may use, and anything that changes a file asks you first."
      actions={<div className="flex items-center gap-2"><CloudPill {...cloud} /><div className="relative"><Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search apps, guides and plugins" className="h-8 w-48 pl-8 text-xs" /></div></div>}>
      <CloudOfflineNote {...cloud} />

      {installed.length > 0 && (
        <Section title="Installed">
          <div className={GRID}>{shownInstalled.map((it) => <Tile key={it.key} it={it} onOpen={(get) => show(it, get)} />)}</div>
          {!shownInstalled.length && <p className="text-xs text-muted-foreground">No installed app matches.</p>}
        </Section>
      )}

      <Section title={installed.length ? "Get more apps" : "Get apps"}>
        {listed === null && <div className={GRID}>{[0, 1, 2].map((i) => <div key={i} className="h-20 animate-pulse rounded-2xl bg-muted" />)}</div>}
        {listErr && <p role="status" className="rounded-xl bg-muted px-3 py-2 text-xs">{listErr} <button type="button" className="underline" onClick={() => void loadList()}>Try again</button></p>}
        {shownAvailable.length > 0 && <div className={GRID}>{shownAvailable.map((it) => <Tile key={it.key} it={it} onOpen={(get) => show(it, get)} />)}</div>}
        {listed !== null && !listErr && !shownAvailable.length && <p className="text-xs text-muted-foreground">{q.trim() ? "No app on the list matches." : "You have every app on the list."}</p>}
        <p className="text-[11px] text-muted-foreground">Each app is built in its own public repository. Sqiril downloads it, checks it against its fingerprint, and shows you what it can do before anything is installed. <button type="button" className="underline" onClick={() => void loadList(true)}>Refresh the list</button></p>
      </Section>

      {(() => {
        const shown = soon.filter((a) => !q.trim() || `${a.name} ${a.description}`.toLowerCase().includes(q.trim().toLowerCase()))
        return shown.length > 0 && (
          <Section title="Coming soon">
            <div className={GRID}>{shown.map((a) => (
              <div key={a.id} className="flex items-center gap-3 rounded-2xl border border-dashed bg-card/50 p-3">
                {a.icon ? <AppIcon src={a.icon} className="size-14 opacity-80 grayscale-[35%]" /> : <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-muted text-lg font-semibold text-muted-foreground">{a.name[0]}</span>}
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-sm font-semibold">{a.name}</span>
                  <span className="line-clamp-2 text-xs text-muted-foreground">{a.description}</span>
                  {a.homepage && <a href={a.homepage} target="_blank" rel="noreferrer" className="w-fit text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">Follow on GitHub</a>}
                </span>
                <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">Coming soon</span>
              </div>
            ))}</div>
            <p className="text-[11px] text-muted-foreground">These are planned. Nothing can be installed from them yet; each moves up to Get apps when it is released.</p>
          </Section>
        )
      })()}


      <FromFolder open={(folder) => go(`/apps/from-folder?path=${encodeURIComponent(folder)}`)} />
    </PageShell>
  )
}
