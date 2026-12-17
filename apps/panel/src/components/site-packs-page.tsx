import { segs } from "@/lib/route"
import { ArrowLeft, FilePlus, FolderInput, FileText, FolderOpen, Globe, Pencil, Play, Save, Search, Trash2, X } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { PackIcon, Switch } from "@/components/pack-icon"
import { core } from "@/lib/core"
import { Maps } from "@/components/site-maps"
import { Guide } from "@/components/site-guide-tab"
import type { PackTestResult, PermissionGrant, PermissionKind, ShortcutInfo, SitePack } from "@/env"

type Tab = "overview" | "guide" | "maps" | "recordings" | "shortcuts" | "permissions" | "tests" | "files"
type FileRow = { path: string; size: number; editable: boolean }

// Maps, permissions and the overview are what most people use. The rest (the written guide, recordings, shortcuts, tests, raw files) are behind "More".
const MAIN_TABS = new Set<Tab>(["overview", "maps", "permissions"])
const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: "overview", label: "Overview", hint: "What Sqiril knows about this site in general: the guide and the tips it picked up." },
  { id: "guide", label: "Guide", hint: "How this site works and how to do each task on it. Sqiril reads it before it acts and follows the operation that fits what you ask." },
  { id: "maps", label: "Maps", hint: "Whole tasks written down as steps, so Sqiril can do them by itself without asking the AI at each step. Sqiril keeps one up to date when the site changes; a map you edit is yours, and it only suggests changes to it." },
  { id: "recordings", label: "Recordings", hint: "Tasks you showed Sqiril once on this site with /record in the side panel. Passwords are never recorded." },
  { id: "shortcuts", label: "Shortcuts", hint: "Addresses that open a result directly, like a search page, so Sqiril does not have to click through." },
  { id: "permissions", label: "Permissions", hint: "What Sqiril may do on this site without asking you each time. Switch one off to be asked again. You can also just tell the Copilot: \"always allow uploads here\" or \"ask me before spending money again\"." },
  { id: "tests", label: "Tests", hint: "Check that the Copilot still finds and follows the guide on the real site." },
  { id: "files", label: "Files (advanced)", hint: "The raw files of this site's folder. Most people never need this tab." },
]
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`)
const q = () => new URLSearchParams(location.search)
/** Sub-tab state (?file=) is written in place, so it does not add a Back step for every click. */
export const setParam = (k: string, v: string | null) => { const p = q(); if (v) p.set(k, v); else p.delete(k); const s = p.toString(); history.replaceState(null, "", s ? `?${s}` : location.pathname) }
const packFromUrl = () => segs()[0] === "packs" ? segs()[1] ?? "" : ""
const isTab = (t: string | null): t is Tab => TABS.some((x) => x.id === t)
const SOURCE: Record<string, string> = { learned: "learned by Sqiril", pack: "imported", user: "written by you", imported: "imported", project: "from a project folder" }
const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago` }
const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p
/** Where a site's knowledge came from; for a project folder, which one and when its changes were last picked up. */
const sourceOf = (x: SitePack) => x.source === "project" && x.projects?.length ? `from the project ${base(x.projects[x.projects.length - 1])}${x.projectSynced ? `, updated ${ago(x.projectSynced)}` : ""}` : SOURCE[x.source] ?? "learned by Sqiril"

/** learned / verified / broken, for a shortcut Sqiril learned. */
function Badge({ status }: { status: string }) {
  const [label, cls] = status === "verified" ? ["verified", "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"]
    : status === "broken" ? ["broken", "bg-destructive/15 text-destructive"]
    : ["learned, not yet checked", "bg-amber-500/15 text-amber-700 dark:text-amber-400"]
  return <span className={`rounded-full px-2 py-0.5 text-[11px] ${cls}`}>{label}</span>
}
const record = (successes: number, fails: number, last: string) => `${successes} successful run${successes === 1 ? "" : "s"}${fails ? ` · failed ${fails} time${fails === 1 ? "" : "s"} in a row` : ""}${last ? ` · last used ${last}` : ""}`

// sqiril://packs : what Sqiril knows about each website. Left: the sites. Right: one site's overview, guide, maps, shortcuts, tests and files.
export function SiteKnowledgePage() {
  const [rows, setRows] = useState<SitePack[]>([])
  const [sel, setSel] = useState("") // site folder path, "" = the list
  const [tab, setTab] = useState<Tab>("overview")
  const [more, setMore] = useState(false)
  const [filter, setFilter] = useState("")
  const [ok, setOk] = useState("")
  const [err, setErr] = useState("")
  const [res, setRes] = useState<Record<string, PackTestResult[]>>({})
  const [testing, setTesting] = useState("")
  const [prog, setProg] = useState("")
  const startedRun = useRef(false)
  const [icons, setIcons] = useState<Record<string, string>>({})

  const [loaded, setLoaded] = useState(false)
  const rowsRef = useRef<SitePack[]>([])
  rowsRef.current = rows
  const load = useCallback(() => window.sqiril.packsList().then((r) => { setRows(r); setLoaded(true) }).catch(() => setLoaded(true)), [])
  useEffect(() => { window.sqiril.packsIcons().then(setIcons).catch(() => {}) }, [rows])
  useEffect(() => { load(); return window.sqiril.onPacksChanged(load) }, [load])
  useEffect(() => window.sqiril.onPackTestProgress((p) => setProg(`${p.done}/${p.total}`)), [])
  useEffect(() => { document.title = "Site packs" }, [])

  const cur = rows.find((r) => r.path === sel) ?? null
  const flash = (m: string, bad = false) => { setOk(bad ? "" : m); setErr(bad ? m : "") }

  // The address is the source of truth for where you are:
  //   /packs/<host>?tab=overview|guide|maps|shortcuts|tests|files   one site and its tab      &file=<path> (Files tab)
  //   /packs/<host>?run=1                                      open the site's tests and run them once
  const ready = useRef(false)
  const applyUrl = useCallback((list: SitePack[]) => {
    const p = q(), id = packFromUrl()
    const r = id ? list.find((x) => x.id === id) : null
    if (!r) { setSel(""); return }
    setSel(r.path)
    setTab(p.get("run") ? "tests" : isTab(p.get("tab")) ? (p.get("tab") as Tab) : "overview")
  }, [])
  useEffect(() => {
    if (!loaded || ready.current) return
    applyUrl(rows)
    const r = q().get("run") ? rows.find((x) => x.id === packFromUrl()) : null
    if (r && !startedRun.current) { startedRun.current = true; history.replaceState(null, "", `/packs/${encodeURIComponent(r.id)}?tab=tests`); runTests(r.path) }
    ready.current = true
  }, [loaded]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const on = () => applyUrl(rowsRef.current); window.addEventListener("popstate", on); return () => window.removeEventListener("popstate", on) }, [applyUrl])
  // Every change of site or tab becomes a Back/Forward step.
  useEffect(() => {
    if (!ready.current) return
    const p = new URLSearchParams(), old = q()
    let path = "/packs"
    if (cur) {
      path = `/packs/${encodeURIComponent(cur.id)}`; p.set("tab", tab)
      if (packFromUrl() === cur.id && old.get("tab") === tab) { const v = old.get("file"); if (v) p.set("file", v) }
    } else if (sel) return // the site is not in the list yet
    const s = p.toString(), to = s ? `${path}?${s}` : path
    if (to !== location.pathname + location.search) history.pushState(null, "", to)
  }, [sel, tab, cur?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const runTests = async (path: string) => {
    setErr(""); setOk(""); setTesting(path); setProg(""); setTab("tests")
    const r = await window.sqiril.packsTest(path)
    setTesting("")
    if (r.ok && r.results) setRes((m) => ({ ...m, [path]: r.results! })); else flash(r.error || "Could not run the tests.", true)
  }

  const removeSite = async (x: SitePack) => {
    if (!window.confirm(`Delete everything Sqiril knows about ${x.name || x.host}? Its guide, maps, tips and shortcuts are deleted. Sqiril starts learning the site again from your next task.`)) return
    const r = await window.sqiril.packsRemove(x.path)
    if (r.ok) { flash(`Deleted what Sqiril knew about ${x.name || x.host}.`); setSel("") } else flash(r.error || "Could not delete.", true)
    load()
  }

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase()
    return f ? rows.filter((r) => `${r.name} ${r.host} ${r.operations.map((o) => o.name).join(" ")}`.toLowerCase().includes(f)) : rows
  }, [rows, filter])

  const listView = sel === ""
  return (
    <div className="min-h-full text-foreground">
      <main>
        <div className="rise mx-auto grid w-full max-w-6xl gap-4 px-8 py-8">
          {listView && (
            <header className="grid gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="flex flex-1 items-center gap-2 text-lg font-semibold"><Globe className="size-5" />Site packs</h1>
                <div className="relative"><Search className="pointer-events-none absolute top-2 left-2 size-3.5 text-muted-foreground" /><input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search sites" spellCheck={false} className="w-56 rounded-md border bg-background py-1.5 pr-2 pl-7 text-xs" /></div>
                <Button variant="outline" size="sm" title="Add what a web project's .sqiril folder says about its site (its guide)" onClick={async () => { const r = await window.sqiril.packsImportProject(); if (r.ok) { flash(`Added "${r.name}" (${r.operations} operation${r.operations === 1 ? "" : "s"}).`); load() } else if (r.error) flash(r.error, true) }}><FolderInput />Add a pack from a project…</Button>
              </div>
              <p className="text-xs text-muted-foreground">Sqiril learns how each website works while it does tasks for you: a guide with how to do each task, tips, and shortcuts to pages. It all stays on this computer and nothing is shared unless you publish it. Open a site to read it, fix it, switch it off or delete it.</p>
              <details className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                <summary className="cursor-pointer font-medium text-foreground">How do I create and publish a site pack?</summary>
                <div className="mt-2 grid gap-2">
                  <p><b className="text-foreground">What a pack is.</b> One folder per website: a guide (how the site works and how to do each task on it), maps, shortcuts and optional tests. Sqiril uses the pack whenever it works on that site.</p>
                  <p><b className="text-foreground">Three ways to get one.</b> (1) Let Sqiril learn it: finish a task on a site and it saves tips and shortcuts by itself; a coding agent can also add operations to the guide. (2) Write one in your web project: a <code>.sqiril</code> folder with <code>site.json</code> (id, name, <code>matches</code> such as <code>https://*.myshop.com/*</code>), and <code>GUIDE.md</code> (its <b>Operations</b> section says how to do each task), then press "Add a pack from a project…". Sqiril checks it and refuses one that breaks its rules. (3) Open a pack and use its Files tab to edit the files directly.</p>
                  <p><b className="text-foreground">Publishing it for everyone.</b> Packs you add stay on this computer. To give every Sqiril user your site's pack, run <code>sqiril-copilot test --publish=public</code> in the project. It runs all the tests and, only if every one passes, writes <code>public/.well-known/sqiril.json</code> (use the folder your site serves as is). Deploy that file with your site. Sqiril reads it from <code>https://yoursite/.well-known/sqiril.json</code> when someone uses the Copilot on your site. Development addresses (localhost, *.test) are swapped for your live address, and tests are not published.</p>
                  <p>A GitHub Action can do the same on every release: set <code>publish: public</code>.</p>
                </div>
              </details>
            </header>
          )}
          {!listView && <div><Button variant="ghost" size="sm" onClick={() => { setSel(""); setOk(""); setErr("") }}><ArrowLeft />All packs</Button></div>}
          {ok && <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">{ok}</p>}
          {err && <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</p>}

          {listView && (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 min-[1900px]:grid-cols-5">
              {shown.map((x) => {
                return (
                  <div key={x.path} className={`grid content-between gap-3 rounded-xl border p-4`}>
                    <div className="flex gap-3">
                      <PackIcon name={x.name || x.id} icon={icons[x.path]} />
                      <div className="grid min-w-0 flex-1 content-start gap-1">
                        <span className="truncate font-medium">{x.name || x.host}</span>
                        <span className="truncate text-xs text-muted-foreground">{x.ok ? `${x.host} · ${sourceOf(x)}` : "Has problems and is not used."}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      <span className="rounded-full bg-muted px-2 py-0.5">{x.operations.length} operation{x.operations.length === 1 ? "" : "s"}</span>
                      {x.maps.length > 0 && <span className="rounded-full bg-muted px-2 py-0.5">{x.maps.length} map{x.maps.length === 1 ? "" : "s"}</span>}
                      <span className="rounded-full bg-muted px-2 py-0.5">{x.shortcuts.length} shortcut{x.shortcuts.length === 1 ? "" : "s"}</span>
                      <span className="rounded-full bg-muted px-2 py-0.5">{x.tips.length} tip{x.tips.length === 1 ? "" : "s"}</span>
                      {!x.ok && <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-destructive">needs fixing</span>}
                      {res[x.path] && <span className={`rounded-full px-2 py-0.5 ${res[x.path].every((t) => t.pass) ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-destructive/15 text-destructive"}`}>{res[x.path].filter((t) => t.pass).length}/{res[x.path].length} tests passed</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="sm" onClick={() => { setSel(x.path); setTab("overview") }}>Open</Button>
                      <span className="flex-1" />
                      <Button variant="ghost" size="icon-sm" aria-label="Delete what Sqiril knows about this site" title="Delete what Sqiril knows about this site" onClick={() => removeSite(x)}><Trash2 /></Button>
                    </div>
                  </div>
                )
              })}
              {!shown.length && <p className="col-span-full rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">{rows.length ? (filter.trim() ? "No site matches your search." : "No site matches your search.") : "Sqiril has not learned about any site yet. Ask the copilot to do something on a website and what it learns shows up here."}</p>}
            </div>
          )}

          {cur && (
            <>
              <header className="flex flex-wrap items-center gap-2">
                <PackIcon name={cur.name || cur.id} icon={icons[cur.path]} size={48} />
                <div className="grid min-w-0 flex-1">
                  <h2 className="truncate text-lg font-semibold">{cur.name || cur.host}</h2>
                  <p className="truncate text-xs text-muted-foreground" title={cur.path}>{cur.ok ? `${cur.host} · ${sourceOf(cur)}` : "Has problems and is not used."}</p>
                </div>
                <Button variant="ghost" size="icon-sm" aria-label="Show folder" title="Show the folder" onClick={() => window.sqiril.packsReveal(cur.path)}><FolderOpen /></Button>
                <Button variant="ghost" size="icon-sm" aria-label="Delete what Sqiril knows about this site" title="Delete what Sqiril knows about this site" onClick={() => removeSite(cur)}><Trash2 /></Button>
              </header>
              <nav className="flex gap-1 border-b">
                {TABS.filter((t) => MAIN_TABS.has(t.id) || more || t.id === tab).map((t) => <button key={t.id} onClick={() => setTab(t.id)} className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${tab === t.id ? "border-foreground font-medium" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{t.label}{t.id === "guide" && cur.operations.length > 0 && <span className="ml-1 text-xs text-muted-foreground">{cur.operations.length}</span>}{t.id === "maps" && cur.maps.length > 0 && <span className="ml-1 text-xs text-muted-foreground">{cur.maps.length}</span>}{t.id === "shortcuts" && cur.shortcuts.length > 0 && <span className="ml-1 text-xs text-muted-foreground">{cur.shortcuts.length}</span>}</button>)}
              <button onClick={() => setMore((m) => !m)} className="-mb-px ml-auto border-b-2 border-transparent px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground" aria-expanded={more}>{more ? "Less" : "More"}</button>
              </nav>

              <p className="-mt-2 text-xs text-muted-foreground">{TABS.find((t) => t.id === tab)?.hint}</p>
              {tab === "overview" && <Overview x={cur} flash={flash} onEditGuide={() => setTab("guide")} />}
              {tab === "guide" && <Guide key={cur.path} x={cur} flash={flash} />}
              {tab === "maps" && <Maps key={cur.path} x={cur} flash={flash} />}
              {tab === "recordings" && <Recordings key={cur.path} x={cur} />}
              {tab === "shortcuts" && <Shortcuts x={cur} flash={flash} />}
              {tab === "permissions" && <Permissions key={cur.path} x={cur} flash={flash} />}
              {tab === "tests" && <Tests x={cur} results={res[cur.path]} testing={testing === cur.path} prog={prog} onRun={() => runTests(cur.path)} onFiles={() => setTab("files")} />}
              {tab === "files" && <Files key={cur.path} x={cur} flash={flash} />}
            </>
          )}
        </div>
      </main>
    </div>
  )
}

type Flash = (m: string, bad?: boolean) => void

function Overview({ x, flash, onEditGuide }: { x: SitePack; flash: Flash; onEditGuide: () => void }) {
  const forget = async (t: string) => { const r = await window.sqiril.packsTipRemove(x.path, t); if (!r.ok) flash(r.error || "Could not remove the tip.", true) }
  return (
    <section className="grid gap-4 text-sm">
      {x.errors.length > 0 && (
        <div className="grid gap-1 rounded-md border border-destructive/40 p-3"><p className="text-xs font-medium text-destructive">Sqiril does not use this site's knowledge until these are fixed:</p>{x.errors.map((m) => <p key={m} className="text-xs text-destructive">{m}</p>)}<p className="text-xs text-muted-foreground">Fix them in the Files tab, or delete the site.</p></div>
      )}
      <div className="grid gap-1"><p className="text-xs font-medium">Used on</p><div className="flex flex-wrap gap-1.5">{x.matches.length ? x.matches.map((m) => <span key={m} className="rounded-full bg-muted px-2 py-0.5 text-[11px]">{m.replace(/^https?:\/\//, "").replace(/\/\*$/, "")}</span>) : <span className="text-xs text-muted-foreground">No addresses.</span>}</div></div>
      <div className="grid gap-1">
        <div className="flex items-center gap-2"><p className="text-xs font-medium">Guide</p><button className="text-xs text-muted-foreground underline hover:text-foreground" onClick={onEditGuide}>Edit</button></div>
        {x.guide ? <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border bg-muted/30 p-3 font-sans text-xs">{x.guide}</pre> : <p className="text-xs text-muted-foreground">No guide yet. Sqiril adds tips below as it learns; you can write a guide here too.</p>}
      </div>
      <div className="grid gap-1">
        <p className="text-xs font-medium">Tips Sqiril learned ({x.tips.length})</p>
        {x.tips.length ? <ul className="grid gap-1">{x.tips.map((t) => (
          <li key={t} className="flex items-start gap-2 rounded-md border px-3 py-1.5 text-xs"><span className="min-w-0 flex-1">{t}</span><button aria-label="Forget this tip" title="Forget this tip" className="text-muted-foreground hover:text-foreground" onClick={() => forget(t)}><X className="size-3.5" /></button></li>
        ))}</ul> : <p className="text-xs text-muted-foreground">None yet. After a task goes well, Sqiril notes what made it work (where a button is, which step order worked).</p>}
      </div>
    </section>
  )
}

type Rec = { name: string; task: string; start: string; steps: number; created: string }
const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>

function Recordings({ x }: { x: SitePack }) {
  const [rows, setRows] = useState<Rec[]>([])
  const [open, setOpen] = useState("")
  const [text, setText] = useState("")
  const load = () => rpc<Rec[]>("packs:recordings", x.path).then(setRows).catch(() => {})
  useEffect(() => { load() }, [x.path])
  useEffect(() => { if (open) rpc<{ text: string } | null>("recordings:get", open).then((r) => setText(r?.text ?? "")).catch(() => setText("")) }, [open])
  const del = async (r: Rec) => { if (!window.confirm(`Delete the recording "${r.name}"?`)) return; await rpc("recordings:delete", r.name); if (open === r.name) setOpen(""); load() }
  return (
    <section className="grid gap-3">
      {rows.map((r) => (
        <div key={r.name} className="grid gap-2 rounded-lg border p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="grid min-w-0 flex-1 gap-0.5 text-left" onClick={() => setOpen(open === r.name ? "" : r.name)}>
              <span className="truncate font-medium">{r.name}</span><span className="truncate text-xs text-muted-foreground">{r.task}</span>
            </button>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px]">{r.steps} steps</span>
            <Button variant="ghost" size="icon-sm" aria-label="Delete recording" title="Delete this recording" onClick={() => del(r)}><Trash2 /></Button>
          </div>
          {open === r.name && <pre className="max-h-80 overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap">{text || "…"}</pre>}
        </div>
      ))}
      {!rows.length && <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">No recordings for this site yet. In the side panel, type /record and a task, do it once on this site, then press Done.</p>}
    </section>
  )
}

// What Sqiril may do here without asking. "Always" is saved; "this session" lasts until Sqiril is closed. Both can be switched back to asking.
function Permissions({ x, flash }: { x: SitePack; flash: Flash }) {
  const [data, setData] = useState<{ kinds: PermissionKind[]; grants: PermissionGrant[] } | null>(null)
  const load = useCallback(() => { window.sqiril.permissionsList().then(setData) }, [])
  useEffect(() => { load(); return window.sqiril.onPermissionsChanged(load) }, [load])
  if (!data) return null
  const host = x.host
  const how = (kind: string, scope: string) => data.grants.find((g) => g.kind === kind && g.scope === scope)?.how
  const set = async (kind: string, scope: string, h: "always" | "session" | "ask") => { const r = await window.sqiril.permissionsSet(kind, scope, h); if (!r.ok) flash(r.error || "Could not change the permission.", true); else load() }
  const row = (k: PermissionKind, scope: string) => {
    const h = how(k.kind, scope)
    return (
      <div key={k.kind + scope} className="flex items-center gap-3 rounded-lg border p-3 text-sm">
        <div className="min-w-0 flex-1"><p className="font-medium">{k.label}</p><p className="text-xs text-muted-foreground">{k.hint}</p></div>
        {h === "session" && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-400">this session only</span>}
        {k.strict
          ? <span className="text-xs text-muted-foreground">Always asks</span>
          : <><Switch on={!!h} label={`${k.label}: ${h ? "allowed" : "ask me"}`} onChange={(v) => set(k.kind, scope, v ? "always" : "ask")} /><span className="w-16 text-xs text-muted-foreground">{h ? "Allowed" : "Ask me"}</span></>}
      </div>
    )
  }
  const siteKinds = data.kinds.filter((k) => k.scope === "site"), allKinds = data.kinds.filter((k) => k.scope === "all")
  const services = data.grants.filter((g) => data.kinds.find((k) => k.kind === g.kind)?.scope === "connector")
  const label = (kind: string) => data.kinds.find((k) => k.kind === kind)?.label ?? kind
  return (
    <section className="grid gap-5">
      <div className="grid gap-2">
        <p className="text-sm font-medium">On {host || x.name}</p>
        {host ? siteKinds.map((k) => row(k, host)) : <p className="text-xs text-muted-foreground">This pack is not tied to one site, so there is nothing to allow here.</p>}
        <p className="text-xs text-muted-foreground">Sqiril never types passwords or card details, whatever is switched on. Anything not listed here is still asked every time. The approval card in the chat has the same choices: "Allow for this session" and "Always allow".</p>
      </div>
      <div className="grid gap-2">
        <p className="text-sm font-medium">Everywhere</p>
        {allKinds.map((k) => row(k, "*"))}
        {services.map((g) => (
          <div key={g.kind + g.scope} className="flex items-center gap-3 rounded-lg border p-3 text-sm">
            <div className="min-w-0 flex-1"><p className="font-medium">{label(g.kind)}: {g.scope}</p></div>
            {g.how === "session" && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-400">this session only</span>}
            <Button variant="outline" size="sm" onClick={() => set(g.kind, g.scope, "ask")}>Ask me again</Button>
          </div>
        ))}
      </div>
    </section>
  )
}

function Shortcuts({ x, flash }: { x: SitePack; flash: Flash }) {
  const del = async (s: ShortcutInfo) => { const r = await window.sqiril.packsShortcutRemove(x.path, s.url); if (r.ok) flash("Deleted the shortcut."); else flash(r.error || "Could not delete.", true) }
  return (
    <section className="grid gap-3">
      {x.shortcuts.map((s) => (
        <div key={s.url} className="grid gap-1 rounded-lg border p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 flex-1 break-all text-xs">{s.url}</code><Badge status={s.status} /><Button variant="ghost" size="icon-sm" aria-label="Delete" title="Delete this shortcut" onClick={() => del(s)}><Trash2 /></Button></div>
          <p className="text-xs text-muted-foreground">{s.description}</p>
          <p className="text-xs text-muted-foreground">{record(s.successes, s.fails, s.lastUsed)}{s.status === "broken" ? ". Hidden from Sqiril until a successful run replaces it." : ""}</p>
        </div>
      ))}
      {!x.shortcuts.length && <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">No shortcuts yet. When a task lands on an address that holds what you asked for (a search results page, a filtered list), Sqiril keeps it as a template with a blank for your words.</p>}
    </section>
  )
}

// Every file of the site's folder. Edits are checked against the whole folder; if one would break it, the old file is kept.
function Files({ x, flash }: { x: SitePack; flash: (m: string, bad?: boolean) => void }) {
  const [files, setFiles] = useState<FileRow[]>([])
  const [open, setOpen] = useState("")
  const [text, setText] = useState("")
  const [saved, setSaved] = useState("")
  const [busy, setBusy] = useState(false)
  const dirty = !!open && text !== saved
  const refresh = useCallback(async () => { const r = await window.sqiril.packsFiles(x.path); if (r.ok) setFiles(r.files ?? []) }, [x.path])
  useEffect(() => { refresh() }, [refresh, x.ok])
  // Open the file named in the address once the list is in.
  const fromUrl = useRef(q().get("file"))
  useEffect(() => { const f = files.find((y) => y.path === fromUrl.current); if (f) { fromUrl.current = null; pick(f) } }, [files]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (files.length || open) setParam("file", open || null) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (f: FileRow) => {
    if (dirty && !window.confirm("Discard your unsaved changes to this file?")) return
    if (!f.editable) { flash("That file cannot be shown here (only .md, .json, .yml and .txt under 60 KB).", true); return }
    const r = await window.sqiril.packsFileGet(x.path, f.path)
    if (r.ok) { setOpen(f.path); setText(r.text ?? ""); setSaved(r.text ?? "") } else flash(r.error || "Could not open the file.", true)
  }
  const save = async () => {
    setBusy(true)
    const r = await window.sqiril.packsFileSave(x.path, open, text)
    setBusy(false)
    if (r.ok) { setSaved(text); flash(`Saved ${open}.${r.warnings?.length ? " Warnings: " + r.warnings.join(" ") : ""}`); refresh() } else flash(r.error || "Could not save.", true)
  }
  const create = async () => {
    const name = window.prompt("New file (for example tests/search.yml):", "notes.md")
    if (!name) return
    const r = await window.sqiril.packsFileSave(x.path, name.trim(), "")
    if (r.ok) { flash(`Created ${name}.`); await refresh(); setOpen(name.trim()); setText(""); setSaved("") } else flash(r.error || "Could not create the file.", true)
  }
  const rename = async () => {
    const to = window.prompt("Rename to:", open)
    if (!to || to === open) return
    if (dirty && !window.confirm("Your unsaved changes will be lost. Rename anyway?")) return
    const r = await window.sqiril.packsFileRename(x.path, open, to.trim())
    if (r.ok) { flash(`Renamed to ${to}.`); setOpen(""); setText(""); setSaved(""); refresh() } else flash(r.error || "Could not rename.", true)
  }
  const del = async () => {
    if (!window.confirm(`Delete ${open}? This cannot be undone.`)) return
    const r = await window.sqiril.packsFileDelete(x.path, open)
    if (r.ok) { flash(`Deleted ${open}.`); setOpen(""); setText(""); setSaved(""); refresh() } else flash(r.error || "Could not delete.", true)
  }
  // Group by folder for a simple tree.
  const groups = useMemo(() => {
    const m = new Map<string, FileRow[]>()
    for (const f of files) { const d = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ""; m.set(d, [...(m.get(d) ?? []), f]) }
    return [...m.entries()].sort((a, b) => (a[0] === "" ? -1 : b[0] === "" ? 1 : a[0].localeCompare(b[0])))
  }, [files])

  return (
    <section className="grid gap-2 md:grid-cols-[16rem_1fr]">
      <div className="grid content-start gap-1 rounded-lg border p-2">
        <div className="flex items-center justify-between px-1 pb-1 text-xs text-muted-foreground"><span>{files.length} file{files.length === 1 ? "" : "s"}</span>{<button onClick={create} className="flex items-center gap-1 hover:text-foreground"><FilePlus className="size-3.5" />New</button>}</div>
        {groups.map(([d, list]) => (
          <div key={d || "/"} className="grid gap-0.5">
            {d && <p className="px-1 pt-1 text-[11px] font-medium text-muted-foreground">{d}/</p>}
            {list.map((f) => (
              <button key={f.path} onClick={() => pick(f)} className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs ${open === f.path ? "bg-accent" : "hover:bg-accent/50"} ${f.editable ? "" : "opacity-60"}`}>
                <FileText className="size-3.5 shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate">{f.path.slice(d ? d.length + 1 : 0)}</span><span className="text-[10px] text-muted-foreground">{kb(f.size)}</span>
              </button>
            ))}
          </div>
        ))}
        {!files.length && <p className="p-2 text-xs text-muted-foreground">No files.</p>}
      </div>
      <div className="grid content-start gap-2">
        {open ? (
          <>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{open}{dirty && <span className="ml-1 text-amber-600">●</span>}</span>
              {<Button variant="ghost" size="icon-sm" aria-label="Rename" title="Rename" onClick={rename}><Pencil /></Button>}
              {<Button variant="ghost" size="icon-sm" aria-label="Delete" title="Delete" onClick={del}><Trash2 /></Button>}
              {<Button size="sm" disabled={!dirty || busy} onClick={save}><Save />Save</Button>}
            </div>
            <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); if (dirty) save() } }} spellCheck={false} className="h-[calc(100vh-19rem)] min-h-80 w-full resize-none rounded-md border bg-background p-2 font-mono text-xs" />
            <p className="text-xs text-muted-foreground">The whole site folder is checked when you save. If the change would break it, the old file is kept and you see why.</p>
          </>
        ) : <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">Choose a file to read or edit it.</p>}
      </div>
    </section>
  )
}

function Tests({ x, results, testing, prog, onRun, onFiles }: { x: SitePack; results?: PackTestResult[]; testing: boolean; prog: string; onRun: () => void; onFiles: () => void }) {
  const pass = results?.filter((t) => t.pass).length ?? 0
  return (
    <section className="grid gap-3 text-sm">
      <p className="text-xs text-muted-foreground">Each test in <code>tests/*.yml</code> opens a page in a normal tab, gives Sqiril Copilot a goal, then checks what happened. Steps that post, send, buy or delete are never run. <button className="underline" onClick={onFiles}>Open the files</button> to add or change tests.</p>
      <div><Button size="sm" disabled={testing} onClick={onRun}><Play />{testing ? `Testing ${prog || "…"}` : results ? "Run again" : "Run tests"}</Button></div>
      {testing && <p className="text-xs text-muted-foreground">Running in a separate tab. You can watch it there, and stop it from the chat. Results appear here.</p>}
      {results && !testing && <p className={`text-sm font-medium ${pass === results.length ? "text-emerald-600" : "text-destructive"}`}>{pass} of {results.length} passed</p>}
      {results?.map((t) => (
        <div key={t.name} className="grid gap-1 rounded-lg border p-3 text-xs">
          <p className={`text-sm ${t.pass ? "text-emerald-600" : "text-destructive"}`}>{t.pass ? "✓" : "✗"} {t.name}{t.guides.length > 0 && <span className="text-muted-foreground"> · read {t.guides.join(", ")}</span>}</p>
          {t.checks.map((c) => <p key={c.label} className={c.ok ? "pl-4 text-muted-foreground" : "pl-4 text-destructive"}>{c.ok ? "ok" : "failed"}: {c.label}</p>)}
          {t.answer && <p className="pl-4 whitespace-pre-wrap text-muted-foreground">Answer: {t.answer.slice(0, 400)}</p>}
        </div>
      ))}
      {!results && !testing && x.ok && <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">No results yet.</p>}
    </section>
  )
}
