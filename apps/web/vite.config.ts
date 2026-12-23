import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  envDir: fileURLToPath(new URL('../../', import.meta.url)),
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: { manifest: true },
  server: { host: 'localhost', port: 5174, strictPort: true },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.tsx'],
    coverage: { include: ['src/**/*.{ts,tsx}'] },
  },
})
