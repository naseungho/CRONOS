import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// `npm run dev` (browser only) stays off Vite's default 5173, which other projects use.
// The desktop app (electron/main.js) runs its own server on 47153.
export default defineConfig({ plugins: [react()], server: { port: 47160 } })
