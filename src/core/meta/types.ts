import type { AiCustomProviderConfig, AiProviderId } from '../ai/types';
import { DEFAULT_THEME_ID } from '../themes/builtins';
import type { ThemeDefinition } from '../themes/types';

export type ThemeMode = 'system' | 'dark' | 'light';
export type AccessoryBarMode = 'auto' | 'always' | 'never';
export type KeyboardMode = 'system' | 'pocket';
export type KeyboardTextLang = 'ru' | 'uk';

export interface SyncConfig {
  owner: string;
  repo: string;
  branch: string;
  lastSyncedAt?: number;
  lastSyncedHashes?: Record<string, string>;
}

export interface AppSettings {
  theme: ThemeMode;
  themeId: string;
  customThemes: ThemeDefinition[];
  locale: 'en' | 'ru' | 'uk';
  fontSize: number;
  accessoryBarMode: AccessoryBarMode;
  keyboardMode: KeyboardMode;
  keyboardCompatMode: boolean;
  keyboardTextLang: KeyboardTextLang;
  keyboardAutoSwitch: boolean;
  traceMaxSteps: number;
  engineConsentSkip: Record<string, boolean>;
  welcomeDismissed: boolean;
  aiProvider: AiProviderId;
  aiModel: string;
  aiCustomConfig?: AiCustomProviderConfig;
  syncConfig?: SyncConfig;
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
  themeId: DEFAULT_THEME_ID,
  customThemes: [],
  locale: 'en',
  fontSize: 14,
  accessoryBarMode: 'auto',
  keyboardMode: 'system',
  keyboardCompatMode: false,
  keyboardTextLang: 'ru',
  keyboardAutoSwitch: true,
  traceMaxSteps: 20_000,
  engineConsentSkip: {},
  welcomeDismissed: false,
  aiProvider: 'anthropic',
  aiModel: 'claude-sonnet-5-6',
};
