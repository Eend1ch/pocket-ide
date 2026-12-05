export const WORKSPACE_ROOT = '/workspace';

export class WorkspacePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspacePathError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export interface NormalizeWorkspacePathOptions {
  allowRoot?: boolean;
}

const ENCODED_SEPARATOR_OR_NULL_RE = /%(?:2f|5c|00)/i;
const ENCODED_DOT_TRAVERSAL_RE = /%2e%2e/i;
const DOUBLE_ENCODED_TRAVERSAL_RE = /%25(?:2e|2f|5c|00)/i;

/**
 * Validates and normalizes a relative path inside `/workspace`.
 * Strictly rejects null bytes, backslashes, leading slashes, empty segments,
 * `.` or `..` segments, encoded traversal sequences, and empty input
 * unless `options.allowRoot === true`.
 */
export function normalizeWorkspacePath(
  input: string,
  options?: NormalizeWorkspacePathOptions,
): string {
  if (typeof input !== 'string') {
    throw new WorkspacePathError('Workspace path must be a string.');
  }

  if (input.length === 0) {
    if (options?.allowRoot === true) {
      return '';
    }
    throw new WorkspacePathError('Workspace path cannot be empty.');
  }

  if (input.includes('\0')) {
    throw new WorkspacePathError('Workspace path cannot contain null bytes.');
  }

  if (input.includes('\\')) {
    throw new WorkspacePathError('Workspace path cannot contain backslashes.');
  }

  if (input.startsWith('/')) {
    throw new WorkspacePathError(
      `Workspace path must be relative to ${WORKSPACE_ROOT} without a leading slash.`,
    );
  }

  if (input.endsWith('/')) {
    throw new WorkspacePathError('Workspace path cannot have a trailing slash.');
  }

  if (
    ENCODED_SEPARATOR_OR_NULL_RE.test(input) ||
    ENCODED_DOT_TRAVERSAL_RE.test(input) ||
    DOUBLE_ENCODED_TRAVERSAL_RE.test(input)
  ) {
    throw new WorkspacePathError(
      'Workspace path cannot contain encoded traversal or separator sequences.',
    );
  }

  const segments = input.split('/');
  for (const segment of segments) {
    if (segment.length === 0) {
      throw new WorkspacePathError('Workspace path cannot contain empty segments.');
    }

    if (segment === '.' || segment === '..') {
      throw new WorkspacePathError(
        `Workspace path cannot contain "${segment}" traversal segments.`,
      );
    }

    const decodedDots = segment.replace(/%2e/gi, '.');
    if (decodedDots === '.' || decodedDots === '..') {
      throw new WorkspacePathError(
        'Workspace path cannot contain encoded dot traversal segments.',
      );
    }
  }

  return segments.join('/');
}

/**
 * Joins path segments inside `/workspace` and validates the resulting path.
 * Empty string segments (e.g. root `''` or optional `relPath`) are skipped;
 * all non-empty segments are strictly validated via `normalizeWorkspacePath`.
 */
export function joinWorkspacePath(...segments: string[]): string {
  const normalizedParts: string[] = [];

  for (const segment of segments) {
    if (segment === '') {
      continue;
    }
    normalizedParts.push(normalizeWorkspacePath(segment));
  }

  if (normalizedParts.length === 0) {
    throw new WorkspacePathError('Joined workspace path cannot be empty.');
  }

  return normalizeWorkspacePath(normalizedParts.join('/'));
}

/**
 * Validates `projectId` as a single safe directory segment and resolves
 * a relative path strictly inside `projects/${projectId}`.
 */
export function resolveProjectPath(projectId: string, relPath = ''): string {
  if (typeof projectId !== 'string' || projectId.length === 0) {
    throw new WorkspacePathError('Project ID must be a non-empty string.');
  }

  if (projectId.includes('/')) {
    throw new WorkspacePathError(
      'Project ID must be a single path segment without slashes.',
    );
  }

  const safeProjectId = normalizeWorkspacePath(projectId);
  if (safeProjectId.includes('/')) {
    throw new WorkspacePathError('Project ID must be a single path segment.');
  }

  const projectRoot = `projects/${safeProjectId}`;
  if (relPath === '') {
    return projectRoot;
  }

  const normalizedRel = normalizeWorkspacePath(relPath);
  const resolved = joinWorkspacePath(projectRoot, normalizedRel);

  if (!resolved.startsWith(`${projectRoot}/`)) {
    throw new WorkspacePathError(
      `Resolved path "${resolved}" escapes project root "${projectRoot}".`,
    );
  }

  return resolved;
}
