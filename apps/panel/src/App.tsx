import { PanelRoutes } from "@/routes"

// The control panel: every Sqiril control. Chat is not here; it lives in the extension's side panel. The pages are in src/pages, the menu and banners around them in src/layouts.
export default function App() {
  return <PanelRoutes />
}
