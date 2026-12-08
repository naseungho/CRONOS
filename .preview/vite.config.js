// PREVIEW ONLY — serves .preview on its own port; the running CRONOS (port 5173) is untouched
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({ plugins: [react()], server: { port: 5180, strictPort: true } })
