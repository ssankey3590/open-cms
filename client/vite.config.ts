import { defineConfig, defaultClientConditions, defaultServerConditions } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Use @opencms/shared's TypeScript source directly (its "source" export condition).
  resolve: {
    conditions: ['source', ...defaultClientConditions],
  },
  // Vitest runs the client tests in Node (SSR) mode, which uses these instead;
  // without them tests would load a stale packages/shared/dist.
  ssr: {
    resolve: {
      conditions: ['source', ...defaultServerConditions],
    },
  },
  server: {
    // Proxy API calls to the Express dev server so the browser sees a single
    // origin — same as production, where Express serves the built client.
    proxy: {
      '/api': 'http://localhost:3001',
      // Signed asset and diagram URLs (previews), and the draw.io editor.
      '/v1': 'http://localhost:3001',
      '/drawio': 'http://localhost:3001',
    },
  },
})
