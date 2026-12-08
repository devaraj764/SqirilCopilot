import { useId } from "react"

/** The app logo, drawn inline so it follows the theme (the primary colour, light or dark). */
export function Logo({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "")
  return (
    <svg viewBox="0 0 256 256" role="img" aria-label="Sqiril" className={className} style={{ ["--logo-b" as string]: "oklch(0.62 0.21 330)" }}>
      <defs>
        <linearGradient id={`${id}bg`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--primary)" /><stop offset="1" stopColor="oklch(0.62 0.21 330)" /></linearGradient>
        <linearGradient id={`${id}gl`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".28" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
      </defs>
      <rect width="256" height="256" rx="58" fill={`url(#${id}bg)`} />
      <rect width="256" height="128" rx="58" fill={`url(#${id}gl)`} />
      <path d="M130 216 C58 224 30 152 58 106 C80 70 126 60 154 74 C122 78 106 102 112 130 C118 156 150 170 142 216 Z" fill="#fff" />
      <path d="M122 98 C106 112 104 138 124 160" fill="none" stroke="var(--logo-b)" strokeOpacity=".25" strokeWidth="6" strokeLinecap="round" />
      <path d="M210 118 C206 106 198 100 190 98 L196 64 L172 86 C158 88 148 100 146 114 C132 130 124 152 126 178 C128 200 142 214 160 214 L190 214 C196 214 196 206 188 204 C180 202 176 194 178 184 C190 172 196 152 194 136 C202 136 212 130 210 118 Z" fill="#fff" />
      <circle cx="184" cy="110" r="5" fill="var(--logo-b)" />
      <circle cx="207" cy="117" r="4" fill="var(--logo-b)" />
      <path d="M214 30 q3 16 17 19 q-14 3 -17 19 q-3 -16 -17 -19 q14 -3 17 -19 Z" fill="#fff" />
    </svg>
  )
}
