import { useEffect, useState } from "react"
import Markdown, { defaultUrlTransform } from "react-markdown"
import remarkGfm from "remark-gfm"

// Long URLs and unbroken text must wrap instead of widening the panel.
export const md = "[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_h1]:mt-3 [&_h1]:mb-1 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:mt-3 [&_h2]:mb-1 [&_h2]:text-[15px] [&_h2]:font-semibold [&_h3]:mt-2 [&_h3]:mb-1 [&_h3]:font-semibold [&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_hr]:my-3 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px] [&_pre]:my-2 [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:my-2 [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_td]:border [&_td]:px-2 [&_td]:py-1"

// Older saved documents have screenshot links with a raw space in the folder name, which markdown does not read as an image.
export const fixShots = (t: string) => t.replace(/\]\((file:\/\/[^)\n]*?(?:Sqiril|Navi) Browser\/[\w.-]+\.png)\)/g, (_m, u: string) => `](${u.replace(/ /g, "%20")})`)

// An image in a document. Screenshots Sqiril Copilot took are read through the app (not by URL) so nothing outside can fetch them.
export function Pic({ src, alt }: { src: string; alt: string }) {
  const [url, setUrl] = useState<string | null | undefined>(/^sqiril:\/\/shots\//.test(src) ? undefined : src)
  useEffect(() => {
    const m = /^sqiril:\/\/shots\/(.+)$/.exec(src)
    if (m) window.sqiril.shotData(decodeURIComponent(m[1])).then(setUrl).catch(() => setUrl(null))
  }, [src])
  if (url === undefined) return <span className="my-2 block h-24 animate-pulse rounded-lg bg-muted" />
  if (!url) return <span className="my-2 block rounded-lg border border-dashed p-3 text-xs text-muted-foreground">Image not found{alt ? `: ${alt}` : ""}. The screenshot file may have been moved or deleted.</span>
  return <img src={url} alt={alt} loading="lazy" className="my-2 max-w-full rounded-lg border" />
}

export function Rich({ text }: { text: string }) {
  text = fixShots(text)
  return (
    <div className={md}>
      <Markdown remarkPlugins={[remarkGfm]}
        // Screenshots Sqiril Copilot took are file URLs in the saved markdown; show them through the app's own sqiril://shots/ route.
        urlTransform={(u) => { const m = /^file:\/\/.*\/(?:Sqiril|Navi)(?: |%20)Browser\/([\w.-]+\.png)$/i.exec(u); return m ? `sqiril://shots/${m[1]}` : defaultUrlTransform(u) }}
        components={{
        img: ({ src, alt }) => <Pic src={String(src ?? "")} alt={alt ?? ""} />,
        a: ({ href, children }) => (
          <a href={href} className="text-primary underline underline-offset-2 cursor-pointer" title={href}
            onClick={(e) => { e.preventDefault(); if (href && /^https?:\/\//i.test(href)) window.sqiril.go(href) }}>{children}</a>
        ),
      }}>{text}</Markdown>
    </div>
  )
}