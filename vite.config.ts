import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {execSync} from 'child_process';
import crypto from 'crypto';

/**
 * Which code this bundle was built from, shown as a small badge in Settings and the export queue so
 * you can check which version a preview (e.g. AI Studio's) is running: the short git commit when git
 * is there, else a commit id from the environment, else a hash of the source files ("src-…").
 */
function buildInfo(): {sha: string; time: string; dirty: boolean} {
  const time = new Date().toISOString();
  const git = (cmd: string) => {
    try {
      return execSync(cmd, {cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000}).toString().trim();
    } catch {
      return '';
    }
  };
  const sha = git('git rev-parse --short=7 HEAD');
  if (/^[0-9a-f]{7,}$/.test(sha)) return {sha, time, dirty: git('git status --porcelain --untracked-files=no') !== ''};
  const envSha = process.env.CADENCE_BUILD_SHA || process.env.GITHUB_SHA || process.env.RENDER_GIT_COMMIT || process.env.COMMIT_SHA || process.env.SOURCE_VERSION || '';
  if (/^[0-9a-f]{7,}$/i.test(envSha)) return {sha: envSha.slice(0, 7).toLowerCase(), time, dirty: false};
  try {
    const h = crypto.createHash('sha1');
    const walk = (dir: string) => {
      for (const name of fs.readdirSync(dir).sort()) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const p = path.join(dir, name);
        const st = fs.statSync(p);
        if (st.isDirectory()) walk(p);
        else if (/\.(tsx?|css|html|json)$/.test(name)) h.update(path.relative(__dirname, p)).update(fs.readFileSync(p));
      }
    };
    walk(path.resolve(__dirname, 'src'));
    for (const f of ['server.ts', 'index.html', 'package.json']) if (fs.existsSync(path.resolve(__dirname, f))) h.update(f).update(fs.readFileSync(path.resolve(__dirname, f)));
    return {sha: `src-${h.digest('hex').slice(0, 7)}`, time, dirty: false};
  } catch {
    return {sha: 'unknown', time, dirty: false};
  }
}

export default defineConfig(() => {
  return {
    define: {
      __BUILD_INFO__: JSON.stringify(buildInfo()),
    },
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
