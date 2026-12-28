import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type EngineMetaRecord,
  type ProjectMeta,
} from './types';

export const META_DB_NAME = 'pocket-ide-meta';
export const META_DB_VERSION = 1;
const SETTINGS_KEY = 'app';

interface PocketIdeMetaDB extends DBSchema {
  projects: {
    key: string;
    value: ProjectMeta;
  };
  settings: {
    key: string;
    value: AppSettings;
  };
  engines: {
    key: string;
    value: EngineMetaRecord;
  };
}

export interface MetaStoreOptions {
  dbName?: string;
  forceMemory?: boolean;
}

function cloneValue<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
}

function sortProjectsByRecent(projects: ProjectMeta[]): ProjectMeta[] {
  return [...projects].sort((a, b) => {
    if (b.lastOpenedAt !== a.lastOpenedAt) {
      return b.lastOpenedAt - a.lastOpenedAt;
    }
    if (b.updatedAt !== a.updatedAt) {
      return b.updatedAt - a.updatedAt;
    }
    if (b.createdAt !== a.createdAt) {
      return b.createdAt - a.createdAt;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export class MetaStore {
  private readonly dbName: string;
  private readonly forceMemory: boolean;
  private db: IDBPDatabase<PocketIdeMetaDB> | null = null;
  private openPromise: Promise<void> | null = null;
  private usingMemory = false;

  private readonly memProjects = new Map<string, ProjectMeta>();
  private memSettings: AppSettings | null = null;
  private readonly memEngines = new Map<string, EngineMetaRecord>();

  constructor(options: MetaStoreOptions = {}) {
    this.dbName = options.dbName ?? META_DB_NAME;
    this.forceMemory = options.forceMemory ?? false;
  }

  get isInMemory(): boolean {
    return this.usingMemory;
  }

  async open(): Promise<void> {
    if (this.db || this.usingMemory) {
      return;
    }
    if (this.openPromise) {
      return this.openPromise;
    }

    this.openPromise = (async () => {
      if (this.forceMemory || typeof indexedDB === 'undefined') {
        this.usingMemory = true;
        return;
      }

      this.db = await openDB<PocketIdeMetaDB>(this.dbName, META_DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('projects')) {
            db.createObjectStore('projects', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('settings')) {
            db.createObjectStore('settings');
          }
          if (!db.objectStoreNames.contains('engines')) {
            db.createObjectStore('engines', { keyPath: 'id' });
          }
        },
      });
    })();

    try {
      await this.openPromise;
    } catch (err) {
      this.openPromise = null;
      throw err;
    }
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    this.openPromise = null;
  }

  async listProjects(): Promise<ProjectMeta[]> {
    await this.open();
    if (this.usingMemory || !this.db) {
      return sortProjectsByRecent(
        Array.from(this.memProjects.values(), (item) => cloneValue(item)),
      );
    }

    const records = await this.db.getAll('projects');
    return sortProjectsByRecent(records);
  }

  async getProject(id: string): Promise<ProjectMeta | undefined> {
    await this.open();
    if (this.usingMemory || !this.db) {
      const record = this.memProjects.get(id);
      return record ? cloneValue(record) : undefined;
    }

    return this.db.get('projects', id);
  }

  async putProject(meta: ProjectMeta): Promise<void> {
    await this.open();
    const record = cloneValue(meta);
    if (this.usingMemory || !this.db) {
      this.memProjects.set(record.id, record);
      return;
    }

    await this.db.put('projects', record);
  }

  async deleteProject(id: string): Promise<void> {
    await this.open();
    if (this.usingMemory || !this.db) {
      this.memProjects.delete(id);
      return;
    }

    await this.db.delete('projects', id);
  }

  async getSettings(): Promise<AppSettings> {
    await this.open();
    const stored =
      this.usingMemory || !this.db
        ? this.memSettings
        : await this.db.get('settings', SETTINGS_KEY);

    return {
      ...DEFAULT_APP_SETTINGS,
      ...(stored ? cloneValue(stored) : {}),
      customThemes: Array.isArray(stored?.customThemes)
        ? cloneValue(stored.customThemes)
        : [],
      engineConsentSkip: {
        ...DEFAULT_APP_SETTINGS.engineConsentSkip,
        ...(stored?.engineConsentSkip ? cloneValue(stored.engineConsentSkip) : {}),
      },
      ...(stored?.aiCustomConfig
        ? { aiCustomConfig: cloneValue(stored.aiCustomConfig) }
        : {}),
      ...(stored?.syncConfig ? { syncConfig: cloneValue(stored.syncConfig) } : {}),
    };
  }

  async saveSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
    await this.open();
    const current = await this.getSettings();
    const resolvedAiCustomConfig =
      'aiCustomConfig' in partial ? partial.aiCustomConfig : current.aiCustomConfig;
    const resolvedSyncConfig =
      'syncConfig' in partial ? partial.syncConfig : current.syncConfig;
    const next: AppSettings = {
      theme: partial.theme ?? current.theme,
      themeId: partial.themeId ?? current.themeId,
      customThemes: cloneValue(partial.customThemes ?? current.customThemes),
      locale: partial.locale ?? current.locale,
      fontSize: partial.fontSize ?? current.fontSize,
      accessoryBarMode: partial.accessoryBarMode ?? current.accessoryBarMode,
      keyboardMode: partial.keyboardMode ?? current.keyboardMode,
      keyboardCompatMode: partial.keyboardCompatMode ?? current.keyboardCompatMode,
      keyboardTextLang: partial.keyboardTextLang ?? current.keyboardTextLang,
      keyboardAutoSwitch: partial.keyboardAutoSwitch ?? current.keyboardAutoSwitch,
      traceMaxSteps: partial.traceMaxSteps ?? current.traceMaxSteps,
      engineConsentSkip: cloneValue(
        partial.engineConsentSkip ?? current.engineConsentSkip,
      ),
      welcomeDismissed: partial.welcomeDismissed ?? current.welcomeDismissed,
      aiProvider: partial.aiProvider ?? current.aiProvider,
      aiModel: partial.aiModel ?? current.aiModel,
      ...(resolvedAiCustomConfig
        ? { aiCustomConfig: cloneValue(resolvedAiCustomConfig) }
        : {}),
      ...(resolvedSyncConfig ? { syncConfig: cloneValue(resolvedSyncConfig) } : {}),
    };

    if (this.usingMemory || !this.db) {
      this.memSettings = cloneValue(next);
      return cloneValue(next);
    }

    await this.db.put('settings', next, SETTINGS_KEY);
    return cloneValue(next);
  }

  async listEngineMeta(): Promise<EngineMetaRecord[]> {
    await this.open();
    if (this.usingMemory || !this.db) {
      return Array.from(this.memEngines.values(), (item) => cloneValue(item)).sort(
        (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
    }

    const records = await this.db.getAll('engines');
    return records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  async putEngineMeta(meta: EngineMetaRecord): Promise<void> {
    await this.open();
    const record = cloneValue(meta);
    if (this.usingMemory || !this.db) {
      this.memEngines.set(record.id, record);
      return;
    }

    await this.db.put('engines', record);
  }

  async deleteEngineMeta(id: string): Promise<void> {
    await this.open();
    if (this.usingMemory || !this.db) {
      this.memEngines.delete(id);
      return;
    }

    await this.db.delete('engines', id);
  }

  async clearAll(): Promise<void> {
    await this.open();
    if (this.usingMemory || !this.db) {
      this.memProjects.clear();
      this.memSettings = null;
      this.memEngines.clear();
      return;
    }

    const tx = this.db.transaction(['projects', 'settings', 'engines'], 'readwrite');
    await Promise.all([
      tx.objectStore('projects').clear(),
      tx.objectStore('settings').clear(),
      tx.objectStore('engines').clear(),
      tx.done,
    ]);
  }
}
