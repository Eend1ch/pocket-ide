import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const MAX_CORE_GZIP_BYTES = 500 * 1024; // 500 KB
const distDir = path.resolve(process.cwd(), 'dist');

function collectFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Exclude self-hosted language engines from core bundle size check.
      if (path.relative(distDir, full).startsWith('engines')) continue;
      results.push(...collectFiles(full));
    } else if (entry.isFile() && /\.(js|mjs|css)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

const files = collectFiles(distDir);
if (files.length === 0) {
  console.error('[check-bundle-size] No built JS/CSS files found in dist/. Run npm run build first.');
  process.exit(1);
}

let totalRaw = 0;
let totalGzip = 0;

for (const file of files.sort()) {
  const buf = fs.readFileSync(file);
  const gz = zlib.gzipSync(buf, { level: 9 });
  totalRaw += buf.length;
  totalGzip += gz.length;
  const rel = path.relative(distDir, file);
  console.log(`  ${rel.padEnd(42)} raw ${(buf.length / 1024).toFixed(2).padStart(8)} KB | gzip ${(gz.length / 1024).toFixed(2).padStart(8)} KB`);
}

console.log(`TOTAL CORE: raw ${(totalRaw / 1024).toFixed(2)} KB | gzip ${(totalGzip / 1024).toFixed(2)} KB (limit: 500.00 KB)`);

if (totalGzip > MAX_CORE_GZIP_BYTES) {
  console.error(`[check-bundle-size] FAIL: Core gzip size ${totalGzip} exceeds limit ${MAX_CORE_GZIP_BYTES}`);
  process.exit(1);
}

console.log('[check-bundle-size] PASS');
