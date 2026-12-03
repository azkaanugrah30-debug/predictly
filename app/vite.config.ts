import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Relative asset paths so the built site works both on GitHub Pages
  // (https://<user>.github.io/predictly/) and served from any sub-path.
  // The default '/' would 404 /assets/* under the /predictly/ prefix.
  base: './',
  build: {
    rollupOptions: {
      output: {
        // The 549kB App chunk was almost entirely the Solana SDKs
        // (web3.js + anchor + pm-amm), not our code. Split them into a
        // separate vendor chunk so the app chunk stays small and the
        // heavy SDKs cache independently of our releases.
        manualChunks: (id: string) => {
          if (
            id.includes('node_modules/@solana') ||
            id.includes('node_modules/@anchor-lang') ||
            id.includes('node_modules/@pm-amm') ||
            id.includes('node_modules/bs58') ||
            id.includes('node_modules/buffer')
          ) {
            return 'solana-vendor';
          }
        },
      },
    },
  },
})
