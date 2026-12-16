// A pack's icon: the site's own favicon when Sqiril has one, otherwise a coloured letter.
export function PackIcon({ name, icon, size = 44 }: { name: string; icon?: string; size?: number }) {
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
  const box = { width: size, height: size }
  if (icon) return <img src={icon} alt="" style={box} className="shrink-0 rounded-xl border bg-white object-contain p-1.5" />
  return <span style={{ ...box, background: `hsl(${hue} 55% 42%)`, fontSize: size * 0.45 }} className="flex shrink-0 items-center justify-center rounded-xl font-semibold text-white">{(name.trim()[0] ?? "?").toUpperCase()}</span>
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} title={label} onClick={() => onChange(!on)} className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? "bg-emerald-500" : "bg-muted-foreground/40"}`}>
      <span className={`absolute top-0.5 size-4 rounded-full bg-white transition-all ${on ? "left-[18px]" : "left-0.5"}`} />
    </button>
  )
}
