export type ThemeMode = 'system' | 'dark' | 'light';
export type AccessoryBarMode = 'auto' | 'always' | 'never';

export interface AppSettings {
  theme: ThemeMode;
  locale: 'en' | 'ru' | 'uk';
  fontSize: number;
  accessoryBarMode: AccessoryBarMode;
  traceMaxSteps: number;
  engineConsentSkip: Record<string, boolean>;
}

export interface ProjectMeta {
  id: string;
  name: string;
  lang: 'web' | 'typescript' | 'python' | 'cpp' | 'empty';
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
  openFile?: string;
  cursorPos?: Record<string, number>;
  fileCount?: number;
}

export interface EngineMetaRecord {
  id: string;
  version: string;
  installedAt: number;
  sizeBytes: number;
}

export const DEFAULT_APP_SETTINGS: Readonly<AppSettings> = {
  theme: 'system',
  locale: 'en',
  fontSize: 14,
  accessoryBarMode: 'auto',
  traceMaxSteps: 20_000,
  engineConsentSkip: {},
};
