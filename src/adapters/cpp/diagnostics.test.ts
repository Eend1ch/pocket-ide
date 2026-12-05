import { describe, expect, it } from 'vitest';
import { normalizeClangPath, parseClangDiagnostics } from './diagnostics';

describe('C/C++ Clang path normalization and diagnostic parser', () => {
  it('normalizes /project, /workspace, ./, leading slash, backslashes, and relative segments', () => {
    expect(normalizeClangPath('/project/src/main.cpp')).toBe('src/main.cpp');
    expect(normalizeClangPath('project/src/main.cpp')).toBe('src/main.cpp');
    expect(normalizeClangPath('/workspace/include/utils.hpp')).toBe(
      'include/utils.hpp',
    );
    expect(normalizeClangPath('./src\\nested\\math.cpp')).toBe(
      'src/nested/math.cpp',
    );
    expect(normalizeClangPath('/src/main.cpp')).toBe('src/main.cpp');
    expect(normalizeClangPath('src/../include/utils.hpp')).toBe(
      'include/utils.hpp',
    );
    expect(normalizeClangPath('/usr/include/c++/v1/vector')).toBe(
      '/usr/include/c++/v1/vector',
    );
    expect(normalizeClangPath('   ')).toBe('');
  });

  it('parses standard Clang error, warning, note, and fatal error diagnostics', () => {
    const output = [
      "src/main.cpp:4:10: error: use of undeclared identifier 'value'",
      "include/utils.hpp:12:5: warning: unused parameter 'count' [-Wunused-parameter]",
      'src/main.cpp:18: note: candidate function not viable',
      "/project/src/main.cpp:2:10: fatal error: 'missing.hpp' file not found",
    ].join('\n');

    expect(parseClangDiagnostics(output)).toEqual([
      {
        file: 'src/main.cpp',
        line: 4,
        column: 10,
        severity: 'error',
        message: "use of undeclared identifier 'value'",
      },
      {
        file: 'include/utils.hpp',
        line: 12,
        column: 5,
        severity: 'warning',
        message: "unused parameter 'count' [-Wunused-parameter]",
      },
      {
        file: 'src/main.cpp',
        line: 18,
        severity: 'info',
        message: 'candidate function not viable',
      },
      {
        file: 'src/main.cpp',
        line: 2,
        column: 10,
        severity: 'error',
        message: "'missing.hpp' file not found",
      },
    ]);
  });

  it('parses wasm-ld linker errors with fallbackFile or default src/main.cpp', () => {
    const output = [
      'wasm-ld: error: undefined symbol: missing_helper()',
      'clang++: error: linker command failed with exit code 1 (use -v to see invocation)',
    ].join('\n');

    expect(parseClangDiagnostics(output)).toEqual([
      {
        file: 'src/main.cpp',
        line: 1,
        severity: 'error',
        message: 'undefined symbol: missing_helper()',
      },
    ]);

    expect(parseClangDiagnostics(output, '/project/src/app.cpp')).toEqual([
      {
        file: 'src/app.cpp',
        line: 1,
        severity: 'error',
        message: 'undefined symbol: missing_helper()',
      },
    ]);
  });

  it('skips /usr/... system header locations when user project diagnostics exist, and keeps them as fallback', () => {
    const mixedOutput = [
      'src/main.cpp:7:3: error: no matching function for call to sort',
      '/usr/include/c++/v1/__algorithm/sort.h:812:1: note: candidate template ignored',
    ].join('\n');

    expect(parseClangDiagnostics(mixedOutput)).toEqual([
      {
        file: 'src/main.cpp',
        line: 7,
        column: 3,
        severity: 'error',
        message: 'no matching function for call to sort',
      },
    ]);

    const systemOnlyOutput =
      '/usr/include/c++/v1/vector:500:5: error: static assertion failed';

    expect(parseClangDiagnostics(systemOnlyOutput)).toEqual([
      {
        file: '/usr/include/c++/v1/vector',
        line: 500,
        column: 5,
        severity: 'error',
        message: 'static assertion failed',
      },
    ]);
  });

  it('deduplicates identical diagnostics and ignores non-diagnostic output', () => {
    const output = [
      'In file included from src/main.cpp:1:',
      "src/main.cpp:4:10: error: expected ';' after expression",
      "  int x = 1",
      '           ^',
      "/project/src/main.cpp:4:10: error: expected ';' after expression",
    ].join('\n');

    expect(parseClangDiagnostics(output)).toEqual([
      {
        file: 'src/main.cpp',
        line: 4,
        column: 10,
        severity: 'error',
        message: "expected ';' after expression",
      },
    ]);

    expect(parseClangDiagnostics('')).toEqual([]);
    expect(parseClangDiagnostics('Compiling project cleanly...')).toEqual([]);
  });
});
