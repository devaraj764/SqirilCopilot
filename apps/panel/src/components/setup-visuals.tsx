// Pictures for the "Add the extension to Chrome" step: drawn illustrations of Chrome's extensions page and of the folder picker on each
// system. They are drawings, not screenshots (Chrome looks slightly different between versions), so each says so. Colours are fixed so
// they read the same in light and dark mode: a picture of someone else's window, not part of this app.
import { cn } from "@/lib/utils"

export type OS = "windows" | "mac" | "linux"
export const guessOS = (): OS => (/Win/i.test(navigator.platform) ? "windows" : /Mac/i.test(navigator.platform) ? "mac" : "linux")
const ACCENT = "#fc6a2d" // the app's orange, for the "look here" marks
const BLUE = "#1a73e8" // Chrome's own blue, for the controls it draws
const F = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"

function Frame({ children, caption, className }: { children: React.ReactNode; caption: string; className?: string }) {
  return (
    <figure className={cn("grid gap-1", className)}>
      <div className="overflow-hidden rounded-xl border bg-muted/40 p-2">{children}</div>
      <figcaption className="text-[11px] text-muted-foreground">{caption}</figcaption>
    </figure>
  )
}

/** A numbered orange ring around the thing to look at. */
function Mark({ x, y, w, h, n, label, labelX, labelY, anchor = "start" }: { x: number; y: number; w: number; h: number; n: number; label: string; labelX: number; labelY: number; anchor?: "start" | "end" }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={h / 2 > 14 ? 10 : h / 2} fill="none" stroke={ACCENT} strokeWidth="3" className="animate-pulse" />
      <circle cx={labelX + (anchor === "start" ? -14 : 14)} cy={labelY - 4} r="10" fill={ACCENT} />
      <text x={labelX + (anchor === "start" ? -14 : 14)} y={labelY} textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff" fontFamily={F}>{n}</text>
      <text x={labelX} y={labelY} textAnchor={anchor} fontSize="12.5" fontWeight="600" fill={ACCENT} fontFamily={F}>{label}</text>
    </g>
  )
}

/** Chrome's extensions page. focus "toggle": Developer mode is off and the first thing to do is switch it on. focus "load": it is on, press Load unpacked. */
export function ExtensionsPageArt({ focus }: { focus: "toggle" | "load" }) {
  const on = focus === "load"
  return (
    <Frame caption="Drawing of Chrome's extensions page (yours may look a little different).">
      <svg viewBox="0 0 560 232" role="img" aria-label={focus === "toggle" ? "Chrome's extensions page with the Developer mode switch at the top right marked" : "Chrome's extensions page with the Load unpacked button marked"} className="h-auto w-full">
        <rect x="1" y="1" width="558" height="230" rx="10" fill="#fff" stroke="#d4d4d8" />
        <path d="M1 11a10 10 0 0 1 10-10h538a10 10 0 0 1 10 10v20H1z" fill="#dee1e6" />
        <rect x="14" y="8" width="132" height="24" rx="8" fill="#fff" />
        <text x="30" y="24" fontSize="11.5" fill="#3c4043" fontFamily={F}>Extensions</text>
        <rect x="1" y="31" width="558" height="34" fill="#fff" />
        <rect x="64" y="38" width="300" height="20" rx="10" fill="#f1f3f4" />
        <text x="80" y="52" fontSize="11.5" fill="#3c4043" fontFamily={F}>chrome://extensions</text>
        <text x="14" y="56" fontSize="14" fill="#5f6368" fontFamily={F}>←  →  ⟳</text>
        <rect x="1" y="65" width="558" height="40" fill="#fff" stroke="#e8eaed" />
        <text x="16" y="91" fontSize="17" fontWeight="500" fill="#202124" fontFamily={F}>Extensions</text>
        <rect x="180" y="73" width="170" height="24" rx="12" fill="#f1f3f4" />
        <text x="198" y="89" fontSize="11.5" fill="#80868b" fontFamily={F}>Search extensions</text>
        <text x="504" y="89" textAnchor="end" fontSize="12" fill="#3c4043" fontFamily={F}>Developer mode</text>
        <rect x="514" y="76" width="32" height="18" rx="9" fill={on ? BLUE : "#9aa0a6"} />
        <circle cx={on ? 537 : 523} cy="85" r="7" fill="#fff" />
        {on && (
          <g>
            <rect x="1" y="105" width="558" height="40" fill="#e8f0fe" />
            {[["Load unpacked", 16, 116], ["Pack extension", 130, 118], ["Update", 252, 70]].map(([t, x, w]) => (
              <g key={t as string}><rect x={x as number} y="113" width={w as number} height="24" rx="12" fill="#fff" stroke="#dadce0" /><text x={(x as number) + (w as number) / 2} y="129" textAnchor="middle" fontSize="11.5" fill={BLUE} fontFamily={F}>{t}</text></g>
            ))}
          </g>
        )}
        <rect x="16" y="162" width="168" height="54" rx="8" fill="#fff" stroke="#e8eaed" />
        <rect x="196" y="162" width="168" height="54" rx="8" fill="#fff" stroke="#e8eaed" />
        <rect x="376" y="162" width="168" height="54" rx="8" fill="#fff" stroke="#e8eaed" />
        {focus === "toggle"
          ? <Mark x={508} y={72} w={44} h={26} n={1} label="Switch on" labelX={470} labelY={124} anchor="end" />
          : <Mark x={12} y={109} w={124} h={32} n={1} label="Press this" labelX={150} labelY={157} />}
      </svg>
    </Frame>
  )
}

/** Chrome's toolbar: the puzzle-piece button (1) opens a list, and "Manage extensions" (2) in it opens the extensions page. */
export function ToolbarMenuArt() {
  return (
    <Frame caption="Drawing of Chrome's toolbar (yours may look a little different).">
      <svg viewBox="0 0 560 236" className="h-auto w-full" role="img" aria-label="Chrome's toolbar with the puzzle-piece button at the top right marked, and the list it opens with Manage extensions marked">
        <rect x="1" y="1" width="558" height="234" rx="10" fill="#fff" stroke="#d4d4d8" />
        <path d="M1 11a10 10 0 0 1 10-10h538a10 10 0 0 1 10 10v20H1z" fill="#dee1e6" />
        <rect x="14" y="8" width="132" height="24" rx="8" fill="#fff" />
        <text x="30" y="24" fontSize="11.5" fill="#3c4043" fontFamily={F}>New Tab</text>
        <rect x="1" y="31" width="558" height="34" fill="#fff" />
        <text x="14" y="56" fontSize="14" fill="#5f6368" fontFamily={F}>←  →  ⟳</text>
        <rect x="64" y="38" width="330" height="20" rx="10" fill="#f1f3f4" />
        <text x="80" y="52" fontSize="11.5" fill="#80868b" fontFamily={F}>Search Google or type a URL</text>
        <rect x="438" y="35" width="28" height="26" rx="13" fill="#e8eaed" />
        <path d="M446 43h5a2.6 2.6 0 1 1 5.2 0h5v5a2.6 2.6 0 1 1 0 5.2v4.8h-15.2z" fill="#5f6368" transform="translate(-1 -1)" />
        <circle cx="510" cy="48" r="11" fill="#c4c7c5" />
        <text x="540" y="53" textAnchor="middle" fontSize="15" fill="#5f6368" fontFamily={F}>⋮</text>
        <rect x="332" y="70" width="218" height="150" rx="8" fill="#fff" stroke="#dadce0" />
        <text x="346" y="92" fontSize="12.5" fontWeight="600" fill="#202124" fontFamily={F}>Extensions</text>
        <text x="346" y="114" fontSize="11" fill="#80868b" fontFamily={F}>Extensions you add show up here.</text>
        <line x1="332" y1="170" x2="550" y2="170" stroke="#e8eaed" />
        <rect x="336" y="178" width="210" height="32" rx="6" fill="#e8f0fe" />
        <text x="352" y="198" fontSize="12" fill="#202124" fontFamily={F}>⚙  Manage extensions</text>
        <Mark x={436} y={33} w={32} h={30} n={1} label="Click the puzzle piece" labelX={296} labelY={92} anchor="end" />
        <Mark x={334} y={176} w={214} h={36} n={2} label="Then Manage extensions" labelX={296} labelY={198} anchor="end" />
      </svg>
    </Frame>
  )
}

/** The folder picker Chrome shows after Load unpacked, drawn the way each system draws it. */
export function FolderPickerArt({ os }: { os: OS }) {
  const caption = "Drawing of the folder picker (yours may look a little different)."
  if (os === "windows") return (
    <Frame caption={caption}>
      <svg viewBox="0 0 560 190" role="img" aria-label="A Windows folder picker with the folder path typed into the address bar at the top" className="h-auto w-full">
        <rect x="1" y="1" width="558" height="188" rx="6" fill="#fff" stroke="#c4c4c4" />
        <rect x="1" y="1" width="558" height="28" rx="6" fill="#fff" />
        <text x="12" y="20" fontSize="12" fill="#222" fontFamily={F}>Select the extension's root directory.</text>
        <text x="508" y="20" fontSize="13" fill="#222" fontFamily={F}>—   ☐   ✕</text>
        <rect x="12" y="38" width="430" height="24" fill="#fff" stroke="#c4c4c4" />
        <text x="22" y="54" fontSize="11.5" fill="#222" fontFamily={F}>C:\Users\you\.sqiril-copilot\extension</text>
        <rect x="12" y="72" width="130" height="86" fill="#f7f7f7" stroke="#e5e5e5" />
        <text x="22" y="92" fontSize="11" fill="#555" fontFamily={F}>Quick access</text>
        <text x="22" y="110" fontSize="11" fill="#555" fontFamily={F}>This PC</text>
        <rect x="150" y="72" width="398" height="86" fill="#fff" stroke="#e5e5e5" />
        <text x="162" y="92" fontSize="11.5" fill="#222" fontFamily={F}>📁 panel      📁 icons      📄 manifest.json</text>
        <rect x="352" y="162" width="110" height="22" fill="#e1e1e1" stroke="#adadad" /><text x="407" y="177" textAnchor="middle" fontSize="11.5" fill="#222" fontFamily={F}>Select Folder</text>
        <rect x="470" y="162" width="78" height="22" fill="#e1e1e1" stroke="#adadad" /><text x="509" y="177" textAnchor="middle" fontSize="11.5" fill="#222" fontFamily={F}>Cancel</text>
        <Mark x={10} y={36} w={436} h={28} n={1} label="Paste path" labelX={476} labelY={56} />
        <Mark x={350} y={160} w={114} h={26} n={2} label="Then press this" labelX={340} labelY={178} anchor="end" />
      </svg>
    </Frame>
  )
  if (os === "mac") return (
    <Frame caption={caption}>
      <svg viewBox="0 0 560 210" role="img" aria-label="A macOS open dialog with the Go to the folder sheet and the path pasted in" className="h-auto w-full">
        <rect x="1" y="1" width="558" height="208" rx="10" fill="#f5f5f7" stroke="#c9c9cf" />
        <circle cx="20" cy="18" r="6" fill="#ff5f57" /><circle cx="40" cy="18" r="6" fill="#febc2e" /><circle cx="60" cy="18" r="6" fill="#28c840" />
        <text x="280" y="22" textAnchor="middle" fontSize="12" fill="#444" fontFamily={F}>Select the extension's root directory.</text>
        <rect x="60" y="40" width="440" height="112" rx="10" fill="#fff" stroke="#c9c9cf" />
        <text x="76" y="62" fontSize="12" fontWeight="600" fill="#222" fontFamily={F}>Go to the folder:</text>
        <rect x="76" y="72" width="408" height="24" rx="5" fill="#fff" stroke={BLUE} strokeWidth="2" />
        <text x="86" y="88" fontSize="11.5" fill="#222" fontFamily={F}>/Users/you/.sqiril-copilot/extension</text>
        <rect x="320" y="116" width="74" height="24" rx="6" fill="#fff" stroke="#c9c9cf" /><text x="357" y="132" textAnchor="middle" fontSize="12" fill="#222" fontFamily={F}>Cancel</text>
        <rect x="402" y="116" width="74" height="24" rx="6" fill={BLUE} /><text x="439" y="132" textAnchor="middle" fontSize="12" fill="#fff" fontFamily={F}>Go</text>
        <rect x="396" y="170" width="76" height="26" rx="6" fill={BLUE} /><text x="434" y="187" textAnchor="middle" fontSize="12" fill="#fff" fontFamily={F}>Open</text>
        <Mark x={74} y={70} w={412} h={28} n={1} label="⌘ ⇧ G, then paste and press Enter" labelX={76} labelY={168} />
        <Mark x={394} y={168} w={80} h={30} n={2} label="Then Open" labelX={380} labelY={188} anchor="end" />
      </svg>
    </Frame>
  )
  return (
    <Frame caption={caption}>
      <svg viewBox="0 0 560 190" role="img" aria-label="A Linux folder picker with the folder path typed into the location bar" className="h-auto w-full">
        <rect x="1" y="1" width="558" height="188" rx="8" fill="#fafafa" stroke="#c0c0c0" />
        <rect x="1" y="1" width="558" height="30" rx="8" fill="#ebebeb" />
        <text x="280" y="21" textAnchor="middle" fontSize="12" fontWeight="600" fill="#2e3436" fontFamily={F}>Select the extension's root directory.</text>
        <rect x="12" y="40" width="536" height="24" rx="4" fill="#fff" stroke={BLUE} strokeWidth="2" />
        <text x="22" y="56" fontSize="11.5" fill="#2e3436" fontFamily={F}>/home/you/.sqiril-copilot/extension</text>
        <rect x="12" y="74" width="120" height="82" fill="#f3f3f3" stroke="#e0e0e0" /><text x="22" y="94" fontSize="11" fill="#555" fontFamily={F}>Home</text><text x="22" y="112" fontSize="11" fill="#555" fontFamily={F}>Documents</text>
        <rect x="138" y="74" width="410" height="82" fill="#fff" stroke="#e0e0e0" /><text x="150" y="94" fontSize="11.5" fill="#2e3436" fontFamily={F}>📁 panel      📁 icons      📄 manifest.json</text>
        <rect x="378" y="162" width="76" height="22" rx="4" fill="#f4f4f4" stroke="#bbb" /><text x="416" y="177" textAnchor="middle" fontSize="11.5" fill="#2e3436" fontFamily={F}>Cancel</text>
        <rect x="462" y="162" width="86" height="22" rx="4" fill={BLUE} /><text x="505" y="177" textAnchor="middle" fontSize="11.5" fill="#fff" fontFamily={F}>Open</text>
        <Mark x={10} y={38} w={540} h={28} n={1} label="Ctrl L, then paste and press Enter" labelX={24} labelY={176} />
        <Mark x={460} y={160} w={90} h={26} n={2} label="Then Open" labelX={448} labelY={150} anchor="end" />
      </svg>
    </Frame>
  )
}

/** The puzzle-piece menu where you pin the extension. */
export function PinArt() {
  return (
    <Frame caption="Drawing of Chrome's Extensions menu (the puzzle piece).">
      <svg viewBox="0 0 560 150" role="img" aria-label="Chrome's toolbar with the puzzle-piece menu open and the pin button next to Sqiril Copilot marked" className="h-auto w-full">
        <rect x="1" y="1" width="558" height="148" rx="10" fill="#fff" stroke="#d4d4d8" />
        <rect x="1" y="1" width="558" height="34" rx="10" fill="#f1f3f4" />
        <rect x="14" y="7" width="300" height="22" rx="11" fill="#fff" /><text x="30" y="22" fontSize="11.5" fill="#3c4043" fontFamily={F}>web.example.com</text>
        <text x="470" y="23" fontSize="16" fill="#5f6368" fontFamily={F}>🧩</text>
        <rect x="330" y="40" width="222" height="100" rx="10" fill="#fff" stroke="#dadce0" />
        <text x="344" y="60" fontSize="12" fontWeight="600" fill="#202124" fontFamily={F}>Extensions</text>
        <rect x="344" y="72" width="22" height="22" rx="5" fill={ACCENT} /><text x="375" y="88" fontSize="12" fill="#202124" fontFamily={F}>Sqiril Copilot</text>
        <text x="520" y="88" fontSize="14" fill="#5f6368" fontFamily={F}>📌</text>
        <Mark x={508} y={70} w={28} h={26} n={1} label="Pin it" labelX={496} labelY={124} anchor="end" />
      </svg>
    </Frame>
  )
}
