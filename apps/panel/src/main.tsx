import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import App from "./App.tsx"
import { AppWindow } from "@/components/app-window.tsx"
import { ThemeProvider } from "@/components/theme-provider.tsx"

// Desktop app only: native notifications for approvals (a separate chunk, never loaded in a browser)
// (the main window only: an app's own window would show every notification a second time)
const isAppWindow = location.pathname.startsWith("/app/") || location.pathname.startsWith("/open/")
if ("__TAURI_INTERNALS__" in window && !isAppWindow) import("./lib/desktop").then((d) => d.watchApprovals())

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      {isAppWindow ? <AppWindow /> : <App />}
    </ThemeProvider>
  </StrictMode>
)
