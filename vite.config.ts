import { defineConfig } from 'vitest/config';
import { loadEnv, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Lists every file under dir, relative to dir, with forward slashes. */
function walk(dir: string, root = dir): string[] {
  return readdirSync(dir).flatMap((name: string) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p, root) : [relative(root, p).split('\\').join('/')];
  });
}

/**
 * Emits sw.js from src/sw.js with the precache list and a version hash.
 * No Workbox: the service worker stays ~2 KB and has no build-time surprises.
 */
function serviceWorker(tileHost: string): Plugin {
  return {
    name: 'mm-service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = [
        ...Object.keys(bundle).filter((f) => !f.endsWith('.map')),
        ...walk('public').filter((f) => f !== 'sw.js' && !f.startsWith('.')),
      ]
        // The zxing QR reader (~1 MB) is only for browsers without a built-in one: cached on first use instead.
        .filter((f) => f !== 'index.html' && !/zxing|ponyfill/.test(f));
      const hash = createHash('sha256');
      for (const f of Object.keys(bundle).sort()) {
        const item = bundle[f];
        hash.update(f);
        if (item.type === 'asset') hash.update(typeof item.source === 'string' ? item.source : Buffer.from(item.source));
        else hash.update(item.code);
      }
      const version = hash.digest('hex').slice(0, 12);
      const source = readFileSync('src/sw.js', 'utf8')
        .replace('__VERSION__', version)
        .replace('__TILE_HOST__', tileHost)
        .replace('__PRECACHE__', JSON.stringify(['./', ...files.map((f) => './' + f)]));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

/** Short commit of the build, with "-dirty" for uncommitted changes; "unknown" outside a git checkout. */
function gitCommit(): string {
  try {
    const sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    const dirty = execSync('git status --porcelain', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return dirty ? sha + '-dirty' : sha;
  } catch {
    return 'unknown';
  }
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

/** Host of VITE_TILE_URL (same default as src/lib/config.ts), without a {s}. subdomain placeholder. */
function tileHost(mode: string): string {
  const url = loadEnv(mode, process.cwd(), 'VITE_').VITE_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  return new URL(url.replace('{s}.', '').replace(/\{[a-z]\}/g, '0')).hostname;
}

export default defineConfig(({ command, mode }) => ({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT__: JSON.stringify(gitCommit()),
    __APP_BUILT__: JSON.stringify(command === 'build' ? new Date().toISOString().slice(0, 10) : 'dev'),
  },
  plugins: [svelte(), serviceWorker(tileHost(mode))],
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    sourcemap: false,
  },
  worker: { format: 'es' },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
}));
