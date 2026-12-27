import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      (() => {
        // the server builds into .dist-next/ and swaps it in (src/server/distBuild.ts), so copy
        // into whatever outDir this build writes, not a hard-coded dist/
        let outDir = path.resolve(__dirname, 'dist');
        return {
        name: 'copy-unbundled-src-assets',
        apply: 'build' as const,
        configResolved(config: { root: string; build: { outDir: string } }): void {
          outDir = path.resolve(config.root, config.build.outDir);
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = outDir;
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
        };
      })(),
      // Vite emits `crossorigin` (= anonymous / credentials: 'omit') on bundled module scripts.
      // Behind authenticated preview proxies (e.g. AI Studio ais-dev-*), cookieless requests for
      // /assets/*.js can be rejected, triggering "Failed to load app script". Removing it keeps
      // same-origin requests carrying session cookies.
      {
        name: 'same-origin-asset-credentials',
        apply: 'build',
        transformIndexHtml: {
          order: 'post',
          handler(html: string): string {
            return html
              .replace(/(<script\b[^>]*?)\s+crossorigin(?:="[^"]*")?([^>]*?\bsrc="\/assets\/)/gi, '$1$2')
              .replace(/(<link\b[^>]*?)\s+crossorigin(?:="[^"]*")?([^>]*?\bhref="\/assets\/)/gi, '$1$2');
          },
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      // mediabunny + its AAC add-on are only imported on demand; listing them here stops Vite from
      // discovering them mid-session and re-bundling (which broke export with HMR off).
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', 'firebase/app', 'firebase/auth', 'mediabunny', '@mediabunny/aac-encoder'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    css: {
      devSourcemap: false,
    },
    server: {
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
