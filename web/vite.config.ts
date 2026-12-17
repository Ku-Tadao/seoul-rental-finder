import { readFile, readFileSync } from "node:fs"
import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

// Dev only: fill the page with the listings from ../_site (made by `node preview.js`), so `npm run dev` shows real data.
const devData = (): Plugin => ({
  name: "dev-data",
  apply: "serve",
  transformIndexHtml(html) {
    try {
      const line = readFileSync("../_site/index.html", "utf8").split("\n").find((l) => l.includes('<script id="data"'))
      return line ? html.replace(/.*__DATA__.*/, () => line) : html
    } catch {
      return html // no _site yet: the page shows with no listings
    }
  },
  configureServer(s) {
    s.middlewares.use("/data", (req, res, next) => readFile("../_site/data" + req.url!.split("?")[0], (e, b) => (e ? next() : res.end(b))))
  },
})

// https://vite.dev/config/
export default defineConfig({
  base: "./", // relative, so the page works under a GitHub Pages project path and at short/
  build: { chunkSizeWarningLimit: 800 }, // React and Base UI are most of it; the inlined listings are far bigger anyway
  plugins: [react(), tailwindcss(), devData()],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
})
