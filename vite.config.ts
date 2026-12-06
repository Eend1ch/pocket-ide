import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import fs from 'node:fs';
import path from 'node:path';

const base = process.env.VITE_BASE ?? '/';

function pocketIdeDevMiddleware() {
  return {
    name: 'pocket-ide-dev-middleware',
    configureServer(server: {
      middlewares: {
        use: (
          fn: (
            req: { url?: string },
            res: {
              statusCode: number;
              setHeader: (k: string, v: string) => void;
              end: (body?: Buffer | string) => void;
            },
            next: () => void,
          ) => void,
        ) => void;
      };
    }) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url?.split('?')[0] ?? '';
        const normalizedBase = base.endsWith('/') ? base : `${base}/`;
        const rel = rawUrl.startsWith(normalizedBase)
          ? rawUrl.slice(normalizedBase.length)
          : rawUrl.replace(/^\/+/, '');

        if (rel === 'sw.js') {
          const builtSw = path.resolve(process.cwd(), 'dist/sw.js');
          if (fs.existsSync(builtSw)) {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Service-Worker-Allowed', normalizedBase);
            res.end(fs.readFileSync(builtSw));
            return;
          }
        }

        if (rel === 'precache-manifest.json') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ version: 'dev', files: [] }));
          return;
        }

        if (rel.startsWith('engines/')) {
          const engineFile = path.resolve(process.cwd(), 'dist', rel);
          if (fs.existsSync(engineFile) && fs.statSync(engineFile).isFile()) {
            const ext = path.extname(engineFile).toLowerCase();
            const mime =
              ext === '.wasm'
                ? 'application/wasm'
                : ext === '.js' || ext === '.mjs'
                  ? 'application/javascript; charset=utf-8'
                  : ext === '.json'
                    ? 'application/json; charset=utf-8'
                    : ext === '.zip'
                      ? 'application/zip'
                      : ext === '.tar'
                        ? 'application/x-tar'
                        : 'application/octet-stream';
            res.statusCode = 200;
            res.setHeader('Content-Type', mime);
            res.end(fs.readFileSync(engineFile));
            return;
          }
        }

        next();
      });
    },
  };
}

function pocketIdePagesManifestPlugin() {
  return {
    name: 'pocket-ide-pages-manifest',
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      if (!fs.existsSync(distDir)) return;

      const normalizedBase = base.endsWith('/') ? base : `${base}/`;
      const manifestPath = path.join(distDir, 'manifest.webmanifest');
      if (fs.existsSync(manifestPath)) {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
          id?: string;
          start_url?: string;
          scope?: string;
          icons?: Array<{ src: string; sizes?: string; type?: string; purpose?: string }>;
        };
        manifest.id = normalizedBase;
        manifest.start_url = normalizedBase;
        manifest.scope = normalizedBase;
        if (Array.isArray(manifest.icons)) {
          manifest.icons = manifest.icons.map((icon) => ({
            ...icon,
            src: `${normalizedBase}${icon.src.replace(/^(?:\.\/|\/)+/, '')}`,
          }));
        }
        fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
      }

      fs.writeFileSync(path.join(distDir, '.nojekyll'), '', 'utf8');
    },
  };
}

export default defineConfig({
  base,
  plugins: [svelte(), pocketIdeDevMiddleware(), pocketIdePagesManifestPlugin()],
  worker: {
    format: 'es',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
});
