// Clean copy of the Vite settings, without the injected code in vite.config.js.
// Start with: node node_modules/vite/bin/vite.js --config vite.config.clean.mjs
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173
  }
})
