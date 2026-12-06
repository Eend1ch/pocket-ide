import type { ProjectLang } from '../projects/types';

export const SYNC_SECRET_SLOT = 'github-pat';
export const SYNC_BASE_PATH = 'pocket-ide-sync';
export const SYNC_MANIFEST_PATH = `${SYNC_BASE_PATH}/manifest.json`;

export type SyncErrorCode =
  | 'invalid_token'
  | 'forbidden_scope'
  | 'repo_not_found'
  | 'rate_limit'
  | 'conflict'
  | 'offline'
  | 'api_error'
  | 'invalid_config';

export class SyncError extends Error {
  readonly code: SyncErrorCode;
  readonly status?: number;

  constructor(code: SyncErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'SyncError';
    this.code = code;
    this.status = status;
  }
}

export interface SyncFilePayload {
  encoding: 'utf8' | 'base64';
  content: string;
}

export interface SyncProjectSnapshot {
  version: 1;
  id: string;
  name: string;
  lang: ProjectLang;
  createdAt: number;
  updatedAt: number;
  openFile?: string;
  files: Record<string, SyncFilePayload>;
}

export interface SyncManifestEntry {
  id: string;
  name: string;
  lang: ProjectLang;
  updatedAt: number;
  contentHash: string;
  fileCount: number;
  snapshotPath: string;
}

export interface SyncManifest {
  version: 1;
  updatedAt: number;
  projects: Record<string, SyncManifestEntry>;
}

export type SyncResolution = 'keep-local' | 'keep-remote';

export interface SyncConflict {
  projectId: string;
  projectName: string;
  localUpdatedAt: number;
  remoteUpdatedAt: number;
  localFileCount: number;
  remoteFileCount: number;
  recommended: SyncResolution;
  localSnapshot: SyncProjectSnapshot;
  remoteSnapshot: SyncProjectSnapshot;
  localHash: string;
  remoteHash: string;
  remoteFileSha: string;
}

export interface SyncRepoInfo {
  fullName: string;
  isPrivate: boolean;
  defaultBranch: string;
}

export interface SyncResult {
  pushed: string[];
  pulled: string[];
  unchanged: string[];
  conflicts: SyncConflict[];
  lastSyncedAt: number;
  nextHashes: Record<string, string>;
}
