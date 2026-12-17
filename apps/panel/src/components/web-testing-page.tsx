import { AlertTriangle, BookOpen, Check, ChevronDown, Copy, FlaskConical, FolderOpen, Plus, RefreshCw, Trash2, X } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { PageShell } from "@/components/page-shell"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { core } from "@/lib/core"
import { cn } from "@/lib/utils"

type TestRow = { name: string; file: string; title: string; start: string; device: string; steps: number; checks: number; flows: string[]; error: string }
type Project = {
  path: string; name: string; via: "agent" | "manual" | "pack"; added: number; seen: number; exists: boolean; hasSqiril: boolean
  site: { id: string; name: string; matches: string[]; description: string } | null; guide: string
  flows: { name: string; description: string; inputs: string[] }[]; tests: TestRow[]; screens: number; published: string
  ok: boolean; errors: string[]; warnings: string[]; command: string; modified: number
}
type Connect = { enabled: boolean; url: string; token: string }

const rpc = <T,>(ch: string, ...a: unknown[]) => core.rpc(ch, a, true) as Promise<T>
const ago = (t: number) => { if (!t) return "never"; const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago` }
const VIA = { agent: "A coding agent works here", manual: "Added by you", pack: "A site pack was built from it" }

function Copyable({ text, label = "Copy", shown }: { text: string; label?: string; shown?: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="flex items-start gap-2 rounded-lg bg-muted p-2.5">
      <pre className="min-w-0 flex-1 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">{shown ?? text}</pre>
      <Button variant="ghost" size="sm" onClick={() => { void navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500) }}>
        {done ? <Check /> : <Copy />}{done ? "Copied" : label}
      </Button>
    </div>
  )
}

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}{count != null && <span className="ml-1.5 font-normal">{count}</span>}</h3>
      {children}
    </div>
  )
}

function ProjectCard({ p, connect, open, toggle, onRemove }: { p: Project; connect: Connect | null; open: boolean; toggle: () => void; onRemove: () => void }) {
  const bad = !p.exists || !p.ok
  const steps = p.tests.reduce((n, t) => n + t.steps, 0)
  const claude = connect?.enabled ? `claude mcp add --transport http sqiril ${connect.url} --header "Authorization: Bearer ${connect.token}" --header "X-Sqiril-Project: ${encodeURIComponent(p.path)}"` : ""
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40">
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", bad ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary")}>{bad ? <AlertTriangle className="size-4" /> : <FolderOpen className="size-4" />}</span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex items-center gap-2"><b className="truncate text-sm">{p.site?.name || p.name}</b>{p.site?.matches[0] && <span className="truncate text-xs text-muted-foreground">{p.site.matches[0]}</span>}</span>
          <span className="truncate font-mono text-xs text-muted-foreground" title={p.path}>{p.path}</span>
        </span>
        <span className="hidden shrink-0 items-center gap-1.5 sm:flex">
          {!p.exists ? <Badge variant="destructive">folder gone</Badge> : !p.hasSqiril ? <Badge variant="outline">no .sqiril yet</Badge> : <>
            <Badge variant="secondary">{p.tests.length} test{p.tests.length === 1 ? "" : "s"}</Badge>
            <Badge variant="secondary">{p.flows.length} flow{p.flows.length === 1 ? "" : "s"}</Badge>
            {!p.ok ? <Badge variant="destructive">{p.errors.length} problem{p.errors.length === 1 ? "" : "s"}</Badge> : p.warnings.length ? <Badge variant="outline">{p.warnings.length} hint{p.warnings.length === 1 ? "" : "s"}</Badge> : <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">checked</Badge>}
          </>}
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <CardContent className="grid gap-5 border-t px-4 py-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>{VIA[p.via]}</span><span>last used {ago(p.seen)}</span>{p.modified > 0 && <span>.sqiril changed {ago(p.modified)}</span>}
            {p.hasSqiril && <span>{steps} steps in all</span>}{p.screens > 0 && <span>{p.screens} saved screenshot{p.screens === 1 ? "" : "s"} for look checks</span>}
            <Button variant="ghost" size="sm" className="ml-auto text-destructive" onClick={onRemove} title="Stop listing this project. Your files are not touched."><Trash2 />Remove from list</Button>
          </div>

          {p.errors.length > 0 && <Section title="Problems to fix">{p.errors.map((e, i) => <p key={i} className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs whitespace-pre-wrap">{e.split("\n")[0]}</p>)}</Section>}
          {p.warnings.length > 0 && <Section title="Hints">{p.warnings.map((e, i) => <p key={i} className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{e}</p>)}</Section>}

          {p.site && (
            <Section title="Site this project is for">
              <div className="grid gap-1 rounded-lg border px-3 py-2 text-xs">
                <span><b>{p.site.name}</b> <span className="text-muted-foreground">· id {p.site.id || "missing"}</span></span>
                {p.site.description && <span className="text-muted-foreground">{p.site.description}</span>}
                <span className="flex flex-wrap gap-1.5">{p.site.matches.map((m) => <code key={m} className="rounded bg-muted px-1.5 py-0.5">{m}</code>)}</span>
              </div>
            </Section>
          )}

          {p.hasSqiril && (
            <Section title="Tests" count={p.tests.length}>
              {p.tests.length === 0 ? <p className="text-xs text-muted-foreground">No tests yet. Ask your coding agent: "write a Sqiril test for the checkout and run it".</p> : (
                <div className="divide-y rounded-lg border">
                  {p.tests.map((t) => (
                    <div key={t.name} className="grid gap-0.5 px-3 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <b className="text-sm">{t.title}</b>
                        {t.device && <Badge variant="outline">{t.device}</Badge>}
                        {t.error ? <Badge variant="destructive">cannot read</Badge> : <span className="text-xs text-muted-foreground">{t.steps} step{t.steps === 1 ? "" : "s"} · {t.checks} check{t.checks === 1 ? "" : "s"}{t.flows.length ? ` · uses flow ${t.flows.join(", ")}` : ""}</span>}
                      </div>
                      <span className="truncate font-mono text-xs text-muted-foreground">{t.file}{t.start ? ` · starts at ${t.start}` : ""}</span>
                      {t.error && <span className="text-xs text-destructive">{t.error}</span>}
                    </div>
                  ))}
                </div>
              )}
            </Section>
          )}

          {p.flows.length > 0 && (
            <Section title="Flows" count={p.flows.length}>
              <div className="divide-y rounded-lg border">
                {p.flows.map((f) => (
                  <div key={f.name} className="grid gap-0.5 px-3 py-2 text-xs">
                    <span className="flex flex-wrap items-center gap-2"><b className="text-sm">{f.name}</b>{f.inputs.map((i) => <code key={i} className="rounded bg-muted px-1.5 py-0.5">{`{${i}}`}</code>)}</span>
                    <span className="text-muted-foreground">{f.description || "No description: the Copilot uses it to know when the flow fits."}</span>
                  </div>
                ))}
              </div>
            </Section>
          )}

          {p.guide && <Section title="GUIDE.md"><pre className="max-h-48 overflow-auto rounded-lg bg-muted p-3 text-xs leading-relaxed whitespace-pre-wrap">{p.guide}</pre></Section>}

          {p.published && <p className="text-xs text-muted-foreground">Published file found: <code>{p.published}</code>. Deploy it with your site.</p>}

          {p.hasSqiril && p.tests.length > 0 && (
            <Section title="Run the tests">
              <Copyable text={p.command} />
              <p className="text-xs text-muted-foreground">Run it in a terminal while Chrome is open with the extension paired. Add a file or folder to run only those, <code>--grep=cart</code> for tests whose name or title contains a word, <code>--failed</code> to re-run what failed last time, <code>--slow</code> to watch it, <code>--report=report.html</code> for a page with screenshots of failures, or <code>--junit=results.xml</code> for CI.</p>
            </Section>
          )}

          <Section title="Connect a coding agent to this project">
            {claude ? <Copyable text={claude} shown={claude.replace(connect!.token, "••••••••")} /> : <p className="text-xs text-muted-foreground">Turn on "Connect agents" in Setup &amp; health first. Then this shows the command that tells your agent which project it works in.</p>}
          </Section>
        </CardContent>
      )}
    </Card>
  )
}

const SENTENCES: [string, string][] = [
  ["Go to https://localhost:5173", "Open an address"],
  ["Click button \"Add to cart\"", "Real mouse click on the thing called that, found by role and name"],
  ["Type \"a@b.com\" into \"Email\" and press Enter", "Fill a field"],
  ["Wait for the text \"Order placed\"", "Wait for what you need, no fixed sleeps"],
  ["Do flow \"login\" with email \"a@b.com\"", "Reuse a flow from .sqiril/flows"],
  ["When POST /api/order returns 500", "Fake a server answer to test the error screen"],
  ["Expect the text \"Cart (1)\"", "Check the page"],
  ["Expect POST /api/order returns 200 once", "Check the request the click sent"],
  ["Expect no console errors", "Also: no failed requests, no accessibility errors"],
  ["Expect the page to look like \"home\"", "Compare with a saved screenshot"],
]

function Guide() {
  const step = (n: number, title: string, body: React.ReactNode) => (
    <li className="grid grid-cols-[1.75rem_1fr] gap-3">
      <span className="grid size-7 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{n}</span>
      <div className="grid gap-1.5"><b className="text-sm">{title}</b><div className="grid gap-1.5 text-sm text-muted-foreground">{body}</div></div>
    </li>
  )
  return (
    <div className="grid gap-6">
      <Card><CardContent className="grid gap-3">
        <h2 className="text-base font-semibold">What this is for</h2>
        <p className="text-sm text-muted-foreground">A testing kit for people who build websites. Your coding agent (Claude Code, Codex, OpenCode and others) drives the real Chrome you already have, through Sqiril, and writes tests as plain sentences in your project. Sqiril then replays them with no AI, so a run is fast, free and repeatable.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            ["Tests that survive redesigns", "A step names its target like a person would: the button called \"Add to cart\". No CSS paths to break. If a label is reworded the step is reported as healed, with a suggested fix; ambiguous or covered targets fail instead of clicking a guess."],
            ["Real input, no flakiness", "Clicks are real mouse events, and every step waits until its target is shown, enabled and not covered. There are no sleeps to tune."],
            ["Failures you can act on", "A failed step comes with a screenshot, the console errors and the failed requests around it."],
            ["More than clicks", "Check requests the page sent, local storage and cookies, console errors, accessibility errors, and how a page looks on phone, tablet or desktop. Fake a 500 to test your error states."],
            ["Your agent sees the browser", "While building, the agent can read the console and network log of your localhost page and check its own change worked."],
            ["Tests double as site knowledge", "Flows from your tests can be published with your site, so Sqiril users' Copilot knows how your app works. Only when all your tests pass."],
          ].map(([t, d]) => <div key={t} className="rounded-lg border p-3"><b className="text-sm">{t}</b><p className="mt-1 text-xs text-muted-foreground">{d}</p></div>)}
        </div>
      </CardContent></Card>

      <Card><CardContent className="grid gap-4">
        <h2 className="text-base font-semibold">Set it up</h2>
        <ol className="grid gap-4">
          {step(1, "Connect your coding agent", <p>Open <b>Models &amp; agents</b>, press <b>Use Sqiril from your coding agent</b>, turn on connecting agents, and copy the command for your agent. Each project card on this page has the same command with an extra header that tells Sqiril which project the agent works in; that is how a project shows up here by itself.</p>)}
          {step(2, "Ask for a test in plain words", <><p>In your project, tell the agent something like:</p><Copyable text={'Open http://localhost:5173, write a Sqiril test for the checkout flow with test_save, run it with test_run, and fix whatever fails.'} /></>)}
          {step(3, "Look at what it saved", <p>Tests are markdown files in <code>.sqiril/tests</code> next to your code, so you review and commit them like any file. This page lists them, with flows, the guide and any problems.</p>)}
          {step(4, "Run them yourself, or in CI", <><Copyable text="sqiril-copilot test" /><p>From the project folder, with the core running and Chrome open. Exit code is 1 when a test fails. <code>--report=report.html</code> writes a page with every step; <code>--junit=results.xml</code> feeds GitHub, GitLab or Jenkins. By default a reworded label fails (strict); add <code>--lenient</code> to allow healing. <code>--update-screens</code> accepts changed look checks as new baselines.</p></>)}
          {step(5, "Publish what you learned (optional)", <><Copyable text="sqiril-copilot test --publish=public" /><p>If every test passes this writes <code>public/.well-known/sqiril.json</code> (use the folder your site serves). Deploy it, and Sqiril users get your guide and flows on your live site. Development addresses are swapped for your live one and tests are not published.</p><p className="mt-2"><b className="text-foreground">Or just list the tasks.</b> Steps change with every redesign, so you can instead publish <code>/.well-known/sqiril.md</code>: the tasks worth a flow and where your help pages explain them. Each user&apos;s Copilot writes and repairs the steps itself (<code>/flows create</code>). One section per task: <code>## Flow: track-order</code>, a sentence on the goal, then <code>- inputs:</code>, <code>- start:</code>, <code>- docs:</code> (your own https pages), <code>- done:</code> (required: how to tell it worked), <code>- risk:</code> (login, posts, sends, buys, deletes).</p></>)}
        </ol>
      </CardContent></Card>

      <Card><CardContent className="grid gap-3">
        <h2 className="text-base font-semibold">What a test looks like</h2>
        <pre className="overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed">{`# Buy a mug
start: http://localhost:5173/
device: phone

1. Click button "Add to cart"
2. Expect the text "Cart (1)"
3. Expect POST /api/cart returns 200 once
4. Expect no console errors`}</pre>
        <p className="text-xs text-muted-foreground">One numbered step per line, in a fixed set of sentences. A line Sqiril cannot read is an error that names the line, so a typo never passes silently. The sentences:</p>
        <div className="divide-y rounded-lg border text-xs">
          {SENTENCES.map(([s, d]) => <div key={s} className="grid gap-0.5 px-3 py-2 sm:grid-cols-[1.2fr_1fr] sm:gap-3"><code className="break-words">{s}</code><span className="text-muted-foreground">{d}</span></div>)}
        </div>
        <h3 className="mt-2 text-sm font-semibold">The .sqiril folder</h3>
        <pre className="overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed">{`.sqiril/
  site.json     id, name and the addresses it is for (localhost and your live site)
  GUIDE.md      how the app works: main pages, the words it uses, pitfalls
  flows/*.md    one task, with {inputs}. Tests reuse it (the Copilot follows GUIDE.md)
  tests/*.md    steps and Expect lines
  tests/__screens__/   saved screenshots for look checks (commit them)`}</pre>
        <p className="text-xs text-muted-foreground">Keep checks (Expect lines) in tests and tasks in flows. When a test grows past a few steps, ask the agent to turn the task into a flow with <code>flow_from_test</code>.</p>
      </CardContent></Card>
    </div>
  )
}

export function WebTestingPage() {
  const [rows, setRows] = useState<Project[]>([])
  const [loaded, setLoaded] = useState(false)
  const [connect, setConnect] = useState<Connect | null>(null)
  const [tab, setTab] = useState<"projects" | "guide">("projects")
  const [openId, setOpenId] = useState("")
  const [adding, setAdding] = useState(false)
  const [path, setPath] = useState("")
  const [err, setErr] = useState("")
  const load = useCallback(() => {
    rpc<Project[]>("web:list").then((r) => { setRows(r); setOpenId((o) => o || (r.length === 1 ? r[0].path : "")) }).catch(() => {}).finally(() => setLoaded(true))
    rpc<Connect>("connect:get").then(setConnect).catch(() => {})
  }, [])
  useEffect(() => { document.title = "Web testing"; load(); return core.push("web:changed", load) }, [load])
  const add = async () => {
    const r = await rpc<{ ok: boolean; error?: string }>("web:add", path.trim())
    if (r.ok) { setAdding(false); setPath(""); setErr(""); load() } else setErr(r.error || "Could not add that folder.")
  }
  const tests = rows.reduce((n, r) => n + r.tests.length, 0)

  return (
    <PageShell wide icon={FlaskConical} title="Web testing" description="A testing kit for web developers: your coding agent writes and runs UI tests in your real Chrome, with no AI needed to replay them."
      actions={<>
        <Button variant="outline" size="sm" onClick={load}><RefreshCw />Refresh</Button>
        <Button size="sm" onClick={() => { setAdding(true); setTab("projects") }}><Plus />Add a project</Button>
      </>}>
      <div className="flex gap-1 rounded-lg bg-muted p-1 text-sm self-start" role="tablist">
        {([["projects", `Projects${rows.length ? ` (${rows.length})` : ""}`], ["guide", "Guide"]] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cn("rounded-md px-3 py-1 transition-colors", tab === id ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}>{label}</button>
        ))}
      </div>

      {tab === "guide" ? <Guide /> : (
        <div className="grid gap-3">
          {adding && (
            <Card><CardContent className="grid gap-2">
              <label className="text-sm font-medium" htmlFor="wt-path">Full path of your web project</label>
              <div className="flex gap-2">
                <input id="wt-path" autoFocus value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void add(); if (e.key === "Escape") setAdding(false) }} placeholder="/home/you/code/my-shop" spellCheck={false}
                  className="h-9 min-w-0 flex-1 rounded-md border bg-transparent px-3 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
                <Button onClick={() => void add()} disabled={!path.trim()}>Add</Button>
                <Button variant="ghost" size="icon" onClick={() => { setAdding(false); setErr("") }} aria-label="Cancel"><X /></Button>
              </div>
              {err && <p className="text-xs text-destructive">{err}</p>}
              <p className="text-xs text-muted-foreground">The folder that holds your code (and the <code>.sqiril</code> folder, if it has one). Nothing is copied or changed.</p>
            </CardContent></Card>
          )}
          {loaded && rows.length > 0 && <p className="text-xs text-muted-foreground">{rows.length} project{rows.length === 1 ? "" : "s"} on this computer · {tests} test{tests === 1 ? "" : "s"}. Projects appear when a connected coding agent works in them, when you run <code>sqiril-copilot test</code> in them, or when you add them.</p>}
          {rows.map((p) => <ProjectCard key={p.path} p={p} connect={connect} open={openId === p.path} toggle={() => setOpenId(openId === p.path ? "" : p.path)} onRemove={() => { void rpc("web:remove", p.path).then(load) }} />)}
          {loaded && rows.length === 0 && !adding && (
            <Card><CardContent className="grid place-items-center gap-3 py-12 text-center">
              <span className="grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary"><FlaskConical className="size-6" /></span>
              <div className="grid gap-1"><b>No web projects yet</b><p className="max-w-md text-sm text-muted-foreground">Connect your coding agent and let it write a test, run <code>sqiril-copilot test</code> in a project, or add a project folder yourself.</p></div>
              <div className="flex gap-2"><Button onClick={() => setAdding(true)}><Plus />Add a project</Button><Button variant="outline" onClick={() => setTab("guide")}><BookOpen />Read the guide</Button></div>
            </CardContent></Card>
          )}
        </div>
      )}
    </PageShell>
  )
}
