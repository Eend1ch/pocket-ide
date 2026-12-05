import type { TranslationKey } from '../i18n/types';

export interface EngineDefinition {
  readonly id: string;
  readonly version: string;
  readonly cacheName: string;
  readonly basePath: string;
  readonly files: readonly string[];
  readonly estimatedBytes: number;
  readonly heavy: boolean;
  readonly displayNameKey?: TranslationKey;
}

export const ENGINE_MANIFEST: readonly EngineDefinition[] = [
  {
    id: 'typescript',
    version: '0.28.2',
    cacheName: 'engine-typescript-0.28.2',
    basePath: 'engines/typescript-0.28.2/',
    files: ['browser.min.js', 'esbuild.wasm'],
    estimatedBytes: 14_031_763,
    heavy: false,
    displayNameKey: 'engine.typescript.name',
  },
  {
    id: 'python',
    version: '0.29.5',
    cacheName: 'engine-python-0.29.5',
    basePath: 'engines/python-0.29.5/',
    files: [
      'pyodide.mjs',
      'pyodide.asm.js',
      'pyodide.asm.wasm',
      'python_stdlib.zip',
      'pyodide-lock.json',
    ],
    estimatedBytes: 12_285_657,
    heavy: true,
    displayNameKey: 'engine.python.name',
  },
];

export function getEngineDefinition(id: string): EngineDefinition | undefined {
  return ENGINE_MANIFEST.find((entry) => entry.id === id);
}

export function getEngineBaseUrl(
  def: Pick<EngineDefinition, 'basePath'>,
  baseUrl?: string,
): string {
  const rawBase =
    baseUrl ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : '/');
  const normBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const cleanPath = def.basePath.replace(/^\/+/, '');
  const normPath = cleanPath.endsWith('/') ? cleanPath : `${cleanPath}/`;
  return `${normBase}${normPath}`;
}

export function getEngineUrl(
  def: Pick<EngineDefinition, 'basePath'>,
  relFile: string,
  baseUrl?: string,
): string {
  const base = getEngineBaseUrl(def, baseUrl);
  const cleanFile = relFile.replace(/^(?:\.\/|\/)+/, '');
  return `${base}${cleanFile}`;
}
