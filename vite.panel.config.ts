import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// The chat in Chrome's side panel: apps/panel/sidepanel.html -> apps/extension/panel/ (loaded by the extension itself).
export default defineConfig({
  root: "apps/panel",
  base: "./",
  resolve: { alias: { "@": resolve("apps/panel/src") } },
  plugins: [react(), tailwindcss()],
  build: { outDir: resolve("apps/extension/panel"), emptyOutDir: true, rollupOptions: { input: resolve("apps/panel/sidepanel.html") } },
})
