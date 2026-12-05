import type {
  AdapterProject,
  EngineInstallProgress,
  LanguageAdapter,
  RunHandle,
  RunIO,
  RunOutcome,
} from '../../core/engines/types';
import type { TranslationKey } from '../../core/i18n/types';
import { resolveProjectPath } from '../../core/workspace/path';
import type { Workspace } from '../../core/workspace/types';

export class WebAdapter implements LanguageAdapter {
  readonly id = 'web';
  readonly displayNameKey: TranslationKey = 'engine.web.name';
  readonly extensions: readonly string[] = [
    '.html',
    '.htm',
    '.css',
    '.js',
    '.svg',
  ];
  readonly heavy = false;

  version(): string {
    return '1.0.0';
  }

  async size(): Promise<number> {
    return 0;
  }

  async isInstalled(): Promise<boolean> {
    return true;
  }

  async install(
    _onProgress?: (progress: EngineInstallProgress) => void,
  ): Promise<void> {
    // Web preview executes directly inside the same-origin Service Worker iframe.
  }

  async remove(): Promise<void> {
    // No external runtime assets are cached for the built-in Web adapter.
  }

  run(project: AdapterProject, ws: Workspace, io: RunIO): RunHandle {
    let stopped = false;

    const result: Promise<RunOutcome> = (async () => {
      const entry =
        (project.entry ?? project.config?.entry ?? 'index.html').trim() ||
        'index.html';

      let fullPath: string;
      try {
        fullPath = resolveProjectPath(project.id, entry);
      } catch (err) {
        if (stopped) {
          return { exitCode: 130, stopped: true };
        }
        const message = err instanceof Error ? err.message : String(err);
        io.onStderr(`${message}\n`);
        io.onDiagnostic?.({
          file: entry,
          line: 1,
          severity: 'error',
          message,
        });
        return { exitCode: 1 };
      }

      if (stopped) {
        return { exitCode: 130, stopped: true };
      }

      const exists = await ws.exists(fullPath);
      if (stopped) {
        return { exitCode: 130, stopped: true };
      }

      if (!exists) {
        const message = `Entry HTML file not found: ${entry}`;
        io.onStderr(`${message}\n`);
        io.onDiagnostic?.({
          file: entry,
          line: 1,
          severity: 'error',
          message,
        });
        return { exitCode: 1 };
      }

      const stat = await ws.stat(fullPath);
      if (stopped) {
        return { exitCode: 130, stopped: true };
      }

      if (stat.kind !== 'file') {
        const message = `Entry path is not a file: ${entry}`;
        io.onStderr(`${message}\n`);
        io.onDiagnostic?.({
          file: entry,
          line: 1,
          severity: 'error',
          message,
        });
        return { exitCode: 1 };
      }

      return { exitCode: 0 };
    })();

    return {
      result,
      stop() {
        stopped = true;
      },
    };
  }
}
