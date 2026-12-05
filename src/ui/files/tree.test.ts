import { describe, expect, it } from 'vitest';
import {
  buildFileTree,
  filterQuickOpenFiles,
  getAncestorDirs,
  getBasename,
  getParentDir,
  isValidEntryBasename,
  isValidRelativeEntryPath,
  type FileTreeEntry,
} from './tree';

describe('ui/files/tree', () => {
  it('builds hierarchical tree sorted folders-first alphabetically', () => {
    const entries: FileTreeEntry[] = [
      { path: 'README.md', kind: 'file', size: 120 },
      { path: 'src/utils.cpp', kind: 'file', size: 240 },
      { path: 'include', kind: 'dir', size: 0 },
      { path: 'include/math.hpp', kind: 'file', size: 80 },
      { path: 'app.js', kind: 'file', size: 50 },
      { path: 'src/helpers/fmt.cpp', kind: 'file', size: 95 },
      { path: 'src', kind: 'dir', size: 0 },
      { path: 'src/main.cpp', kind: 'file', size: 310 },
    ];

    const tree = buildFileTree(entries);
    expect(tree.map((n) => `${n.kind}:${n.name}`)).toEqual([
      'dir:include',
      'dir:src',
      'file:app.js',
      'file:README.md',
    ]);

    const srcNode = tree.find((n) => n.name === 'src');
    expect(srcNode?.children.map((n) => `${n.kind}:${n.name}`)).toEqual([
      'dir:helpers',
      'file:main.cpp',
      'file:utils.cpp',
    ]);
    expect(srcNode?.children[0]?.children.map((n) => n.path)).toEqual([
      'src/helpers/fmt.cpp',
    ]);
  });

  it('deduplicates repeated directories and creates implied parent folders', () => {
    const tree = buildFileTree([
      { path: 'a/b/c.py', kind: 'file', size: 10 },
      { path: 'a', kind: 'dir', size: 0 },
      { path: 'a/b', kind: 'dir', size: 0 },
    ]);

    expect(tree).toHaveLength(1);
    expect(tree[0]?.path).toBe('a');
    expect(tree[0]?.children).toHaveLength(1);
    expect(tree[0]?.children[0]?.path).toBe('a/b');
    expect(tree[0]?.children[0]?.children[0]?.path).toBe('a/b/c.py');
  });

  it('validates relative entry paths and rejects traversal attempts', () => {
    expect(isValidRelativeEntryPath('main.py')).toBe(true);
    expect(isValidRelativeEntryPath('src/utils/helper.ts')).toBe(true);
    expect(isValidRelativeEntryPath('.gitignore')).toBe(true);

    expect(isValidRelativeEntryPath('')).toBe(false);
    expect(isValidRelativeEntryPath('   ')).toBe(false);
    expect(isValidRelativeEntryPath('/etc/passwd')).toBe(false);
    expect(isValidRelativeEntryPath('src/')).toBe(false);
    expect(isValidRelativeEntryPath('../secret.txt')).toBe(false);
    expect(isValidRelativeEntryPath('src/../main.ts')).toBe(false);
    expect(isValidRelativeEntryPath('src/./main.ts')).toBe(false);
    expect(isValidRelativeEntryPath('src//main.ts')).toBe(false);
    expect(isValidRelativeEntryPath('src\\main.ts')).toBe(false);
    expect(isValidRelativeEntryPath('src/%2e%2e/main.ts')).toBe(false);
    expect(isValidRelativeEntryPath('src/bad\0.ts')).toBe(false);
  });

  it('validates single entry basenames for rename', () => {
    expect(isValidEntryBasename('main.cpp')).toBe(true);
    expect(isValidEntryBasename('.env')).toBe(true);
    expect(isValidEntryBasename('src/main.cpp')).toBe(false);
    expect(isValidEntryBasename('..')).toBe(false);
    expect(isValidEntryBasename('')).toBe(false);
  });

  it('computes parent, basename, and ancestor directories', () => {
    expect(getParentDir('main.py')).toBe('');
    expect(getParentDir('src/a/b.ts')).toBe('src/a');
    expect(getBasename('main.py')).toBe('main.py');
    expect(getBasename('src/a/b.ts')).toBe('b.ts');
    expect(getAncestorDirs('src/a/b.ts')).toEqual(['src', 'src/a']);
    expect(getAncestorDirs('main.py')).toEqual([]);
  });

  it('filters and ranks Quick Open files cleanly', () => {
    const entries: FileTreeEntry[] = [
      { path: 'src', kind: 'dir', size: 0 },
      { path: 'src/utils/format.ts', kind: 'file', size: 100 },
      { path: 'src/main.ts', kind: 'file', size: 200 },
      { path: 'index.html', kind: 'file', size: 300 },
      { path: 'main.test.ts', kind: 'file', size: 150 },
    ];

    const all = filterQuickOpenFiles(entries, '');
    expect(all.map((e) => e.path)).toEqual([
      'index.html',
      'main.test.ts',
      'src/main.ts',
      'src/utils/format.ts',
    ]);

    const mainMatches = filterQuickOpenFiles(entries, 'main');
    expect(mainMatches.map((e) => e.path)).toEqual([
      'main.test.ts',
      'src/main.ts',
    ]);

    const pathMatches = filterQuickOpenFiles(entries, 'utils');
    expect(pathMatches.map((e) => e.path)).toEqual(['src/utils/format.ts']);
  });
});
