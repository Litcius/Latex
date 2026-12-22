import { cpSync, createReadStream, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, normalize, resolve, sep } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const pdfjsRoot = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const PDFJS_DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];

/** Serves PDF.js runtime data from node_modules and copies it into the build. */
function pdfjsAssets(): Plugin {
  let outDir = 'dist';
  return {
    name: 'litcius-pdfjs-assets',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir); // outDir may be absolute
    },
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const file = normalize(join(pdfjsRoot, decodeURIComponent((req.url ?? '').split('?')[0]!)));
        const allowed = PDFJS_DIRS.some((d) => file.startsWith(join(pdfjsRoot, d) + sep));
        if (!allowed || !existsSync(file) || !statSync(file).isFile()) return next();
        if (file.endsWith('.js')) res.setHeader('Content-Type', 'text/javascript');
        if (file.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      for (const dir of PDFJS_DIRS) cpSync(join(pdfjsRoot, dir), join(outDir, 'pdfjs', dir), { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfjsAssets()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  worker: { format: 'es' },
  build: { target: ['es2022', 'safari16'], chunkSizeWarningLimit: 6000 },
});
