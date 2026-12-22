import { useNavigate, useParams } from "react-router"

import { AppScreen } from "@/components/app-screen"
import { useApps } from "@/components/apps/use-apps"

/** /apps/<id>/screen: an app's own screen, shown in the panel (the fallback when the app cannot open in a window of its own). */
export default function AppScreenPage() {
  const { id = "" } = useParams()
  const go = useNavigate()
  const { installed } = useApps()
  const name = installed.find((i) => i.key === id)?.name ?? id
  return <AppScreen id={id} name={name} back={() => go(`/apps/${encodeURIComponent(id)}`)} />
}
