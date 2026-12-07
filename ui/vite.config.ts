import fs from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// Fontes do Excalidraw servidas pelo studio (EXCALIDRAW_ASSET_PATH = /excalidraw/), para a Lousa funcionar sem internet.
const FONTS = path.resolve(import.meta.dirname, 'node_modules/@excalidraw/excalidraw/dist/prod/fonts')
function excalidrawFonts(): Plugin {
  let outDir = ''
  return {
    name: 'excalidraw-fonts',
    configResolved: (c) => void (outDir = path.resolve(c.root, c.build.outDir)),
    configureServer(server) {
      server.middlewares.use('/excalidraw/fonts', (req, res, next) => {
        const file = path.join(FONTS, decodeURIComponent((req.url ?? '').split('?')[0]))
        if (!file.startsWith(FONTS) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return next()
        res.setHeader('content-type', 'font/woff2')
        fs.createReadStream(file).pipe(res)
      })
    },
    closeBundle: () => fs.cpSync(FONTS, path.join(outDir, 'excalidraw/fonts'), { recursive: true }),
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), excalidrawFonts()],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') },
  },
  server: {
    proxy: {
      '/api': 'http://localhost:4700',
      '/ws': { target: 'ws://localhost:4700', ws: true },
    },
  },
})
