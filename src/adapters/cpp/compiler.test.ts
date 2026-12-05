import { describe, expect, it, vi } from 'vitest';
import type { AdapterProject } from '../../core/engines/types';
import { MemoryWorkspace } from '../../core/workspace/memory';
import { resolveProjectPath } from '../../core/workspace/path';
import {
  buildNestedVirtualTree,
  executeCppBuild,
  type ClangCompileRunner,
} from './compiler';

const encoder = new TextEncoder();

async function seedMultifileProject(ws: MemoryWorkspace, projectId: string) {
  await ws.write(
    resolveProjectPath(projectId, 'include/utils.hpp'),
    '#pragma once\n#include <string>\nstd::string format_banner(const std::string& name);\n',
  );
  await ws.write(
    resolveProjectPath(projectId, 'src/main.cpp'),
    '#include "utils.hpp"\nint add_ints(int a, int b);\nint main() { return add_ints(1, 2); }\n',
  );
  await ws.write(
    resolveProjectPath(projectId, 'src/greeter.cpp'),
    '#include "utils.hpp"\nstd::string format_banner(const std::string& name) { return name; }\n',
  );
  await ws.write(
    resolveProjectPath(projectId, 'src/math_utils.cpp'),
    'int add_ints(int a, int b) { return a + b; }\n',
  );
}

describe('C/C++ compiler orchestrator and virtual FS tree builder', () => {
  it('builds nested YoWASP virtual trees from flat POSIX paths', () => {
    const mainBytes = encoder.encode('int main() {}');
    const headerBytes = encoder.encode('#pragma once');
    const cBytes = encoder.encode('int c_fn(void) { return 1; }');

    const tree = buildNestedVirtualTree({
      'src/main.cpp': mainBytes,
      './include/nested/utils.hpp': headerBytes,
      'root.c': cBytes,
    });

    expect(tree).toEqual({
      src: {
        'main.cpp': mainBytes,
      },
      include: {
        nested: {
          'utils.hpp': headerBytes,
        },
      },
      'root.c': cBytes,
    });
  });

  it('performs incremental builds and selectively invalidates only affected TUs', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const projectId = 'cpp-multi';
    await seedMultifileProject(ws, projectId);

    const config: AdapterProject = {
      id: projectId,
      lang: 'cpp',
      entry: 'src/main.cpp',
      sources: ['src/**/*.cpp'],
      include: ['include'],
      flags: ['-std=c++20', '-O1'],
    };

    const compiledSources: string[] = [];
    const linkCalls: Array<{
      compiler: 'clang' | 'clang++';
      args: string[];
      objectKeys: string[];
    }> = [];

    const runner: ClangCompileRunner = {
      compileUnit: vi.fn(async (req) => {
        const idxOfC = req.args.indexOf('-c');
        const source = idxOfC >= 0 ? req.args[idxOfC + 1]! : '';
        compiledSources.push(source);
        return {
          ok: true,
          outputBytes: encoder.encode(`OBJ:${source}`),
          stdout: '',
          stderr: '',
          exitCode: 0,
        };
      }),
      linkObjects: vi.fn(async (req) => {
        const objectKeys = Object.keys(req.objects).sort();
        linkCalls.push({
          compiler: req.compiler,
          args: [...req.args],
          objectKeys,
        });
        return {
          ok: true,
          outputBytes: new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
          stdout: '',
          stderr: '',
          exitCode: 0,
        };
      }),
    };

    // 1st build: cold cache (0 cached, 3 compiled)
    const build1Logs: string[] = [];
    const res1 = await executeCppBuild({
      projectId,
      config,
      engineVersion: '22.0.0-git20695-13',
      ws,
      runner,
      log: (line) => build1Logs.push(line),
    });

    expect(res1.ok).toBe(true);
    expect(res1.cacheHits).toBe(0);
    expect(res1.cacheMisses).toBe(3);
    expect(res1.wasmBytes).toBeDefined();
    expect(compiledSources).toEqual([
      'src/greeter.cpp',
      'src/main.cpp',
      'src/math_utils.cpp',
    ]);
    expect(linkCalls[0]).toEqual({
      compiler: 'clang++',
      args: ['__obj/tu_0.o', '__obj/tu_1.o', '__obj/tu_2.o', '-fno-exceptions', '-o', 'program.wasm'],
      objectKeys: ['__obj/tu_0.o', '__obj/tu_1.o', '__obj/tu_2.o'],
    });
    expect(build1Logs.some((l) => l.includes('0 cached, 3 compiled'))).toBe(true);

    // Ensure -fno-exceptions was passed to compileUnit
    const firstCompileCall = vi.mocked(runner.compileUnit).mock.calls[0]?.[0];
    expect(firstCompileCall?.args).toContain('-fno-exceptions');
    expect(firstCompileCall?.args).toContain('-Iinclude');

    // 2nd build: unchanged files (3 cached, 0 compiled)
    compiledSources.length = 0;
    const res2 = await executeCppBuild({
      projectId,
      config,
      engineVersion: '22.0.0-git20695-13',
      ws,
      runner,
    });

    expect(res2.ok).toBe(true);
    expect(res2.cacheHits).toBe(3);
    expect(res2.cacheMisses).toBe(0);
    expect(compiledSources).toEqual([]);
    expect(res2.wasmBytes).toBeDefined();

    // 3rd build: edit shared header utils.hpp -> invalidates greeter.cpp + main.cpp, keeps math_utils.cpp cached
    compiledSources.length = 0;
    await ws.write(
      resolveProjectPath(projectId, 'include/utils.hpp'),
      '#pragma once\n#include <string>\nstd::string format_banner(const std::string& name, int v);\n',
    );
    const res3 = await executeCppBuild({
      projectId,
      config,
      engineVersion: '22.0.0-git20695-13',
      ws,
      runner,
    });

    expect(res3.ok).toBe(true);
    expect(res3.cacheHits).toBe(1);
    expect(res3.cacheMisses).toBe(2);
    expect(compiledSources).toEqual(['src/greeter.cpp', 'src/main.cpp']);

    // 4th build: edit only src/math_utils.cpp -> invalidates only math_utils.cpp (2 cached, 1 compiled)
    compiledSources.length = 0;
    await ws.write(
      resolveProjectPath(projectId, 'src/math_utils.cpp'),
      'int add_ints(int a, int b) { return (a + b) * 1; }\n',
    );
    const res4 = await executeCppBuild({
      projectId,
      config,
      engineVersion: '22.0.0-git20695-13',
      ws,
      runner,
    });

    expect(res4.ok).toBe(true);
    expect(res4.cacheHits).toBe(2);
    expect(res4.cacheMisses).toBe(1);
    expect(compiledSources).toEqual(['src/math_utils.cpp']);
  });

  it('short-circuits before linking on compile failure and surfaces parsed diagnostics', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const projectId = 'cpp-fail';
    await seedMultifileProject(ws, projectId);

    const runner: ClangCompileRunner = {
      compileUnit: vi.fn(async (req) => {
        if (req.args.includes('src/main.cpp')) {
          return {
            ok: false,
            stdout: '',
            stderr: "src/main.cpp:2:12: error: use of undeclared identifier 'oops'",
            exitCode: 1,
          };
        }
        return {
          ok: true,
          outputBytes: new Uint8Array([1, 2, 3]),
          stdout: '',
          stderr: '',
          exitCode: 0,
        };
      }),
      linkObjects: vi.fn(async () => ({
        ok: true,
        outputBytes: new Uint8Array([9]),
        stdout: '',
        stderr: '',
        exitCode: 0,
      })),
    };

    const res = await executeCppBuild({
      projectId,
      config: { id: projectId, sources: ['src/**/*.cpp'], include: ['include'] },
      engineVersion: '22.0.0-git20695-13',
      ws,
      runner,
    });

    expect(res.ok).toBe(false);
    expect(res.wasmBytes).toBeUndefined();
    expect(runner.linkObjects).not.toHaveBeenCalled();
    expect(res.diagnostics).toEqual([
      {
        file: 'src/main.cpp',
        line: 2,
        column: 12,
        severity: 'error',
        message: "use of undeclared identifier 'oops'",
      },
    ]);
  });

  it('handles pure C projects without -fno-exceptions and reports linker errors and empty projects', async () => {
    const ws = new MemoryWorkspace();
    await ws.init();
    const projectId = 'c-only';
    await ws.write(
      resolveProjectPath(projectId, 'src/main.c'),
      'int missing_sym(void); int main(void) { return missing_sym(); }\n',
    );

    const linkMock = vi.fn(async () => ({
      ok: false,
      stdout: '',
      stderr: 'wasm-ld: error: undefined symbol: missing_sym',
      exitCode: 1,
    }));

    const runner: ClangCompileRunner = {
      compileUnit: vi.fn(async () => ({
        ok: true,
        outputBytes: new Uint8Array([1, 2]),
        stdout: '',
        stderr: '',
        exitCode: 0,
      })),
      linkObjects: linkMock,
    };

    const res = await executeCppBuild({
      projectId,
      config: { id: projectId, entry: 'src/main.c', flags: ['-std=c17'] },
      engineVersion: '22.0.0-git20695-13',
      ws,
      runner,
    });

    expect(res.ok).toBe(false);
    const compileCall = vi.mocked(runner.compileUnit).mock.calls[0]?.[0];
    expect(compileCall?.compiler).toBe('clang');
    expect(compileCall?.args).not.toContain('-fno-exceptions');
    expect(linkMock).toHaveBeenCalledWith(
      expect.objectContaining({
        compiler: 'clang',
        args: ['__obj/tu_0.o', '-o', 'program.wasm'],
      }),
    );
    expect(res.diagnostics).toEqual([
      {
        file: 'src/main.c',
        line: 1,
        severity: 'error',
        message: 'undefined symbol: missing_sym',
      },
    ]);

    // Empty project check
    const emptyId = 'empty-cpp';
    await ws.mkdir(resolveProjectPath(emptyId));
    const emptyRes = await executeCppBuild({
      projectId: emptyId,
      config: { id: emptyId, entry: 'src/main.cpp' },
      engineVersion: '22.0.0-git20695-13',
      ws,
      runner,
    });
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.diagnostics).toEqual([
      {
        file: 'src/main.cpp',
        line: 1,
        severity: 'error',
        message: 'No C/C++ source files found to compile.',
      },
    ]);
  });
});
