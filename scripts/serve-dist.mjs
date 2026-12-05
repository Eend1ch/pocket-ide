import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const port = Number(process.env.PORT ?? 4173);
const host = process.env.HOST ?? '127.0.0.1';
const distDir = path.resolve(process.cwd(), 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
  '.txt': 'text/plain; charset=utf-8',
};

// Intentionally sends ZERO COOP/COEP headers so E2E verifies Service Worker isolation honestly (GitHub Pages simulation).
const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? `${host}:${port}`}`);
  let relPath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '');
  if (!relPath || relPath.endsWith('/')) {
    relPath += 'index.html';
  }

  const candidate = path.resolve(distDir, relPath);
  if (!candidate.startsWith(distDir + path.sep) && candidate !== distDir) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  let target = candidate;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    // Only fall back to index.html for SPA navigation, never for sw.js, engines/, or assets/
    if (
      !relPath.startsWith('engines/') &&
      !relPath.startsWith('assets/') &&
      relPath !== 'sw.js'
    ) {
      target = path.join(distDir, 'index.html');
    } else {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
  }

  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(target).pipe(res);
});

server.listen(port, host, () => {
  console.log(`[serve-dist] Listening on http://${host}:${port} (no COOP/COEP headers)`);
});
