import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// The window UI: window/ -> window/dist, which the core serves at http://127.0.0.1:17871/
export default defineConfig({
  root: "window",
  base: "./",
  resolve: { alias: { "@": resolve("window/src") } },
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true },
})
