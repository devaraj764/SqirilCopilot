import { useNavigate } from "react-router"

import { Onboarding } from "@/components/onboarding"

/** /setup: the first-run wizard, on its own (no menu). */
export default function SetupPage() {
  const go = useNavigate()
  return <Onboarding onDone={() => go("/")} />
}
