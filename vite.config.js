import { cp, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const rootDir = fileURLToPath(new URL('.', import.meta.url));

// The renderer is a set of ordered classic scripts, so no bundler-specific
// transforms are needed. Vite provides the dev server and hashes the CSS.
// Classic <script src="./js/..."> tags are left intact in index.html, so copy
// the scripts next to the built HTML for production.
const classicScriptsPlugin = () => ({
  name: 'monochrome-classic-scripts',
  apply: 'build',
  async closeBundle() {
    const target = resolve(rootDir, 'dist/js');
    await mkdir(target, { recursive: true });
    await cp(resolve(rootDir, 'src/js'), target, { recursive: true });
  },
});

export default defineConfig({
  root: 'src',
  base: './',
  plugins: [classicScriptsPlugin()],
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'es2022',
  },
});
