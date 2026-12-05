export interface FileStat {
  path: string;
  kind: 'file' | 'dir';
  size: number;
  mtimeMs: number;
}

export type WatchEventType = 'write' | 'mkdir' | 'move' | 'remove';

export interface WatchEvent {
  type: WatchEventType;
  path: string;
  targetPath?: string;
}

export type WatchListener = (event: WatchEvent) => void;

export interface RemoveOptions {
  recursive?: boolean;
}

export type WorkspaceBackend = 'opfs' | 'idb' | 'memory';

export interface Workspace {
  readonly backend: WorkspaceBackend;
  init(): Promise<void>;
  read(path: string): Promise<Uint8Array>;
  readText(path: string): Promise<string>;
  write(path: string, data: Uint8Array | string): Promise<void>;
  mkdir(path: string): Promise<void>;
  list(dirPath: string): Promise<FileStat[]>;
  move(fromPath: string, toPath: string): Promise<void>;
  remove(path: string, opts?: RemoveOptions): Promise<void>;
  stat(path: string): Promise<FileStat>;
  exists(path: string): Promise<boolean>;
  watch(listener: WatchListener): () => void;
}
