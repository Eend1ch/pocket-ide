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

// Phase 2: TypeScript (esbuild-wasm)
const esbuildPkgPath = path.resolve(root, 'node_modules/esbuild-wasm/package.json');
if (fs.existsSync(esbuildPkgPath)) {
  const esbuildPkg = JSON.parse(fs.readFileSync(esbuildPkgPath, 'utf8'));
  const tsDir = `typescript-${esbuildPkg.version}`;
  copyIfExists('node_modules/esbuild-wasm/esm/browser.min.js', `${tsDir}/browser.min.js`);
  copyIfExists('node_modules/esbuild-wasm/esbuild.wasm', `${tsDir}/esbuild.wasm`);
  console.log(`[copy-engines] Copied ${tsDir}`);
}

// Phase 3: Python (pyodide)
const pyPkgPath = path.resolve(root, 'node_modules/pyodide/package.json');
if (fs.existsSync(pyPkgPath)) {
  const pyPkg = JSON.parse(fs.readFileSync(pyPkgPath, 'utf8'));
  const pyDir = `python-${pyPkg.version}`;
  for (const file of [
    'pyodide.mjs',
    'pyodide.asm.js',
    'pyodide.asm.wasm',
    'python_stdlib.zip',
    'pyodide-lock.json',
  ]) {
    copyIfExists(`node_modules/pyodide/${file}`, `${pyDir}/${file}`);
  }
  console.log(`[copy-engines] Copied ${pyDir}`);
}

// Phase 4: C/C++ (@yowasp/clang)
const clangPkgPath = path.resolve(root, 'node_modules/@yowasp/clang/package.json');
if (fs.existsSync(clangPkgPath)) {
  const clangPkg = JSON.parse(fs.readFileSync(clangPkgPath, 'utf8'));
  const cppDir = `cpp-${clangPkg.version}`;
  for (const file of [
    'bundle.js',
    'llvm.core.wasm',
    'llvm.core2.wasm',
    'llvm.core3.wasm',
    'llvm.core4.wasm',
    'llvm-resources.tar',
  ]) {
    copyIfExists(`node_modules/@yowasp/clang/gen/${file}`, `${cppDir}/${file}`);
  }
  console.log(`[copy-engines] Copied ${cppDir}`);
}

console.log('[copy-engines] Prepared', enginesOut);
