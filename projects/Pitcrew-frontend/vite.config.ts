import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { resolveBackendUrl } from './src/config/resolveBackendUrl'

// https://vitejs.dev/config/
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  if (command === 'build' && mode !== 'development') {
    resolveBackendUrl(env.VITE_BACKEND_URL, false)
  }

  return {
    plugins: [react()],
    build: {
      chunkSizeWarningLimit: 1000,
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-wallet-core': ['@txnlab/use-wallet-react', '@txnlab/use-wallet'],
            'vendor-wallet-pera': ['@perawallet/connect'],
            'vendor-ui': ['react', 'react-dom', 'react-router-dom', 'notistack'],
          },
        },
      },
    },
  }
})
