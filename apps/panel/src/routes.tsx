import { lazy } from "react"
import { BrowserRouter, Navigate, Route, Routes } from "react-router"

import PanelLayout from "@/layouts/panel-layout"
import OverviewPage from "@/pages/overview"

// Every page of the control panel is a route, and each is its own chunk loaded when it is first opened (the overview, the landing page, stays in the main bundle).
const page = <T extends React.ComponentType<any>>(load: () => Promise<{ default: T }>) => lazy(load)
const Brain = page(() => import("@/pages/brain"))
const Memory = page(() => import("@/pages/memory"))
const Packs = page(() => import("@/pages/packs"))
const Connectors = page(() => import("@/pages/connectors"))
const WebTesting = page(() => import("@/pages/web-testing"))
const Files = page(() => import("@/pages/files"))
const Health = page(() => import("@/pages/health"))
const McpServers = page(() => import("@/pages/mcp-servers"))
const Reminders = page(() => import("@/pages/reminders"))
const Apps = page(() => import("@/pages/apps"))
const AppDetail = page(() => import("@/pages/app-detail"))
const AppScreen = page(() => import("@/pages/app-screen"))
const Models = page(() => import("@/pages/models"))
const CodingAgents = page(() => import("@/pages/coding-agents"))
const Settings = page(() => import("@/pages/settings"))
const Usage = page(() => import("@/pages/usage"))
const Updates = page(() => import("@/pages/updates"))
const Setup = page(() => import("@/pages/setup"))

export function PanelRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="setup" element={<Setup />} />
        <Route element={<PanelLayout />}>
          <Route index element={<OverviewPage />} />
          <Route path="brain" element={<Brain />} />
          <Route path="memory" element={<Memory />} />
          <Route path="packs/*" element={<Packs />} />
          <Route path="files/*" element={<Files />} />
          <Route path="connectors" element={<Connectors />} />
          <Route path="webtest" element={<WebTesting />} />
          <Route path="apps" element={<Apps />} />
          <Route path="apps/:id" element={<AppDetail />} />
          <Route path="apps/:id/screen" element={<AppScreen />} />
          <Route path="mcpservers" element={<McpServers />} />
          <Route path="health" element={<Health />} />
          <Route path="activity" element={<Navigate to="/health?tab=activity" replace />} />
          <Route path="reminders" element={<Reminders />} />
          <Route path="ai" element={<Models />} />
          <Route path="mcp" element={<CodingAgents />} />
          <Route path="settings" element={<Settings />} />
          <Route path="usage" element={<Usage />} />
          <Route path="updates" element={<Updates />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
