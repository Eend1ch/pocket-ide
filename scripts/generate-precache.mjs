import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve(process.cwd(), 'dist');
const manifestPath = path.join(distDir, 'precache-manifest.json');

if (!fs.existsSync(distDir) || !fs.statSync(distDir).isDirectory()) {
  console.error('[generate-precache] dist/ directory not found. Run vite build first.');
  process.exit(1);
}

function isExcluded(relPosix) {
  if (relPosix === 'sw.js' || relPosix === 'precache-manifest.json') {
    return true;
  }
  if (relPosix === 'engines' || relPosix.startsWith('engines/')) {
    return true;
  }
  const baseName = path.posix.basename(relPosix);
  if (baseName.startsWith('.')) {
    return true;
  }
  return false;
}

function collectFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const relPosix = path.relative(distDir, full).split(path.sep).join('/');
    if (isExcluded(relPosix)) {
      continue;
    }
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else if (entry.isFile()) {
      results.push(relPosix);
    }
  }
  return results;
}

const relFiles = collectFiles(distDir).sort();

const hash = crypto.createHash('sha256');
for (const rel of relFiles) {
  hash.update(rel);
  hash.update('\0');
  hash.update(fs.readFileSync(path.join(distDir, rel)));
  hash.update('\0');
}
const version = hash.digest('hex').slice(0, 16);

const files = ['./', ...relFiles.map((rel) => `./${rel}`)];

const manifest = {
  version,
  files,
};

fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(
  `[generate-precache] Wrote ${path.relative(process.cwd(), manifestPath)} (${files.length} entries, version ${version})`,
);
