import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const enginesOut = path.resolve(root, 'dist/engines');

fs.mkdirSync(enginesOut, { recursive: true });

// Engines are copied into dist/engines/<id>-<version>/ in Phases 2-4 as packages are installed.
console.log('[copy-engines] Prepared', enginesOut);
