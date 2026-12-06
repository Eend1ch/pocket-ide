import { redactSecrets } from '../security/key-vault';
import { SyncError, type SyncRepoInfo } from './types';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function utf8ToBase64(text: string): string {
  return bytesToBase64(textEncoder.encode(text));
}

export function base64ToUtf8(b64: string): string {
  return textDecoder.decode(base64ToBytes(b64));
}

export function encodeGitHubPath(path: string): string {
  return path
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export interface GitHubFileContent {
  content: string;
  sha: string;
}

export class GitHubSyncClient {
  private readonly fetchImpl: typeof fetch;
  private readonly apiBase: string;

  constructor(
    fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
    apiBase = 'https://api.github.com',
  ) {
    this.fetchImpl = fetchImpl;
    this.apiBase = apiBase.replace(/\/+$/, '');
  }

  private buildHeaders(token: string, includeContentType = false): Record<string, string> {
    return {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(includeContentType ? { 'Content-Type': 'application/json' } : {}),
    };
  }

  private async mapHttpError(response: Response, token: string): Promise<SyncError> {
    const status = response.status;
    let detail = '';
    try {
      const raw = await response.text();
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { message?: string };
          detail = typeof parsed.message === 'string' ? parsed.message : raw.slice(0, 220);
        } catch {
          detail = raw.slice(0, 220);
        }
      }
    } catch {
      detail = response.statusText;
    }

    const safeDetail = redactSecrets(detail || response.statusText || '', [token]);

    if (status === 401) {
      return new SyncError(
        'invalid_token',
        safeDetail || 'GitHub rejected the personal access token.',
        status,
      );
    }

    if (status === 403) {
      const remaining = response.headers.get('x-ratelimit-remaining');
      if (remaining === '0' || /rate limit/i.test(safeDetail)) {
        return new SyncError(
          'rate_limit',
          safeDetail || 'GitHub API rate limit exceeded.',
          status,
        );
      }
      return new SyncError(
        'forbidden_scope',
        safeDetail || 'Token lacks required Contents: Read and write permission for this repository.',
        status,
      );
    }

    if (status === 404) {
      return new SyncError(
        'repo_not_found',
        safeDetail || 'Repository or branch not found (check owner, repo name, and token scope).',
        status,
      );
    }

    if (status === 409) {
      return new SyncError(
        'conflict',
        safeDetail || 'Remote file changed concurrently on GitHub.',
        status,
      );
    }

    if (status === 429) {
      return new SyncError(
        'rate_limit',
        safeDetail || 'GitHub API rate limit exceeded.',
        status,
      );
    }

    return new SyncError(
      'api_error',
      safeDetail || `GitHub API error (${status}).`,
      status,
    );
  }

  private mapNetworkError(err: unknown, token: string): SyncError {
    if (err instanceof SyncError) {
      return err;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return new SyncError('offline', 'You appear to be offline.');
    }
    const msg = redactSecrets(err instanceof Error ? err.message : String(err), [token]);
    if (/failed to fetch|networkerror|load failed|offline/i.test(msg)) {
      return new SyncError('offline', msg || 'Network connection unavailable.');
    }
    return new SyncError('api_error', msg || 'GitHub network request failed.');
  }

  async verifyRepo(owner: string, repo: string, token: string): Promise<SyncRepoInfo> {
    const cleanOwner = encodeURIComponent(owner.trim());
    const cleanRepo = encodeURIComponent(repo.trim());
    const url = `${this.apiBase}/repos/${cleanOwner}/${cleanRepo}`;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: this.buildHeaders(token),
      });
    } catch (err) {
      throw this.mapNetworkError(err, token);
    }

    if (!response.ok) {
      throw await this.mapHttpError(response, token);
    }

    const payload = (await response.json()) as {
      full_name?: string;
      private?: boolean;
      default_branch?: string;
    };

    return {
      fullName: payload.full_name ?? `${owner}/${repo}`,
      isPrivate: Boolean(payload.private),
      defaultBranch: payload.default_branch ?? 'main',
    };
  }

  async getFile(
    owner: string,
    repo: string,
    branch: string,
    filePath: string,
    token: string,
  ): Promise<GitHubFileContent | null> {
    const cleanOwner = encodeURIComponent(owner.trim());
    const cleanRepo = encodeURIComponent(repo.trim());
    const cleanBranch = encodeURIComponent(branch.trim());
    const encodedPath = encodeGitHubPath(filePath);
    const url = `${this.apiBase}/repos/${cleanOwner}/${cleanRepo}/contents/${encodedPath}?ref=${cleanBranch}`;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: this.buildHeaders(token),
      });
    } catch (err) {
      throw this.mapNetworkError(err, token);
    }

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw await this.mapHttpError(response, token);
    }

    const payload = (await response.json()) as {
      content?: string;
      encoding?: string;
      sha?: string;
    };

    if (!payload.sha) {
      throw new SyncError('api_error', `Missing SHA for remote file "${filePath}".`);
    }

    const content =
      payload.encoding === 'base64' && typeof payload.content === 'string'
        ? base64ToUtf8(payload.content)
        : typeof payload.content === 'string'
          ? payload.content
          : '';

    return {
      content,
      sha: payload.sha,
    };
  }

  async putFile(
    owner: string,
    repo: string,
    branch: string,
    filePath: string,
    utf8Content: string,
    message: string,
    token: string,
    sha?: string,
  ): Promise<{ sha: string }> {
    const cleanOwner = encodeURIComponent(owner.trim());
    const cleanRepo = encodeURIComponent(repo.trim());
    const encodedPath = encodeGitHubPath(filePath);
    const url = `${this.apiBase}/repos/${cleanOwner}/${cleanRepo}/contents/${encodedPath}`;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'PUT',
        headers: this.buildHeaders(token, true),
        body: JSON.stringify({
          message,
          content: utf8ToBase64(utf8Content),
          branch: branch.trim(),
          ...(sha ? { sha } : {}),
        }),
      });
    } catch (err) {
      throw this.mapNetworkError(err, token);
    }

    if (!response.ok) {
      throw await this.mapHttpError(response, token);
    }

    const payload = (await response.json()) as {
      content?: { sha?: string };
    };

    return {
      sha: payload.content?.sha ?? '',
    };
  }
}
