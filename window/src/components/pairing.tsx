import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Logo } from "@/components/logo"

declare const chrome: any

// Shown in the side panel until the extension has a token and the core answers.
export function Pairing({ hasToken, problem }: { hasToken: boolean; problem: string }) {
  const [token, setToken] = useState("")
  return (
    <div className="flex h-screen flex-col justify-center gap-4 p-5">
      <div className="flex items-center gap-2"><Logo className="size-6" /><span className="text-sm font-medium">Sqiril Copilot</span></div>
      <p className="text-xs text-muted-foreground">
        {!hasToken
          ? "Pair Chrome with your local Sqiril app. Open the control panel at http://127.0.0.1:17871/ and copy the pairing token."
          : problem || "Looking for the Sqiril app. Is it running? Start it with npm start."}
      </p>
      <div className="grid gap-1.5">
        <Label htmlFor="tok">Pairing token</Label>
        <Input id="tok" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} className="font-mono" />
      </div>
      <Button disabled={!token.trim()} onClick={() => chrome.storage.local.set({ token: token.trim() })}>Pair</Button>
    </div>
  )
}
