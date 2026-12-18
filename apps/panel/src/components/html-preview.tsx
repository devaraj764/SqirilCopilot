import { Code2, Download, Eye, Maximize2, Minimize2, Zap } from "lucide-react"
import { useEffect, useState } from "react"

import { core } from "@/lib/core"

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

// A web page drawn from its HTML, in a sandboxed frame. The frame has an opaque origin (no allow-same-origin), so the page cannot
// reach Sqiril, its storage or the core; it cannot open windows, submit forms or move the panel. Scripts are off until the person
// turns them on for this page. Files the page links to by a relative address (its CSS, pictures) are not loaded: only the HTML is here.

/** Whether some text is a whole web page (or a large piece of one) rather than a short HTML snippet in an answer. */
export const looksLikePage = (s: string) => /^\s*(<!doctype html|<html[\s>])/i.test(s) || (/<(body|head|style|div|section|main)[\s>]/i.test(s) && s.length > 200)

export function HtmlFrame({ html, title, className, scripts }: { html: string; title: string; className?: string; scripts: boolean }) {
  return (
    <iframe title={title} srcDoc={html} sandbox={scripts ? "allow-scripts" : ""} referrerPolicy="no-referrer"
      className={cn("w-full border-0 bg-white", className)} />
  )
}

/** The scripts switch: off by default, and says what turning it on means. */
export function ScriptsToggle({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={() => set(!on)} title={on ? "Scripts on: the page's JavaScript runs, still cut off from Sqiril" : "Scripts are off. Turn them on to see interactive parts (the page stays cut off from Sqiril)."}
      className={cn("inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium", on ? "bg-amber-500/15 text-amber-700 dark:text-amber-400" : "text-muted-foreground hover:text-foreground")}>
      <Zap className="size-3" />{on ? "Scripts on" : "Scripts off"}
    </button>
  )
}

// A code block's language → the file types it can be downloaded as: its own first, then plain text.
const EXT: Record<string, [string, string]> = {
  html: ["html", "Web page"], htm: ["html", "Web page"], xhtml: ["html", "Web page"], svg: ["svg", "SVG picture"], xml: ["xml", "XML"], css: ["css", "Stylesheet"],
  js: ["js", "JavaScript"], javascript: ["js", "JavaScript"], jsx: ["jsx", "JavaScript (JSX)"], ts: ["ts", "TypeScript"], typescript: ["ts", "TypeScript"], tsx: ["tsx", "TypeScript (TSX)"],
  py: ["py", "Python"], python: ["py", "Python"], json: ["json", "JSON"], yaml: ["yaml", "YAML"], yml: ["yaml", "YAML"], toml: ["toml", "TOML"], sql: ["sql", "SQL"],
  sh: ["sh", "Shell script"], bash: ["sh", "Shell script"], zsh: ["sh", "Shell script"], md: ["md", "Markdown"], markdown: ["md", "Markdown"], csv: ["csv", "CSV table"],
  go: ["go", "Go"], rust: ["rs", "Rust"], rs: ["rs", "Rust"], java: ["java", "Java"], c: ["c", "C"], cpp: ["cpp", "C++"], cs: ["cs", "C#"], php: ["php", "PHP"], rb: ["rb", "Ruby"], ruby: ["rb", "Ruby"],
}
/** The language a code block names (```html → "html"), or "" when it names none. */
export const langOf = (cls: string) => (/language-([\w+#-]+)/.exec(cls)?.[1] ?? "").toLowerCase()

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), a = document.createElement("a")
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000)
}
const save = (text: string, name: string, type: string) => saveBlob(new Blob([text], { type: `${type};charset=utf-8` }), name)

/** Print the page as it looks, so the system's print dialog can save it as a PDF. Its own scripts are left out; it stays in a sandbox. */
function printPage(html: string) {
  const clean = new DOMParser().parseFromString(html, "text/html")
  clean.querySelectorAll("script, iframe, object, embed").forEach((n) => n.remove())
  const doc = `<!doctype html>${clean.documentElement.outerHTML.replace(/<\/body>/i, "")}<script>addEventListener("load",()=>setTimeout(()=>print(),150))<\/script></body>`
  const f = document.createElement("iframe")
  f.setAttribute("sandbox", "allow-modals allow-scripts")
  f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden"
  f.srcdoc = doc
  document.body.appendChild(f)
  setTimeout(() => f.remove(), 120000)
}

type Option = { ext: string; label: string; note?: string; run: () => Promise<string | void> | string | void }

/** "Download as": the code as a file of its own type; a web page or Markdown also as Word or PDF; anything as plain text. */
export function DownloadAs({ code, lang, className }: { code: string; lang: string; className?: string }) {
  const [busy, setBusy] = useState("")
  const [err, setErr] = useState("")
  const own = EXT[lang] ?? (looksLikePage(code) ? EXT.html : undefined)
  const html = own?.[0] === "html", mdown = own?.[0] === "md"
  const base = html ? (/<title>([^<]{1,60})<\/title>/i.exec(code)?.[1].trim().replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "-").toLowerCase() || "page") : mdown ? "document" : "code"
  // Word and PDF are made by the core from the page's content (headings, text, lists, tables), so they can be edited.
  const convert = (to: "docx" | "pdf") => async () => {
    const r = await core.rpc("files:convertText", [`${base}.${html ? "html" : "md"}`, code, to], true) as { ok: boolean; error?: string; filename?: string; data?: string }
    if (!r.ok || !r.data) return r.error || "Could not convert it."
    saveBlob(new Blob([Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0))], { type: to === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), r.filename || `${base}.${to}`)
  }
  const opts: Option[] = []
  if (own) opts.push({ ext: own[0], label: own[1], run: () => save(code, `${base}.${own[0]}`, html ? "text/html" : own[0] === "svg" ? "image/svg+xml" : own[0] === "json" ? "application/json" : "text/plain") })
  if (html || mdown) {
    opts.push({ ext: "docx", label: "Word document", note: "the text, headings, lists and tables, ready to edit", run: convert("docx") })
    opts.push({ ext: "pdf", label: "PDF", note: "the text, headings, lists and tables", run: convert("pdf") })
  }
  if (html) opts.push({ ext: "pdf", label: "PDF, as it looks", note: "opens Print: choose Save as PDF", run: () => printPage(code) })
  if (own?.[0] === "svg") opts.push({ ext: "html", label: "Web page", run: () => save(`<!doctype html>\n<meta charset="utf-8">\n${code}\n`, `${base}.html`, "text/html") })
  opts.push({ ext: "txt", label: "Plain text", run: () => save(code, `${base}.txt`, "text/plain") })
  const pick = async (o: Option) => {
    setErr(""); setBusy(o.label)
    try { const e = await o.run(); if (e) setErr(e) } catch { setErr("Could not make the file.") } finally { setBusy("") }
  }
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      {err && <span role="alert" className="max-w-48 truncate text-[11px] text-destructive" title={err}>{err}</span>}
      <DropdownMenu>
        <DropdownMenuTrigger render={<button type="button" aria-label="Download as" title="Download as a file" disabled={!!busy} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-60" />}>
          <Download className="size-3" />{busy ? "Making…" : "Download as"}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          {opts.map((o) => (
            <DropdownMenuItem key={o.label} onClick={() => void pick(o)} className="items-start">
              <span className="grid"><span>{o.label}</span>{o.note && <span className="text-[11px] text-muted-foreground">{o.note}</span>}</span>
              <span className="ml-auto pl-4 text-xs text-muted-foreground">.{o.ext}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}

/** Any other code block in the chat: the code, with "Download as" in its corner. */
export function CodeBlock({ code, lang, children }: { code: string; lang: string; children: React.ReactNode }) {
  return (
    <div className="group/code relative">
      {children}
      <DownloadAs code={code} lang={lang} className="absolute top-1.5 right-1.5 bg-muted/90 opacity-0 transition-opacity group-hover/code:opacity-100 focus-visible:opacity-100 data-[popup-open]:opacity-100" />
    </div>
  )
}

/** An HTML code block in the chat: the page itself by default, with a switch to the code. */
export function HtmlBlock({ code, lang = "html", children }: { code: string; lang?: string; children: React.ReactNode }) {
  const [view, setView] = useState(true)
  const [tall, setTall] = useState(false)
  const [scripts, setScripts] = useState(false)
  // While the answer is still arriving the code changes with every few words: redraw the page only once it has been still a moment.
  const [shown, setShown] = useState(code)
  useEffect(() => { const t = setTimeout(() => setShown(code), 500); return () => clearTimeout(t) }, [code])
  const tab = (on: boolean, label: string, Icon: typeof Eye) => (
    <button type="button" role="tab" aria-selected={view === on} onClick={() => setView(on)}
      className={cn("inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium", view === on ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}><Icon className="size-3" />{label}</button>
  )
  return (
    <div className="my-2 overflow-hidden rounded-lg border bg-card">
      <div className="flex items-center gap-1 border-b bg-muted/50 px-1.5 py-1 text-xs">
        <div className="flex rounded-lg bg-muted p-0.5" role="tablist" aria-label="Show">{tab(true, "Preview", Eye)}{tab(false, "Code", Code2)}</div>
        <span className="flex-1" />
        <DownloadAs code={code} lang={lang} />
        {view && <ScriptsToggle on={scripts} set={setScripts} />}
        {view && <button type="button" onClick={() => setTall((t) => !t)} aria-label={tall ? "Make the preview smaller" : "Make the preview taller"} className="rounded-md p-1 text-muted-foreground hover:text-foreground">{tall ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}</button>}
      </div>
      {view ? <HtmlFrame key={String(scripts)} html={shown} title="Preview of the HTML" scripts={scripts} className={tall ? "h-[36rem]" : "h-72"} /> : <div className="[&_pre]:my-0 [&_pre]:rounded-none">{children}</div>}
    </div>
  )
}
