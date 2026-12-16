import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// The window UI: apps/panel/ -> apps/panel/dist, which the core serves at http://127.0.0.1:17871/
export default defineConfig({
  root: "apps/panel",
  base: "/",
  resolve: { alias: { "@": resolve("apps/panel/src") } },
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true },
})
