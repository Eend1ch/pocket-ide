import type { TranslationKey } from '../i18n/types';
import type { ProjectConfig, ProjectLang } from '../projects/types';
import type { StdinHost } from '../runner/stdin-channel';
import type { Trace, TraceLimits } from '../trace/types';
import type { Workspace } from '../workspace/types';

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  file: string;
  line: number;
  column?: number;
  severity: DiagnosticSeverity;
  message: string;
}

export interface EngineInstallProgress {
  engineId: string;
  loadedBytes: number;
  totalBytes: number;
  currentFile?: string;
}

export interface BuildResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  logs: string[];
  durationMs: number;
  cacheHits?: number;
  cacheMisses?: number;
}

export interface RunIO {
  onStdout: (chunk: string) => void;
  onStderr: (chunk: string) => void;
  onDiagnostic?: (diag: Diagnostic) => void;
  onWaitingForStdin?: (waiting: boolean) => void;
  initialStdin?: string;
  stdinChannel?: StdinHost;
}

export interface RunOutcome {
  exitCode: number;
  stopped?: boolean;
}

export interface RunHandle {
  readonly result: Promise<RunOutcome>;
  stop(): void;
}

/**
 * Project metadata/config accepted by LanguageAdapter methods.
 * Accepts ProjectMeta, ProjectConfig & { id }, or a minimal { id, entry } object.
 */
export interface AdapterProject {
  id: string;
  name?: string;
  lang?: ProjectLang;
  entry?: string;
  sources?: string[];
  include?: string[];
  flags?: string[];
  stdinPresets?: string[];
  config?: ProjectConfig;
}

export interface LanguageAdapter {
  readonly id: string;
  readonly displayNameKey: TranslationKey;
  readonly extensions: readonly string[];
  readonly heavy?: boolean;
  version(): string;
  size(): Promise<number>;
  isInstalled(): Promise<boolean>;
  install(onProgress?: (progress: EngineInstallProgress) => void): Promise<void>;
  remove(): Promise<void>;
  unloadWorker?(): void | Promise<void>;
  build?(
    project: AdapterProject,
    ws: Workspace,
    log?: (line: string) => void,
  ): Promise<BuildResult>;
  run(project: AdapterProject, ws: Workspace, io: RunIO): RunHandle;
  trace?(
    project: AdapterProject,
    ws: Workspace,
    io: RunIO,
    limits?: TraceLimits,
  ): Promise<Trace>;
}
