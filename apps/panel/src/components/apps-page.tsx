import { ArrowLeft, FolderPlus, LayoutGrid, Link2, Search, Trash2 } from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"

import { CloudOfflineNote, CloudPill, useCloudStatus } from "@/components/cloud-status"
import { AppFiles } from "@/components/app-files"
import { FolderChooser } from "@/components/folder-chooser"
import { PageShell } from "@/components/page-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { ToolPermissions } from "@/components/tool-permissions"
import { core } from "@/lib/core"
import { AppScreen } from "@/components/app-screen"
import { openAppWindow } from "@/lib/app-window"
import { cn } from "@/lib/utils"

// The Apps page, laid out like an app store: a grid of apps (installed first, then what can be installed), and a page for each app with
// what it does, what it may touch, and the button to get, update, switch off or remove it.

type AppTool = { name: string; does: string; changes: boolean; enabled?: boolean; access?: "always" | "ask" }
type Details = { about: string; author: string; homepage: string; license: string; icon: string }
type AppRow = Details & { screen?: { opens: string[] } | null; toolsOnly?: boolean; withdrawn?: string; id: string; name: string; version: string; description: string; needsFolders: boolean; source: string; installed: boolean; installedVersion: string; updateAvailable: boolean; on: boolean; folders: string[]; readonly?: string[]; error: string; tools: AppTool[] }
type Preview = Details & { id: string; name: string; version: string; description: string; source: string; needsFolders: boolean; defaultFolders: string[]; tools: AppTool[]; warning: string }
type Src = { id: string } | { folder: string } | { registry: string }
type Soon = { id: string; name: string; description: string; homepage: string; icon?: string }
type ListApp = Details & { toolsOnly?: boolean; id: string; name: string; version: string; description: string; size?: number; installed: boolean; installedVersion: string; installedFrom: string; updateAvailable: boolean; tooOld: boolean; minSqirilVersion: string }
type Reply = { ok: boolean; error?: string; app?: AppRow; notes?: string[] }

/** One tile in the grid: an installed app, or one that can be installed from where `src` says. */
type Item = Details & { key: string; id: string; name: string; version: string; description: string; size?: number; src: Src; row?: AppRow; update?: string; tooOld?: boolean; minSqirilVersion?: string }

const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>
const sizeText = (n?: number) => (!n ? "" : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
const sourceText = (src: Src, row?: AppRow) => {
  const s = row?.source ?? ("registry" in src ? "registry" : "folder" in src ? "folder" : "catalog")
  return s === "registry" ? "Sqiril apps list" : s === "folder" ? "A folder on this computer" : "Comes with Sqiril"
}

/** The app's picture, or a plain tile when it has none. The picture is a data address checked by the core, shown as an image, so it cannot run anything. */
function AppIcon({ src, className = "size-12" }: { src: string; className?: string }) {
  return src
    ? <img src={src} alt="" className={cn("shrink-0 rounded-[22%] shadow-sm ring-1 ring-black/5", className)} />
    : <span className={cn("grid shrink-0 place-items-center rounded-[22%] bg-muted", className)}><LayoutGrid className="size-1/2 text-muted-foreground" /></span>
}

/** What an app can do, in plain words, and what the Copilot may do with each tool: a table with "Always allow" or "Ask every time". Changing it saves at once. */
function ToolList({ tools, onChange, busy }: { tools: AppTool[]; onChange?: (changes: Record<string, "always" | "ask">) => void; busy?: boolean }) {
  return (
    <ToolPermissions label="What this app can do, and when it asks you" busy={busy} onChange={onChange}
      tools={tools.map((t) => ({ name: t.name, label: t.does, kind: t.changes ? "changes" : "reads", access: t.access ?? (t.changes ? "ask" : "always") }))} />
  )
}

/** The round button on a tile. It sits inside the tile's own button, so it is a span that acts as a button. */
function Pill({ children, onClick, disabled, quiet }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; quiet?: boolean }) {
  return (
    <span role="button" tabIndex={disabled ? -1 : 0} aria-disabled={disabled}
      onClick={(e) => { e.stopPropagation(); if (!disabled) onClick?.() }}
      onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !disabled) { e.preventDefault(); e.stopPropagation(); onClick?.() } }}
      className={cn("inline-flex h-7 min-w-16 shrink-0 cursor-pointer items-center justify-center rounded-full px-3.5 text-xs font-semibold transition-colors",
        quiet ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary hover:bg-primary/20",
        disabled && "cursor-not-allowed opacity-50")}>{children}</span>
  )
}

function Tile({ it, onOpen }: { it: Item; onOpen: (get: boolean) => void }) {
  const r = it.row
  const status = r?.withdrawn ? <span className="text-destructive">Withdrawn · turned off</span> : r?.error ? <span className="text-destructive">Needs attention</span> : r ? (r.on ? "Installed" : "Installed · off") : it.tooOld ? `Needs Sqiril ${it.minSqirilVersion}` : it.author || sourceText(it.src)
  return (
    <button type="button" onClick={() => onOpen(false)} className="group flex items-center gap-3 rounded-2xl border bg-card p-3 text-left transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      <AppIcon src={it.icon} className="size-14" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-sm font-semibold">{it.name}</span>
        <span className="line-clamp-2 text-xs text-muted-foreground">{it.description}</span>
        <span className="truncate text-[11px] text-muted-foreground">{status}</span>
      </span>
      {r ? (it.update ? <Pill onClick={() => onOpen(true)}>Update</Pill> : <Pill quiet onClick={() => onOpen(false)}>Open</Pill>) : <Pill disabled={it.tooOld} onClick={() => onOpen(true)}>Get</Pill>}
    </button>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="grid gap-3"><h2 className="text-base font-semibold tracking-tight">{title}</h2>{children}</section>
}
const GRID = "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"

/** The strip under an app's name: a few facts, each with a small label, like a store's info bar. */
function InfoStrip({ facts }: { facts: [string, string][] }) {
  return (
    <dl className="grid grid-cols-2 divide-x overflow-hidden rounded-xl border sm:grid-cols-4">
      {facts.map(([k, v]) => <div key={k} className="grid gap-0.5 px-3 py-2 text-center"><dt className="text-[10px] tracking-wide text-muted-foreground uppercase">{k}</dt><dd className="truncate text-sm font-semibold" title={v}>{v}</dd></div>)}
    </dl>
  )
}

/** An app's own page. Actions first (get, update, on or off, remove, and its folders), then what it does, then the details. */
function AppPage({ it, getNow, back, say, changed, installedAs, openScreen }: { it: Item; getNow: boolean; back: () => void; say: (m: string) => void; changed: () => void; installedAs: (id: string) => void; openScreen: () => void }) {
  const r = it.row
  const [p, setP] = useState<Preview | null>(null)
  const [err, setErr] = useState("")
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
  const makeShortcut = async () => {
    setBusy(true); setErr("")
    try { const x = await rpc<{ ok: boolean; error?: string; made?: string[] }>("apps:shortcut", it.id); if (!x.ok) { setErr(x.error ?? "The shortcut could not be made."); return } setSc({ available: true, made: x.made ?? [] }); say(`Shortcut made. It opens ${it.name} straight away, even when Sqiril is closed.`) } finally { setBusy(false) }
  }
  const dropShortcut = async () => {
    setBusy(true); setErr("")
    try { const x = await rpc<{ ok: boolean; error?: string }>("apps:shortcut-remove", it.id); if (!x.ok) { setErr(x.error ?? "The shortcut could not be taken away."); return } setSc((s) => (s ? { ...s, made: [] } : s)); say("Shortcut taken away.") } finally { setBusy(false) }
  }
  const installed = !!r

  useEffect(() => { // an app that is not installed yet is read first (downloaded and checked, for one from the list) to show its tools
    if (installed) return
    rpc<{ ok: boolean; error?: string; preview?: Preview }>("apps:preview", it.src).then((x) => {
      if (x.ok && x.preview) { setP(x.preview); setFolders(x.preview.defaultFolders) } else setErr(x.error ?? "Could not read this app.")
    }).catch(() => setErr("Could not read this app."))
  }, [installed, it.src])

  const run = async (f: () => Promise<Reply>, ok?: string, after?: () => void) => {
    setBusy(true); setErr("")
    try { const x = await f(); if (!x.ok) { setErr(x.error ?? "That did not work."); return false } if (ok) say(ok + (x.notes?.length ? ` ${x.notes.join(" ")}` : "")); after?.(); changed(); return true } finally { setBusy(false) }
  }
  const install = () => run(() => rpc<Reply>("apps:install", it.src, folders, readonly), `${p?.name ?? it.name} is installed and switched on.`, () => { setGetting(false); if (p?.id) installedAs(p.id) })
  const update = () => run(() => rpc<Reply>("apps:install", r?.source === "catalog" ? { id: it.id } : { registry: it.id }, r?.folders ?? [], r?.readonly ?? []), `${it.name} is up to date.`)
  const remove = () => run(async () => { await rpc("apps:remove", it.id); return { ok: true } }, `${it.name} was removed. Files it made are still in your folders.`, back)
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
  const facts: [string, string][] = [["Version", version || "—"], ["Size", sizeText(it.size) || "—"], ["Tools", tools.length ? `${tools.length}` : "—"], ["Access", needsFolders ? "Folders you choose" : "No folders"]]
  const info: [string, string][] = [["Provider", author || "Unknown"], ["Version", version], ["Size", sizeText(it.size)], ["Licence", p?.license || it.license], ["Comes from", sourceText(it.src, r)]]
  const homepage = p?.homepage || it.homepage

  return (
    <div className="rise mx-auto flex w-full max-w-4xl flex-col gap-6 px-8 py-8">
      <button type="button" onClick={back} className="flex w-fit items-center gap-1.5 text-sm text-primary hover:underline"><ArrowLeft className="size-4" />Apps</button>

      <header className="flex items-start gap-5">
        <AppIcon src={icon} className="size-24" />
        <div className="grid min-w-0 flex-1 gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{name}</h1>
          <p className="text-sm text-muted-foreground">{description}</p>
          <p className="text-xs text-muted-foreground">{[author, sourceText(it.src, r)].filter(Boolean).join(" · ")}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {!r && !getting && <Button disabled={busy || it.tooOld || !p} onClick={() => setGetting(true)} className="rounded-full px-6">{p || err ? "Get" : "Reading…"}</Button>}
            {r?.screen && r.on && !r.error && !r.withdrawn && <Button onClick={openScreen} className="rounded-full px-6">Open</Button>}
            {r?.screen && sc && (sc.available
              ? (sc.made.length
                ? <><span className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs" title={sc.made.join("\n")}><Link2 className="size-3.5 text-primary" />Shortcut added</span><Button variant="ghost" size="sm" disabled={busy} onClick={() => void dropShortcut()} className="rounded-full text-muted-foreground">Take it away</Button></>
                : <Button variant="outline" disabled={busy} onClick={() => void makeShortcut()} className="rounded-full px-4" title={`Put ${name} on your desktop and in your applications menu`}><Link2 className="size-3.5" />Create shortcut</Button>)
              : <span className="text-xs text-muted-foreground" title={sc.why}>{sc.why}</span>)}
            {r && it.update && <Button disabled={busy} onClick={update} className="rounded-full px-6">{busy ? "Updating…" : `Update to ${it.update}`}</Button>}
            {r && !r.error && <label className="flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs">{r.on ? "On" : "Off"}<Switch checked={r.on} disabled={busy} aria-label={`${name} on or off`} onCheckedChange={(v) => run(() => rpc<Reply>("apps:on", it.id, v))} /></label>}
            {r && <Button variant="ghost" size="sm" disabled={busy} onClick={remove} className="rounded-full text-destructive"><Trash2 className="size-3.5" />Remove</Button>}
            {it.tooOld && <span className="text-xs text-destructive">Needs Sqiril {it.minSqirilVersion} or newer.</span>}
          </div>
        </div>
      </header>

      {r?.withdrawn && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive"><b>This version was withdrawn and is switched off.</b> {r.withdrawn} Update it from the list when a new version is out, or remove it.</p>}
      {err && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</p>}
      {r?.error && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">{r.error}</p>}

      {getting && p && (
        <section className="grid gap-4 rounded-2xl border bg-muted/30 p-4" aria-label={`Install ${name}`}>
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

      {r && needsFolders && (
        <Section title="Folders it may use">
          <p className="-mt-1 text-xs text-muted-foreground">For each folder choose whether it can change files there or only read them. Changes are saved straight away, and files the app made stay where they are.</p>
          <FolderChooser value={folders} onChange={(next) => void saveFolders(next)} disabled={busy} readonly={readonly} onReadonly={(ro) => void saveFolders(folders, ro)} />
        </Section>
      )}

      {r && needsFolders && folders.length > 0 && (
        <Section title="Files">
          <p className="-mt-1 text-xs text-muted-foreground">What is inside those folders, and nothing else. {r.screen ? "Open a file in the app from here, or make and rename folders where it may change things." : "Make and rename folders where it may change things."}</p>
          <AppFiles id={it.id} name={name} folders={folders} readonly={readonly} canOpen={!!r.screen && r.on && !r.error && !r.withdrawn} />
        </Section>
      )}

      <Section title="What it can do">
        {!r && !p && !err && <div className="grid gap-2">{[0, 1, 2].map((i) => <div key={i} className="h-9 animate-pulse rounded-lg bg-muted" />)}</div>}
        {tools.length > 0 && <>
          <p className="-mt-1 text-xs text-muted-foreground">{tools.length} tools: {tools.length - changes} only read, {changes} change files. {installed ? "Choose for each one whether the Copilot may use it without asking." : "These are the choices it starts with; you can change them after you add it."}</p>
          <ToolList tools={tools} busy={busy} onChange={installed ? (c) => void run(() => rpc<Reply>("apps:access", it.id, c)) : undefined} />
        </>}
      </Section>

      {about && <Section title="About"><p className="text-sm leading-relaxed whitespace-pre-line">{about}</p></Section>}

      <Section title="Details">
        <InfoStrip facts={facts} />
        <dl className="grid divide-y rounded-xl border text-sm">
          {info.filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex gap-3 px-3 py-2"><dt className="w-28 shrink-0 text-muted-foreground">{k}</dt><dd className="min-w-0 flex-1 truncate">{v}</dd></div>)}
          {homepage && <div className="flex gap-3 px-3 py-2"><dt className="w-28 shrink-0 text-muted-foreground">Website</dt><dd className="min-w-0 flex-1 truncate"><a href={homepage} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-2 hover:underline">{homepage.replace(/^https:\/\//, "")}</a></dd></div>}
        </dl>
      </Section>
    </div>
  )
}

/** The form for an app someone built or was given: a folder with an app.json. Looking at it opens its page, like any other app. */
function FromFolder({ open }: { open: (folder: string) => void }) {
  const [folder, setFolder] = useState("")
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-dashed p-3">
      <span className="grid size-14 shrink-0 place-items-center rounded-[22%] bg-muted"><FolderPlus className="size-6 text-muted-foreground" /></span>
      <div className="grid min-w-0 flex-1 gap-1.5">
        <span className="text-sm font-semibold">An app from a folder</span>
        <div className="flex gap-2"><Input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="Full path of the app's folder" aria-label="Full path of the app's folder" className="h-8 font-mono text-xs" /><Button size="sm" variant="outline" disabled={!folder.trim()} onClick={() => open(folder.trim())}>Look</Button></div>
        <span className="text-[11px] text-muted-foreground">Not checked by Sqiril. It can only use the folders you choose, but it can still use the internet, so only use apps you trust.</span>
      </div>
    </div>
  )
}

export function AppsPage() {
  const [rows, setRows] = useState<AppRow[]>([])
  const [listed, setListed] = useState<ListApp[] | null>(null)
  const [listErr, setListErr] = useState("")
  const [msg, setMsg] = useState("")
  const [q, setQ] = useState("")
  const [open, setOpen] = useState<{ key: string; get: boolean; folder?: Item } | null>(null)
  const [screen, setScreen] = useState<{ id: string; name: string } | null>(null) // an app's own screen, shown in place of the page
  const [soon, setSoon] = useState<Soon[]>([])
  const cloud = useCloudStatus()
  const load = useCallback(() => rpc<AppRow[]>("apps:list").then(setRows).catch(() => {}), [])
  // The list is read from the site each time. `blank`: show the loading placeholders while it is read, never the list from before (a reload after your own
  // install or removal keeps the page as it is and swaps in the new list, so an open app page does not close under you).
  const loadList = useCallback((blank = true) => {
    setListErr("")
    if (blank) { setListed(null); setSoon([]) }
    return rpc<{ ok: boolean; error?: string; apps?: ListApp[]; soon?: Soon[] }>("apps:registry").then((r) => { if (r.ok) { setListed(r.apps ?? []); setSoon(r.soon ?? []) } else { setListed([]); setSoon([]); setListErr(r.error ?? "Could not read the apps list.") } }).catch(() => { setListed([]); setSoon([]); setListErr("Could not read the apps list.") })
  }, [])
  useEffect(() => { void load(); void loadList() }, [load, loadList])
  useEffect(() => { if (cloud.s?.live && listErr) void loadList() }, [cloud.s?.live]) // eslint-disable-line react-hooks/exhaustive-deps
  const changed = useCallback(() => { void load(); void loadList(false) }, [load, loadList])

  const { installed, available } = useMemo(() => {
    const onList = new Map((listed ?? []).map((a) => [a.id, a]))
    const builtIn = new Set(rows.filter((r) => r.source === "catalog").map((r) => r.id))
    const installed: Item[] = rows.filter((r) => r.installed && !r.toolsOnly && !onList.get(r.id)?.toolsOnly).map((r) => {
      const l = onList.get(r.id)
      return { ...r, key: r.id, size: l?.size, src: (r.source === "registry" ? { registry: r.id } : { id: r.id }) as Src, row: r, update: r.updateAvailable ? r.version : l?.updateAvailable ? l.version : undefined }
    })
    const available: Item[] = [
      ...rows.filter((r) => !r.installed && r.source === "catalog" && !r.toolsOnly).map((r) => ({ ...r, key: r.id, src: { id: r.id } as Src })),
      ...(listed ?? []).filter((a) => !a.installed && !builtIn.has(a.id) && !a.toolsOnly).map((a) => ({ ...a, key: a.id, src: { registry: a.id } as Src })),
    ]
    return { installed, available }
  }, [rows, listed])

  // After an install the app moves from the list to "Installed", and its page follows it there by id.
  const current = open && (open.folder ?? [...installed, ...available].find((i) => i.key === open.key))
  if (screen) return <AppScreen id={screen.id} name={screen.name} back={() => setScreen(null)} />
  if (open && current) return <AppPage key={`${current.key}:${!!current.row}`} it={current} getNow={open.get} back={() => setOpen(null)} say={setMsg} changed={changed} installedAs={(id) => setOpen({ key: id, get: false })} openScreen={() => { const r = current.row; if (r && !openAppWindow(r.id)) setScreen({ id: r.id, name: r.name }) }} />

  const match = (it: Item) => !q.trim() || `${it.name} ${it.description} ${it.author}`.toLowerCase().includes(q.trim().toLowerCase())
  const shownInstalled = installed.filter(match), shownAvailable = available.filter(match)
  const show = (it: Item, get: boolean) => { setMsg(""); setOpen({ key: it.key, get }) }
  return (
    <PageShell wide icon={LayoutGrid} title="Apps" description="Add-ons with a screen of their own that give the Copilot new abilities. Tool packs without a screen, like File tools, and ready-made MCP servers are on the MCP servers page; site guides are on Site packs. You choose which folders an app may use, and anything that changes a file asks you first."
      actions={<div className="flex items-center gap-2"><CloudPill {...cloud} /><div className="relative"><Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search apps, guides and plugins" className="h-8 w-48 pl-8 text-xs" /></div></div>}>
      {msg && <p role="status" className="rounded-xl bg-muted px-3 py-2 text-xs">{msg}</p>}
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


      <FromFolder open={(folder) => { setMsg(""); setOpen({ key: `folder:${folder}`, get: true, folder: { key: `folder:${folder}`, id: "", name: folder.split(/[\\/]/).filter(Boolean).pop() || "App", version: "", description: "An app from a folder on this computer.", about: "", author: "", homepage: "", license: "", icon: "", src: { folder } } }) }} />
    </PageShell>
  )
}
