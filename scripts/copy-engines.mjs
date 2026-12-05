import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const enginesOut = path.resolve(root, 'dist/engines');

fs.mkdirSync(enginesOut, { recursive: true });

function copyIfExists(srcRel, destRel) {
  const src = path.resolve(root, srcRel);
  const dest = path.resolve(enginesOut, destRel);
  if (!fs.existsSync(src)) {
    return false;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return true;
}

// Phase 2: TypeScript (esbuild-wasm@0.28.2)
const esbuildPkgPath = path.resolve(root, 'node_modules/esbuild-wasm/package.json');
if (fs.existsSync(esbuildPkgPath)) {
  const esbuildPkg = JSON.parse(fs.readFileSync(esbuildPkgPath, 'utf8'));
  const tsDir = `typescript-${esbuildPkg.version}`;
  copyIfExists('node_modules/esbuild-wasm/esm/browser.min.js', `${tsDir}/browser.min.js`);
  copyIfExists('node_modules/esbuild-wasm/esbuild.wasm', `${tsDir}/esbuild.wasm`);
  console.log(`[copy-engines] Copied ${tsDir}`);
}

console.log('[copy-engines] Prepared', enginesOut);
