import { useNavigate } from "react-router"

import { Overview } from "@/components/overview"

/** / : the overview. Its cards link to the other pages by name. */
export default function OverviewPage() {
  const go = useNavigate()
  return <Overview go={(p) => go(p === "overview" ? "/" : `/${p}`)} />
}
