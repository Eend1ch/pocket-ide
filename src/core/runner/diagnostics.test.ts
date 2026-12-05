import { describe, expect, it } from 'vitest';
import {
  normalizeDiagnosticFilePath,
  parseDiagnosticsFromText,
  parseLocationToken,
} from './diagnostics';

describe('diagnostic location and text parsers', () => {
  it('normalizes project-mounted and virtual paths', () => {
    expect(normalizeDiagnosticFilePath('./src/main.ts')).toBe('src/main.ts');
    expect(normalizeDiagnosticFilePath('/project/main.py')).toBe('main.py');
    expect(normalizeDiagnosticFilePath('pocket-vfs:src/greeter.ts')).toBe('src/greeter.ts');
  });

  it('parses bare path/file.ts:12:5 and esbuild ERROR lines', () => {
    expect(parseLocationToken('path/file.ts:12:5')).toEqual({
      file: 'path/file.ts',
      line: 12,
      column: 5,
      severity: 'error',
      message: 'path/file.ts:12:5',
    });

    expect(
      parseLocationToken('ERROR: path/file.ts:12:5: Expected ";" but found "const"'),
    ).toEqual({
      file: 'path/file.ts',
      line: 12,
      column: 5,
      severity: 'error',
      message: 'Expected ";" but found "const"',
    });

    expect(
      parseLocationToken('WARNING: src/app.ts:4:2: Unused import'),
    ).toEqual({
      file: 'src/app.ts',
      line: 4,
      column: 2,
      severity: 'warning',
      message: 'Unused import',
    });
  });

  it('parses multi-line esbuild formatted error and warning blocks', () => {
    const output = [
      '✘ [ERROR] Unexpected ";"',
      '',
      '    src/main.ts:3:18:',
      '      3 │ const x: number = ;',
      '        ╵                   ^',
      '',
      '▲ [WARNING] Duplicate key "name"',
      '',
      '    src/config.ts:8:3:',
    ].join('\n');

    expect(parseDiagnosticsFromText(output)).toEqual([
      {
        file: 'src/main.ts',
        line: 3,
        column: 18,
        severity: 'error',
        message: 'Unexpected ";"',
      },
      {
        file: 'src/config.ts',
        line: 8,
        column: 3,
        severity: 'warning',
        message: 'Duplicate key "name"',
      },
    ]);
  });

  it('parses Python traceback frames and attaches exception details', () => {
    expect(parseLocationToken('  File "/project/main.py", line 7')).toEqual({
      file: 'main.py',
      line: 7,
      severity: 'error',
      message: 'main.py:7',
    });

    const traceback = [
      'Traceback (most recent call last):',
      '  File "/project/main.py", line 7, in <module>',
      '    divide(1, 0)',
      '  File "/project/utils/math.py", line 3, in divide',
      '    return a / b',
      'ZeroDivisionError: division by zero',
    ].join('\n');

    expect(parseDiagnosticsFromText(traceback)).toEqual([
      {
        file: 'main.py',
        line: 7,
        severity: 'error',
        message: 'in <module>',
      },
      {
        file: 'utils/math.py',
        line: 3,
        severity: 'error',
        message: 'ZeroDivisionError: division by zero',
      },
    ]);
  });

  it('parses Clang errors, fatal errors, warnings, and notes', () => {
    const clangOutput = [
      "src/main.cpp:14:9: error: use of undeclared identifier 'foo'",
      "include/utils.hpp:8:1: warning: unused parameter 'x' [-Wunused-parameter]",
      'src/main.cpp:20: note: candidate function not viable',
      "src/main.cpp:2:10: fatal error: 'missing.hpp' file not found",
    ].join('\n');

    expect(parseDiagnosticsFromText(clangOutput)).toEqual([
      {
        file: 'src/main.cpp',
        line: 14,
        column: 9,
        severity: 'error',
        message: "use of undeclared identifier 'foo'",
      },
      {
        file: 'include/utils.hpp',
        line: 8,
        column: 1,
        severity: 'warning',
        message: "unused parameter 'x' [-Wunused-parameter]",
      },
      {
        file: 'src/main.cpp',
        line: 20,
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

  it('ignores URLs, timestamps, and plain log text without false positives', () => {
    expect(parseLocationToken('Hello world from PocketIDE')).toBeNull();
    expect(parseLocationToken('Timestamp 12:34:56')).toBeNull();
    expect(parseLocationToken('Fetching https://example.com:8080/assets/app.js')).toBeNull();
    expect(parseLocationToken('Server listening at http://localhost:5173/')).toBeNull();
    expect(parseDiagnosticsFromText('')).toEqual([]);
  });
});
