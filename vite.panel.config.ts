import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// The chat in Chrome's side panel: window/sidepanel.html -> extension/panel/ (loaded by the extension itself).
export default defineConfig({
  root: "window",
  base: "./",
  resolve: { alias: { "@": resolve("window/src") } },
  plugins: [react(), tailwindcss()],
  build: { outDir: resolve("extension/panel"), emptyOutDir: true, rollupOptions: { input: resolve("window/sidepanel.html") } },
})
