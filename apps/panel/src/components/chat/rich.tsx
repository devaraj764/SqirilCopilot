import { ImageIcon } from "lucide-react"
import { memo, useState } from "react"
import Markdown, { defaultUrlTransform } from "react-markdown"
import remarkGfm from "remark-gfm"

import { CodeBlock, HtmlBlock, langOf, looksLikePage } from "@/components/html-preview"

// Long URLs and unbroken text must wrap instead of widening the panel.
export const md = "[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_h1]:mt-3 [&_h1]:mb-1 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:mt-3 [&_h2]:mb-1 [&_h2]:text-[15px] [&_h2]:font-semibold [&_h3]:mt-2 [&_h3]:mb-1 [&_h3]:font-semibold [&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_hr]:my-3 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px] [&_pre]:my-2 [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:my-2 [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_td]:border [&_td]:px-2 [&_td]:py-1"

// Older saved documents have screenshot links with a raw space in the folder name, which markdown does not read as an image.
export const fixShots = (t: string) => t.replace(/\]\((file:\/\/[^)\n]*?(?:Sqiril|Navi) (?:Browser|Copilot)\/[\w.-]+\.png)\)/g, (_m, u: string) => `](${u.replace(/ /g, "%20")})`)

// An image in a document. Screenshots Sqiril Copilot took are read through the app (not by URL) so nothing outside can fetch them.
export function Pic({ src, alt }: { src: string; alt: string }) {
  const [state, setState] = useState<"idle" | "loading" | "missing">("idle")
  // Nothing is loaded until it is asked for, and the picture opens in a new tab: no dialog over the chat.
  const open = async () => {
    const tab = window.open("", "_blank") // opened now, inside the click, so the browser does not block it
    setState("loading")
    try {
      const m = /^sqiril:\/\/shots\/(.+)$/.exec(src)
      const url = m ? await window.sqiril.shotData(decodeURIComponent(m[1])).catch(() => null) : src
      if (!url) throw new Error("missing")
      // A data address cannot be opened as a page; a blob address made here can.
      const target = url.startsWith("data:") ? URL.createObjectURL(await (await fetch(url)).blob()) : url
      if (tab) tab.location.href = target; else window.open(target, "_blank")
      setState("idle")
    } catch { tab?.close(); setState("missing") }
  }
  return (
    <>
      <button type="button" onClick={open} disabled={state === "loading"} title={alt || "View image"}
        className="my-1 inline-flex max-w-full items-center gap-1.5 rounded-lg border bg-muted/40 px-2.5 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-60">
        <ImageIcon className="size-3.5 shrink-0" /><span className="truncate">{state === "loading" ? "Opening…" : "View image"}{alt && state !== "loading" ? ` · ${alt}` : ""}</span>
      </button>
      {state === "missing" && <span className="block text-xs text-muted-foreground">Image not found. The screenshot file may have been moved or deleted.</span>}
    </>
  )
}

// Defined once: new component functions on every render would make React rebuild every link and image each time (the flicker).
/** The text inside a code block's <code> element. */
const codeText = (node: React.ReactNode): string => {
  if (typeof node === "string") return node
  if (Array.isArray(node)) return node.map(codeText).join("")
  if (node && typeof node === "object" && "props" in node) return codeText((node as { props: { children?: React.ReactNode } }).props.children)
  return ""
}
const parts = {
  // A web page written as an html code block (or plain code that is clearly a page) shows as the page, with a switch to the code.
  pre: ({ children }: { children?: React.ReactNode }) => {
    const c = Array.isArray(children) ? children[0] : children
    const cls = c && typeof c === "object" && "props" in c ? String((c as { props: { className?: string } }).props.className ?? "") : ""
    const code = codeText(children).replace(/\n$/, "")
    if (/language-(html|htm|xhtml)\b/.test(cls) || (!/language-/.test(cls) && looksLikePage(code)) || (/language-(xml|svg)\b/.test(cls) && /^\s*<svg[\s>]/i.test(code))) return <HtmlBlock code={code} lang={langOf(cls) || "html"}><pre>{children}</pre></HtmlBlock>
    return <CodeBlock code={code} lang={langOf(cls)}><pre>{children}</pre></CodeBlock>
  },
  img: ({ src, alt }: { src?: string; alt?: string }) => <Pic src={String(src ?? "")} alt={alt ?? ""} />,
  a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
    <a href={href} className="text-primary underline underline-offset-2 cursor-pointer" title={href}
      onClick={(e) => { e.preventDefault(); if (href && /^https?:\/\//i.test(href)) window.sqiril.go(href) }}>{children}</a>
  ),
}
// Screenshots Sqiril Copilot took are file URLs in the saved markdown; show them through the app's own sqiril://shots/ route.
const urlOf = (u: string) => { const m = /^file:\/\/.*\/(?:Sqiril|Navi)(?: |%20)(?:Browser|Copilot)\/([\w.-]+\.png)$/i.exec(u); return m ? `sqiril://shots/${m[1]}` : defaultUrlTransform(u) }
const plugins = [remarkGfm]

export const Rich = memo(function Rich({ text }: { text: string }) {
  return (
    <div className={md}>
      <Markdown remarkPlugins={plugins} urlTransform={urlOf} components={parts}>{fixShots(text)}</Markdown>
    </div>
  )
})
