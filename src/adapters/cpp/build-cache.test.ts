import { describe, expect, it } from 'vitest';
import { MemoryWorkspace } from '../../core/workspace/memory';
import {
  CPP_BUILD_CACHE_ROOT,
  clearAllBuildCaches,
  clearProjectBuildCache,
  computeObjectCacheKey,
  discoverTransitiveIncludes,
  getCompilerForFile,
  getObjectCachePath,
  isCSourceFile,
  normalizeCompileFlags,
  readCachedObject,
  resolveCppSources,
  writeCachedObject,
} from './build-cache';

const encoder = new TextEncoder();

describe('C/C++ build cache utilities', () => {
  it('identifies C vs C++ source files and chooses clang vs clang++', () => {
    expect(isCSourceFile('src/main.c')).toBe(true);
    expect(isCSourceFile('src/main.C')).toBe(false);
    expect(isCSourceFile('src/main.cpp')).toBe(false);

    expect(getCompilerForFile('main.c')).toBe('clang');
    expect(getCompilerForFile('src/main.cpp')).toBe('clang++');
    expect(getCompilerForFile('src/legacy.C')).toBe('clang++');
    expect(getCompilerForFile('src/unit.cc')).toBe('clang++');
    expect(getCompilerForFile('src/unit.cxx')).toBe('clang++');
  });

  it('resolves C/C++ sources from globs, exact paths, entry fallback, and discovery', () => {
    const projectFiles = [
      'src/main.cpp',
      'src/sub/deep/helper.cpp',
      'src/c_part.c',
      'src/alt.CPP',
      'include/utils.hpp',
      'include/common.h',
      'README.md',
    ];

    expect(
      resolveCppSources(
        { id: 'p1', sources: ['src/**/*.cpp'] },
        projectFiles,
      ),
    ).toEqual(['src/main.cpp', 'src/sub/deep/helper.cpp']);

    expect(
      resolveCppSources(
        { id: 'p1', sources: ['src/*.cpp', 'src/c_part.c', 'include/*.hpp'] },
        projectFiles,
      ),
    ).toEqual(['src/c_part.c', 'src/main.cpp']);

    expect(
      resolveCppSources(
        { id: 'p1', sources: ['src/sub/deep/helper.?', 'src/main.cpp'] },
        ['src/sub/deep/helper.c', 'src/main.cpp', 'src/sub/deep/helper.cpp'],
      ),
    ).toEqual(['src/main.cpp', 'src/sub/deep/helper.c']);

    expect(
      resolveCppSources(
        { id: 'p1', entry: 'src/main.cpp' },
        projectFiles,
      ),
    ).toEqual(['src/main.cpp']);

    expect(
      resolveCppSources(
        { id: 'p1' },
        projectFiles,
      ),
    ).toEqual([
      'src/alt.CPP',
      'src/c_part.c',
      'src/main.cpp',
      'src/sub/deep/helper.cpp',
    ]);
  });

  it('normalizes compile flags, filters -c/-o, deduplicates -I, and appends C++ defaults', () => {
    expect(
      normalizeCompileFlags(
        ['-O1', '-c', '-o', 'out.wasm', '-ofoo.o', '-Iinclude', '-Wall'],
        true,
        ['include', './include/', 'vendor/inc'],
      ),
    ).toEqual([
      '-O1',
      '-Iinclude',
      '-Wall',
      '-Ivendor/inc',
      '-std=c++20',
      '-fno-exceptions',
    ]);

    expect(
      normalizeCompileFlags(['-std=c++17', '-fexceptions', '-O2'], true, []),
    ).toEqual(['-std=c++17', '-fexceptions', '-O2']);

    expect(
      normalizeCompileFlags(['-std=c17', '-O2', '-c'], false, ['include']),
    ).toEqual(['-std=c17', '-O2', '-Iinclude']);
  });

  it('discovers transitive includes across relative, includeDirs, root, angle brackets, and cycles', () => {
    const files: Record<string, string> = {
      'src/main.cpp': [
        '#include "local.hpp"',
        '#include <utils.hpp>',
        '#include <iostream>',
      ].join('\n'),
      'src/local.hpp': '#include "../include/a.hpp"\n',
      'include/utils.hpp': '#include "a.hpp"\n',
      'include/a.hpp': '#include "b.hpp"\n',
      'include/b.hpp': '#include "a.hpp"\n#include "c.hpp"\n',
      'include/c.hpp': '#pragma once\n',
      'include/unused.hpp': '#pragma once\n',
    };

    expect(
      discoverTransitiveIncludes('src/main.cpp', files, ['include']),
    ).toEqual([
      'include/a.hpp',
      'include/b.hpp',
      'include/c.hpp',
      'include/utils.hpp',
      'src/local.hpp',
    ]);
  });

  it('computes deterministic SHA-256 cache keys and invalidates on any relevant input change', async () => {
    const baseInput = {
      engineVersion: '22.0.0-git20695-13',
      compiler: 'clang++' as const,
      flags: ['-std=c++20', '-fno-exceptions', '-Iinclude'],
      sourcePath: 'src/main.cpp',
      sourceBytes: encoder.encode('int main() { return 0; }\n'),
      headers: [
        { path: 'include/b.hpp', bytes: encoder.encode('int b();\n') },
        { path: 'include/a.hpp', bytes: encoder.encode('int a();\n') },
      ],
    };

    const key1 = await computeObjectCacheKey(baseInput);
    expect(key1).toMatch(/^[0-9a-f]{64}$/);

    // Same inputs with reversed header array order must yield identical key
    const keyReordered = await computeObjectCacheKey({
      ...baseInput,
      headers: [baseInput.headers[1]!, baseInput.headers[0]!],
    });
    expect(keyReordered).toBe(key1);

    // Changing source bytes invalidates key
    expect(
      await computeObjectCacheKey({
        ...baseInput,
        sourceBytes: encoder.encode('int main() { return 1; }\n'),
      }),
    ).not.toBe(key1);

    // Changing header bytes invalidates key
    expect(
      await computeObjectCacheKey({
        ...baseInput,
        headers: [
          baseInput.headers[0]!,
          { path: 'include/a.hpp', bytes: encoder.encode('int a(int);\n') },
        ],
      }),
    ).not.toBe(key1);

    // Changing compiler invalidates key
    expect(
      await computeObjectCacheKey({
        ...baseInput,
        compiler: 'clang',
      }),
    ).not.toBe(key1);

    // Changing flags invalidates key
    expect(
      await computeObjectCacheKey({
        ...baseInput,
        flags: ['-std=c++20', '-O2', '-fno-exceptions', '-Iinclude'],
      }),
    ).not.toBe(key1);

    // Changing engineVersion invalidates key
    expect(
      await computeObjectCacheKey({
        ...baseInput,
        engineVersion: '22.0.1',
      }),
    ).not.toBe(key1);
  });

  it('reads, writes, and clears cached .o files in MemoryWorkspace', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();

    const hashA = 'a'.repeat(64);
    const hashB = 'b'.repeat(64);
    expect(getObjectCachePath('proj-1', hashA)).toBe(
      `${CPP_BUILD_CACHE_ROOT}/proj-1/${hashA}.o`,
    );
    expect(() => getObjectCachePath('../bad', hashA)).toThrow();

    expect(await readCachedObject(ws, 'proj-1', hashA)).toBeNull();

    const objBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01]);
    await writeCachedObject(ws, 'proj-1', hashA, objBytes);
    await writeCachedObject(ws, 'proj-2', hashB, objBytes);

    const loaded = await readCachedObject(ws, 'proj-1', hashA);
    expect(loaded).toEqual(objBytes);

    await clearProjectBuildCache(ws, 'proj-1');
    expect(await readCachedObject(ws, 'proj-1', hashA)).toBeNull();
    expect(await readCachedObject(ws, 'proj-2', hashB)).toEqual(objBytes);

    await clearAllBuildCaches(ws);
    expect(await readCachedObject(ws, 'proj-2', hashB)).toBeNull();
  });
});
