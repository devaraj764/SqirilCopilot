import { ArrowUpCircle, ChevronRight, FolderOpen, Info, Link2, MoreHorizontal, ShieldCheck, Sparkles, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"

import { AppFiles } from "@/components/app-files"
import { AppIcon, InfoStrip, ToolList, rpc, sizeText, sourceText, type Item, type Preview, type Reply } from "@/components/apps/common"
import { useApps } from "@/components/apps/use-apps"
import { FolderChooser } from "@/components/folder-chooser"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { openAppWindow } from "@/lib/app-window"
import { cn } from "@/lib/utils"

const TAB_IDS = ["overview", "permissions", "files", "details"] as const
type TabId = (typeof TAB_IDS)[number]

/** An app that was found in a folder, before it is installed: the same shape as a tile, with nothing known but where it is. */
const folderItem = (folder: string): Item => ({ key: `folder:${folder}`, id: "", name: folder.split(/[\\/]/).filter(Boolean).pop() || "App", version: "", description: "An app from a folder on this computer.", about: "", author: "", homepage: "", license: "", icon: "", src: { folder } })

/** /apps/<id>: one app's own page. The route finds the app; the page shows what it is, what it may touch and the buttons to get, update, switch off or remove it. */
export default function AppDetailPage() {
  const { id = "" } = useParams()
  const [sp] = useSearchParams()
  const go = useNavigate()
  const apps = useApps()
  const folder = id === "from-folder" ? sp.get("path") ?? "" : ""
  const it = folder ? folderItem(folder) : [...apps.installed, ...apps.available].find((i) => i.key === id)
  if (!it) {
    return apps.ready
      ? <div className="mx-auto grid w-full max-w-3xl gap-3 px-8 py-10"><Crumbs name="Not found" /><p className="text-sm text-muted-foreground">No app called “{id}” is installed or on the apps list.</p><Button variant="outline" className="w-fit" onClick={() => go("/apps")}>Back to Apps</Button></div>
      : <div className="mx-auto grid w-full max-w-5xl gap-4 px-8 py-8"><Skeleton className="h-5 w-32" /><Skeleton className="h-36 rounded-2xl" /><Skeleton className="h-64 rounded-2xl" /></div>
  }
  // after an install the app moves from "can be installed" to "installed": the key changes, so the page starts afresh with the installed app
  return <AppDetail key={`${it.key}:${!!it.row}`} it={it} getNow={sp.get("get") === "1" || !!folder} changed={apps.changed} />
}

function Crumbs({ name }: { name: string }) {
  return <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-foreground"><Link to="/apps" className="hover:text-foreground hover:underline">Apps</Link><ChevronRight className="size-3.5" /><span className="truncate text-foreground">{name}</span></nav>
}

function Alert({ children, tone = "bad" }: { children: React.ReactNode; tone?: "bad" | "note" }) {
  return <p role={tone === "bad" ? "alert" : "status"} className={cn("rounded-xl px-3 py-2 text-xs", tone === "bad" ? "bg-destructive/10 text-destructive" : "bg-muted")}>{children}</p>
}

function AppDetail({ it, getNow, changed }: { it: Item; getNow: boolean; changed: () => void }) {
  const r = it.row
  const go = useNavigate()
  const [sp, setSp] = useSearchParams()
  const [p, setP] = useState<Preview | null>(null)
  const [err, setErr] = useState("")
  const [msg, setMsg] = useState("")
  const [getting, setGetting] = useState(getNow && !r)
  const [folders, setFolders] = useState<string[]>(r ? r.folders : [])
  const [readonly, setReadonly] = useState<string[]>(r ? r.readonly ?? [] : []) // the folders it may only read
  const [busy, setBusy] = useState(false)
  // A shortcut to the app's window, on the desktop and in the applications menu: whether this system can make one, and where it is already.
  const [sc, setSc] = useState<{ available: boolean; why?: string; made: string[] } | null>(null)
  const hasScreen = !!r?.screen
  useEffect(() => {
    if (!hasScreen) { setSc(null); return }
    rpc<{ ok: boolean; available?: boolean; why?: string; made?: string[] }>("apps:shortcut-state", it.id).then((x) => setSc(x.ok ? { available: !!x.available, why: x.why, made: x.made ?? [] } : null)).catch(() => setSc(null))
  }, [it.id, hasScreen])
  const installed = !!r

  useEffect(() => { // an app that is not installed yet is read first (downloaded and checked, for one from the list) to show its tools
    if (installed) return
    rpc<{ ok: boolean; error?: string; preview?: Preview }>("apps:preview", it.src).then((x) => {
      if (x.ok && x.preview) { setP(x.preview); setFolders(x.preview.defaultFolders) } else setErr(x.error ?? "Could not read this app.")
    }).catch(() => setErr("Could not read this app."))
  }, [installed, it.src])

  const run = async (f: () => Promise<Reply>, ok?: string, after?: () => void) => {
    setBusy(true); setErr(""); setMsg("")
    try { const x = await f(); if (!x.ok) { setErr(x.error ?? "That did not work."); return false } if (ok) setMsg(ok + (x.notes?.length ? ` ${x.notes.join(" ")}` : "")); after?.(); changed(); return true } finally { setBusy(false) }
  }
  const makeShortcut = () => run(async () => { const x = await rpc<{ ok: boolean; error?: string; made?: string[] }>("apps:shortcut", it.id); if (x.ok) setSc({ available: true, made: x.made ?? [] }); return { ok: x.ok, error: x.error ?? "The shortcut could not be made." } }, `Shortcut made. It opens ${it.name} straight away, even when Sqiril is closed.`)
  const dropShortcut = () => run(async () => { const x = await rpc<{ ok: boolean; error?: string }>("apps:shortcut-remove", it.id); if (x.ok) setSc((s) => (s ? { ...s, made: [] } : s)); return { ok: x.ok, error: x.error ?? "The shortcut could not be taken away." } }, "Shortcut taken away.")
  const install = () => run(() => rpc<Reply>("apps:install", it.src, folders, readonly), `${p?.name ?? it.name} is installed and switched on.`, () => { setGetting(false); if (p?.id) go(`/apps/${encodeURIComponent(p.id)}`, { replace: true }) })
  const update = () => run(() => rpc<Reply>("apps:install", r?.source === "catalog" ? { id: it.id } : { registry: it.id }, r?.folders ?? [], r?.readonly ?? []), `${it.name} is up to date.`)
  const remove = () => run(async () => { await rpc("apps:remove", it.id); return { ok: true } }, undefined, () => go("/apps"))
  // An installed app's folders are saved as soon as one is added or taken off; if the core refuses, the list goes back.
  const saveFolders = async (next: string[], ro: string[] = readonly) => {
    const before = folders, beforeRo = readonly, nextRo = ro.filter((f) => next.includes(f))
    setFolders(next); setReadonly(nextRo)
    if (!next.length) { setErr("Keep at least one folder, or remove the app."); setFolders(before); setReadonly(beforeRo); return }
    if (!(await run(() => rpc<Reply>("apps:folders", it.id, next, nextRo), "Folders saved."))) { setFolders(before); setReadonly(beforeRo) }
  }

  const name = p?.name ?? it.name, icon = p?.icon || it.icon, description = p?.description || it.description, author = p?.author || it.author
  const tools = r?.tools ?? p?.tools ?? []
  const needsFolders = r?.needsFolders ?? p?.needsFolders ?? false
  const about = r?.about || p?.about || it.about
  const changes = tools.filter((t) => t.changes).length
  const version = r?.installedVersion || p?.version || it.version
  const homepage = p?.homepage || it.homepage
  const canOpen = !!r?.screen && r.on && !r.error && !r.withdrawn
  const showFiles = installed && needsFolders && folders.length > 0
  const facts: [string, string][] = [["Version", version || "—"], ["Size", sizeText(it.size) || "—"], ["Tools", tools.length ? `${tools.length}` : "—"], ["Access", needsFolders ? "Folders you choose" : "No folders"]]
  const info: [string, string][] = [["Provider", author || "Unknown"], ["Version", version], ["Size", sizeText(it.size)], ["Licence", p?.license || it.license], ["Comes from", sourceText(it.src, r)]]
  const status = !r ? null : r.withdrawn ? { t: "Withdrawn", v: "destructive" as const } : r.error ? { t: "Needs attention", v: "destructive" as const } : it.update ? { t: "Update available", v: "default" as const } : { t: r.on ? "Installed" : "Installed · off", v: "secondary" as const }

  const wanted = sp.get("tab") as TabId | null
  const tab: TabId = wanted && TAB_IDS.includes(wanted) && (wanted !== "files" || showFiles) ? wanted : "overview"
  const pick = (t: string) => setSp((q) => { const n = new URLSearchParams(q); n.set("tab", t); return n }, { replace: true })
  const openIt = () => { if (r && !openAppWindow(r.id)) go(`/apps/${encodeURIComponent(r.id)}/screen`) }

  return (
    <div className="rise mx-auto flex w-full max-w-5xl flex-col gap-5 px-8 py-6">
      <Crumbs name={name} />

      <Card className="py-0">
        <CardContent className="flex flex-wrap items-start gap-5 p-5">
          <AppIcon src={icon} className="size-20" />
          <div className="grid min-w-0 flex-1 basis-72 gap-1.5">
            <div className="flex flex-wrap items-center gap-2"><h1 className="text-2xl font-semibold tracking-tight">{name}</h1>{status && <Badge variant={status.v}>{status.t}</Badge>}</div>
            <p className="text-sm text-muted-foreground">{description}</p>
            <p className="text-xs text-muted-foreground">{[author, version && `Version ${version}`, sizeText(it.size), sourceText(it.src, r)].filter(Boolean).join(" · ")}</p>
            {it.tooOld && <p className="text-xs text-destructive">Needs Sqiril {it.minSqirilVersion} or newer.</p>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {!r && !getting && <Button size="lg" disabled={busy || it.tooOld || !p} onClick={() => setGetting(true)} className="rounded-full px-7">{p || err ? "Get" : "Reading…"}</Button>}
            {canOpen && <Button size="lg" onClick={openIt} className="rounded-full px-7">Open</Button>}
            {r && it.update && <Button size="lg" variant={canOpen ? "outline" : "default"} disabled={busy} onClick={update} className="rounded-full px-5"><ArrowUpCircle />{busy ? "Updating…" : `Update to ${it.update}`}</Button>}
            {r && !r.error && <label className="flex items-center gap-2 rounded-full border px-3 py-2 text-xs">{r.on ? "On" : "Off"}<Switch checked={r.on} disabled={busy} aria-label={`${name} on or off`} onCheckedChange={(v) => run(() => rpc<Reply>("apps:on", it.id, v))} /></label>}
            {r && (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="outline" size="icon-lg" aria-label={`More for ${name}`} className="rounded-full" />}><MoreHorizontal /></DropdownMenuTrigger>
                <DropdownMenuContent>
                  {hasScreen && sc?.available && !sc.made.length && <DropdownMenuItem disabled={busy} onClick={() => void makeShortcut()}><Link2 className="size-4" />Create shortcut</DropdownMenuItem>}
                  {hasScreen && sc?.available && sc.made.length > 0 && <DropdownMenuItem disabled={busy} onClick={() => void dropShortcut()}><Link2 className="size-4" />Take the shortcut away</DropdownMenuItem>}
                  {hasScreen && sc && !sc.available && <DropdownMenuItem disabled title={sc.why}><Link2 className="size-4" />{sc.why || "Shortcuts are not available here"}</DropdownMenuItem>}
                  {hasScreen && <DropdownMenuSeparator />}
                  <DropdownMenuItem destructive disabled={busy} onClick={() => { if (window.confirm(`Remove ${name}? Files it made stay in your folders.`)) void remove() }}><Trash2 className="size-4" />Remove {name}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </CardContent>
      </Card>

      {r?.withdrawn && <Alert><b>This version was withdrawn and is switched off.</b> {r.withdrawn} Update it from the list when a new version is out, or remove it.</Alert>}
      {err && <Alert>{err}</Alert>}
      {r?.error && <Alert>{r.error}</Alert>}
      {msg && <Alert tone="note">{msg}</Alert>}

      {getting && p && (
        <section className="grid gap-4 rounded-2xl border bg-muted/30 p-5" aria-label={`Install ${name}`}>
          <div className="grid gap-0.5"><h2 className="text-sm font-semibold">Install {name}</h2><p className="text-xs text-muted-foreground">{p.warning || "This app runs a small program on your computer, started when the Copilot uses it. Anything that changes a file asks you first."}</p></div>
          {needsFolders && (
            <div className="grid gap-2">
              <div className="grid gap-0.5"><span className="text-xs font-medium">Folders it may use</span><span className="text-[11px] text-muted-foreground">It can only open files inside these folders. Not your whole home folder, and not where Sqiril keeps its own settings.</span></div>
              <FolderChooser value={folders} onChange={setFolders} disabled={busy} readonly={readonly} onReadonly={setReadonly} />
            </div>
          )}
          <div className="flex gap-2"><Button disabled={busy || (needsFolders && !folders.length)} onClick={install} className="rounded-full px-6">{busy ? "Installing…" : "Install"}</Button><Button variant="ghost" disabled={busy} onClick={() => setGetting(false)}>Cancel</Button></div>
        </section>
      )}

      <Tabs value={tab} onValueChange={pick} className="gap-4">
        <TabsList variant="line" aria-label={`${name}: sections`}>
          <TabsTrigger value="overview"><Sparkles />Overview</TabsTrigger>
          <TabsTrigger value="permissions"><ShieldCheck />Permissions{tools.length > 0 && <Badge variant="secondary" className="ml-1 px-1.5">{tools.length}</Badge>}</TabsTrigger>
          {showFiles && <TabsTrigger value="files"><FolderOpen />Folders &amp; files</TabsTrigger>}
          <TabsTrigger value="details"><Info />Details</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="grid gap-5">
          {about ? <p className="max-w-3xl text-sm leading-relaxed whitespace-pre-line">{about}</p> : !p && !r && !err ? <Skeleton className="h-16 max-w-3xl" /> : <p className="text-sm text-muted-foreground">{description}</p>}
          <InfoStrip facts={facts} />
          {tools.length > 0 && (
            <div className="grid gap-2">
              <h2 className="text-sm font-semibold">What it can do</h2>
              <p className="text-xs text-muted-foreground">{tools.length} tools: {tools.length - changes} only read, {changes} change files. <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => pick("permissions")}>Choose when the Copilot may use each one</button></p>
              <ul className="grid gap-1.5 sm:grid-cols-2">{tools.slice(0, 8).map((t) => <li key={t.name} className="flex items-center gap-2 text-sm"><span className={cn("size-1.5 shrink-0 rounded-full", t.changes ? "bg-amber-500" : "bg-emerald-500")} /><span className="truncate" title={t.does}>{t.does}</span></li>)}</ul>
              {tools.length > 8 && <p className="text-xs text-muted-foreground">and {tools.length - 8} more</p>}
            </div>
          )}
          {r && needsFolders && !showFiles && <Alert tone="note">This app has no folder yet. Add one under Permissions to let it open files.</Alert>}
        </TabsContent>

        <TabsContent value="permissions" className="grid gap-3">
          {!r && !p && !err && <div className="grid gap-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9 rounded-lg" />)}</div>}
          {tools.length > 0 && <>
            <p className="text-xs text-muted-foreground">{tools.length} tools: {tools.length - changes} only read, {changes} change files. {installed ? "Choose for each one whether the Copilot may use it without asking. Changes are saved at once." : "These are the choices it starts with; you can change them after you add it."}</p>
            <ToolList tools={tools} busy={busy} onChange={installed ? (c) => void run(() => rpc<Reply>("apps:access", it.id, c)) : undefined} />
          </>}
          {r && needsFolders && (
            <div className="mt-3 grid gap-2">
              <h2 className="text-sm font-semibold">Folders it may use</h2>
              <p className="text-xs text-muted-foreground">For each folder choose whether it can change files there or only read them. Changes are saved straight away, and files the app made stay where they are.</p>
              <FolderChooser value={folders} onChange={(next) => void saveFolders(next)} disabled={busy} readonly={readonly} onReadonly={(ro) => void saveFolders(folders, ro)} />
            </div>
          )}
        </TabsContent>

        {showFiles && (
          <TabsContent value="files" className="grid gap-3">
            <p className="text-xs text-muted-foreground">What is inside the folders it may use, and nothing else. {r?.screen ? "Open a file in the app from here, or make and rename folders where it may change things." : "Make and rename folders where it may change things."}</p>
            <AppFiles id={it.id} name={name} folders={folders} readonly={readonly} canOpen={canOpen} />
          </TabsContent>
        )}

        <TabsContent value="details" className="grid gap-3">
          <dl className="grid divide-y rounded-xl border text-sm">
            {info.filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex gap-3 px-4 py-2.5"><dt className="w-32 shrink-0 text-muted-foreground">{k}</dt><dd className="min-w-0 flex-1 truncate">{v}</dd></div>)}
            {homepage && <div className="flex gap-3 px-4 py-2.5"><dt className="w-32 shrink-0 text-muted-foreground">Website</dt><dd className="min-w-0 flex-1 truncate"><a href={homepage} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-2 hover:underline">{homepage.replace(/^https:\/\//, "")}</a></dd></div>}
          </dl>
        </TabsContent>
      </Tabs>
    </div>
  )
}
