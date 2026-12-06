import type { TranslationKey } from '../i18n/types';
import type { AppSettings } from '../meta/types';
import { getEngineDefinition } from './manifest';

export type ConnectionWarningKind = 'none' | 'cellular' | 'save-data';

export interface NetworkConnectionStatus {
  isCellular: boolean;
  saveData: boolean;
  effectiveType?: string;
  connectionType?: string;
  warningKind: ConnectionWarningKind;
}

export interface NetworkInformationLike {
  type?: string;
  effectiveType?: string;
  saveData?: boolean;
}

export interface NavigatorConnectionContainer {
  connection?: NetworkInformationLike;
  mozConnection?: NetworkInformationLike;
  webkitConnection?: NetworkInformationLike;
}

export interface EngineConsentItem {
  id: string;
  displayNameKey: TranslationKey;
  version: string;
  estimatedBytes: number;
  heavy: boolean;
}

/**
 * Inspects Network Information API (if available) to warn users before heavy
 * WASM downloads over cellular or Save-Data connections.
 */
export function detectNetworkConnection(
  nav?: NavigatorConnectionContainer | null,
): NetworkConnectionStatus {
  const source =
    nav ??
    (typeof navigator !== 'undefined'
      ? (navigator as unknown as NavigatorConnectionContainer)
      : null);

  const conn =
    source?.connection ?? source?.mozConnection ?? source?.webkitConnection;

  if (!conn || typeof conn !== 'object') {
    return {
      isCellular: false,
      saveData: false,
      warningKind: 'none',
    };
  }

  const connectionType =
    typeof conn.type === 'string' ? conn.type.trim().toLowerCase() : undefined;
  const effectiveType =
    typeof conn.effectiveType === 'string'
      ? conn.effectiveType.trim().toLowerCase()
      : undefined;
  const saveData = conn.saveData === true;

  const isCellular =
    connectionType === 'cellular' ||
    effectiveType === 'slow-2g' ||
    effectiveType === '2g' ||
    effectiveType === '3g';

  const warningKind: ConnectionWarningKind = isCellular
    ? 'cellular'
    : saveData
      ? 'save-data'
      : 'none';

  return {
    isCellular,
    saveData,
    ...(effectiveType ? { effectiveType } : {}),
    ...(connectionType ? { connectionType } : {}),
    warningKind,
  };
}

export function shouldAskEngineConsent(
  engineId: string,
  settings?: Pick<AppSettings, 'engineConsentSkip'> | null,
): boolean {
  if (!engineId) return false;
  return settings?.engineConsentSkip?.[engineId] !== true;
}

export function getEngineConsentItem(engineId: string): EngineConsentItem | null {
  const def = getEngineDefinition(engineId);
  if (!def) {
    return null;
  }
  return {
    id: def.id,
    displayNameKey: def.displayNameKey ?? 'app.name',
    version: def.version,
    estimatedBytes: def.estimatedBytes,
    heavy: def.heavy,
  };
}

export function formatExactDownloadSize(
  bytes: number,
  locale: string = 'en',
): string {
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? Math.round(bytes) : 0;
  const mb = (safeBytes / (1024 * 1024)).toFixed(1);
  let exact = String(safeBytes);
  try {
    exact = new Intl.NumberFormat(locale).format(safeBytes);
  } catch {
    exact = String(safeBytes);
  }
  return `${mb} MB (${exact} B)`;
}
