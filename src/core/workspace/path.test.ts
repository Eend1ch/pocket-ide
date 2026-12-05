import { describe, expect, it } from 'vitest';
import {
  WORKSPACE_ROOT,
  WorkspacePathError,
  joinWorkspacePath,
  normalizeWorkspacePath,
  resolveProjectPath,
} from './path';

describe('workspace path security & normalization', () => {
  it('defines WORKSPACE_ROOT as /workspace', () => {
    expect(WORKSPACE_ROOT).toBe('/workspace');
  });

  it('normalizes valid relative paths inside /workspace', () => {
    expect(normalizeWorkspacePath('projects/demo/src/main.cpp')).toBe(
      'projects/demo/src/main.cpp',
    );
    expect(normalizeWorkspacePath('.cache/build/main.o')).toBe(
      '.cache/build/main.o',
    );
    expect(normalizeWorkspacePath('.gitignore')).toBe('.gitignore');
    expect(normalizeWorkspacePath('projects/demo/file..v2.txt')).toBe(
      'projects/demo/file..v2.txt',
    );
    expect(normalizeWorkspacePath('projects/demo/100%ok.txt')).toBe(
      'projects/demo/100%ok.txt',
    );
  });

  it('allows root only when allowRoot is true', () => {
    expect(() => normalizeWorkspacePath('')).toThrow(WorkspacePathError);
    expect(() => normalizeWorkspacePath('', { allowRoot: false })).toThrow(
      WorkspacePathError,
    );
    expect(normalizeWorkspacePath('', { allowRoot: true })).toBe('');
    expect(() => normalizeWorkspacePath('/', { allowRoot: true })).toThrow(
      WorkspacePathError,
    );
  });

  it.each([
    ['single dot', '.'],
    ['double dot', '..'],
    ['leading dot-slash', './a'],
    ['embedded dot segment', 'a/./b'],
    ['trailing dot segment', 'a/.'],
    ['embedded parent traversal', 'a/../b'],
    ['trailing parent traversal', 'a/..'],
    ['multi-level escape', 'projects/a/../../b'],
    ['absolute unix path', '/etc/passwd'],
    ['root slash', '/'],
    ['workspace root prefixed', '/workspace/projects/demo'],
    ['double slash empty segment', 'a//b'],
    ['trailing slash', 'projects/demo/'],
    ['single segment trailing slash', 'a/'],
    ['backslash separator', 'a\\b'],
    ['leading backslash', '\\etc\\passwd'],
    ['null byte in segment', 'a\0b'],
    ['lone null byte', '\0'],
    ['lowercase encoded traversal', '%2e%2e'],
    ['uppercase encoded traversal', '%2E%2E'],
    ['encoded traversal in path', 'projects/%2e%2e/secret'],
    ['encoded single dot segment', 'projects/%2e/secret'],
    ['mixed dot and encoded dot', 'projects/.%2e/secret'],
    ['mixed encoded dot and dot', 'projects/%2e./secret'],
    ['encoded traversal with encoded slash', 'projects/%2e%2e%2fsecret'],
    ['dot-dot with encoded slash', 'projects/..%2fsecret'],
    ['encoded backslash', 'projects/a%5cb'],
    ['encoded null byte', 'projects/a%00b'],
    ['double-encoded traversal', 'projects/%252e%252e/secret'],
  ])('rejects invalid vector (%s): %j', (_label, vector) => {
    expect(() => normalizeWorkspacePath(vector)).toThrow(WorkspacePathError);
  });

  it('joins valid workspace path segments', () => {
    expect(joinWorkspacePath('projects', 'demo', 'src/main.cpp')).toBe(
      'projects/demo/src/main.cpp',
    );
    expect(joinWorkspacePath('', 'projects', 'demo')).toBe('projects/demo');
    expect(joinWorkspacePath('projects/demo', '')).toBe('projects/demo');
  });

  it('rejects empty or unsafe joinWorkspacePath calls', () => {
    expect(() => joinWorkspacePath()).toThrow(WorkspacePathError);
    expect(() => joinWorkspacePath('')).toThrow(WorkspacePathError);
    expect(() => joinWorkspacePath('projects', '../secret')).toThrow(
      WorkspacePathError,
    );
    expect(() => joinWorkspacePath('projects', '/etc/passwd')).toThrow(
      WorkspacePathError,
    );
    expect(() => joinWorkspacePath('projects', 'a//b')).toThrow(
      WorkspacePathError,
    );
    expect(() => joinWorkspacePath('projects', 'demo/')).toThrow(
      WorkspacePathError,
    );
    expect(() => joinWorkspacePath('projects', '%2e%2e')).toThrow(
      WorkspacePathError,
    );
  });

  it('resolves project paths safely within projects/<projectId>', () => {
    expect(resolveProjectPath('demo')).toBe('projects/demo');
    expect(resolveProjectPath('demo', '')).toBe('projects/demo');
    expect(resolveProjectPath('demo', 'src/main.cpp')).toBe(
      'projects/demo/src/main.cpp',
    );
    expect(resolveProjectPath('my-project_1', 'include/utils.hpp')).toBe(
      'projects/my-project_1/include/utils.hpp',
    );
  });

  it('rejects unsafe projectId values in resolveProjectPath', () => {
    for (const badId of [
      '',
      '.',
      '..',
      'a/b',
      '/demo',
      'demo/',
      'a\\b',
      'demo\0',
      '%2e%2e',
      '%2e',
    ]) {
      expect(() => resolveProjectPath(badId)).toThrow(WorkspacePathError);
      expect(() => resolveProjectPath(badId, 'main.py')).toThrow(
        WorkspacePathError,
      );
    }
  });

  it('rejects any relPath attempting to escape projects/<projectId>', () => {
    for (const badRel of [
      '..',
      '../other',
      '../other/secret.txt',
      'src/../../other',
      '/etc/passwd',
      './main.py',
      'src\\main.py',
      'src//main.py',
      'src/',
      'main.py\0.txt',
      '%2e%2e/secret.txt',
      'src/%2e%2e/%2e%2e/secret.txt',
    ]) {
      expect(() => resolveProjectPath('demo', badRel)).toThrow(
        WorkspacePathError,
      );
    }
  });
});
